/**
 * Skill 文件管理与 MCP 连接拥有各自的运行生命周期。
 * @module
 */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { createScope, scopeOf, scopeParentOf, type Scope, type ScopeKey } from '@deepseek-ai/dsh-scope'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { FileSystemSkillProvider } from '@deepseek-ai/dsh-skill-filesystem'
import type { Config as McpConfig } from '@deepseek-ai/dsh-mcp-client'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-mcp-resources'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import { resourceDomain, serverSchema } from './schema.ts'
import type { McpServiceObservation, McpCheck, McpId, McpServer, McpStatus, ResourceCatalog, ResourceSelection, Role, SkillImportPreview } from './types.ts'
import { resolveDiscoveryConfig, type Config, type DiscoveryConfig } from './config.ts'
import { CatalogError, CatalogHttp, publicCatalogUrl } from './catalog-http.ts'
import { browseMcpCatalog } from './mcp-catalog.ts'
import { SkillMarket } from './skill-market.ts'
import { McpImportError, parseMcpDocument } from './mcp-import.ts'
import { parseMcpBackup, portableMcpServer, sensitiveMcpKey } from './mcp-backup.ts'
import { previewMcpSource, scanMcpSources } from './mcp-scan.ts'
import { listTrashedSkills, moveSkillToTrash, restoreTrashedSkill, SkillTrashError } from './skill-trash.ts'
import type { McpCatalogPage, McpSourceScan, McpSourceSelection, SkillMarketId, SkillMarketPage, SkillMarketPreview, SkillMarketPreviewId, SkillTrashId, TrashedSkill } from './types.ts'
import { inspectSkillPackage, stageSkillImport } from './skill-import.ts'
import { parseSkillBackup, readSkillBackupFiles, stageSkillBackup, type SkillBackupFile, type SkillBackupPackage } from './skill-backup.ts'
import { connectForkMcp, type AtlasMcpConnection, type ConnectAtlasMcp } from './mcp-runtime.ts'
import type { ToolPreparation } from './binding.ts'

function selected(selection: ResourceSelection, name: string): boolean {
  return selection.mode === 'all' || (selection.mode === 'selected' && selection.names.includes(name))
}
function fail(code: string, resource: string): never {
  throw new RemoteError('atlas-config/invalid', code, { code, resource })
}

type StockMcpResources = Context['mcpResources'] & { atlasVisibleServers?: (scope: ScopeKey) => readonly string[] }

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** 已持有的运行状态变化，不触发外部调用。 @mode parallel */
    'atlas-resources/status-changed'(): void
  }
}

/** 资源定义只保存普通配置；连接句柄和凭据始终留在 Host。 */
export class AtlasResources extends TypertRemoteService {
  static inject = ['storageDomain', 'skills', 'tools', 'credentials', 'workingDirectory', 'systemPrompt', 'mcpResources']
  private domain!: Domain<typeof resourceDomain>
  private provider: FileSystemSkillProvider | undefined
  private removeProvider: (() => void) | undefined
  private removeDisabled: (() => void) | undefined
  private readonly connections = new Map<McpId, Set<AtlasMcpConnection>>()
  private readonly revisions = new WeakMap<AtlasMcpConnection, number>()
  private readonly tested = new Map<McpId, McpStatus>()
  private readonly checks = new Map<McpId, object>()
  private readonly startupCheckLifetime = new AbortController()
  private startupChecks: Promise<void> | undefined
  private readonly bindings = new Map<ScopeKey, { scope: Scope; preset: ScopeKey | undefined; role: Role; ready: Promise<void> }>()
  private readonly listeners = new Set<() => void>()
  private readonly discovery: DiscoveryConfig
  private readonly http: CatalogHttp
  private readonly market: SkillMarket
  private readonly discoveryReads = new Set<Promise<unknown>>()
  private readonly marketPreviews = new Map<SkillMarketPreviewId, { stage: Awaited<ReturnType<AtlasResources['stageImport']>>; sourceUrl: string; expiresAt: number }>()
  private closed = false
  private root: string
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly owner: Context, private readonly configOptions: Config,
    private readonly connectMcp: ConnectAtlasMcp = connectForkMcp, private readonly stockHost = false) {
    super(owner, 'atlasResources'); this.root = configOptions.managedSkillDirectory
    this.discovery = resolveDiscoveryConfig(configOptions.discovery)
    this.http = new CatalogHttp(this.discovery); this.market = new SkillMarket(this.http, this.discovery)
  }

  protected async [Service.init](): Promise<void> {
    if (!isAbsolute(this.root)) throw new Error('managedSkillDirectory must be an absolute path')
    if (this.discovery.scanHome && !isAbsolute(this.discovery.scanHome) || this.discovery.extraMcpFiles.some(path => !isAbsolute(path))) throw new Error('MCP scan paths must be absolute')
    for (const field of ['requestTimeoutMs', 'cacheTtlMs', 'pageSize', 'maxResponseBytes', 'maxCacheEntries', 'maxMcpFileBytes', 'previewTtlMs', 'maxPreviews', 'maxSkillFiles'] as const) {
      if (!Number.isSafeInteger(this.discovery[field])) throw new Error(`discovery.${field} must be an integer`)
    }
    for (const field of ['mcpRegistryUrl', 'clawhubUrl', 'anthropicApiUrl', 'githubRawUrl'] as const) {
      this.discovery[field] = publicCatalogUrl(this.discovery[field]).href.replace(/\/$/u, '')
    }
    this.domain = await this.owner.storageDomain.open(resourceDomain)
    this.owner.effect(() => {
      const sweep = setInterval(() => {
        void this.serialize(() => this.expireMarketPreviews()).catch((error: unknown) => { this.owner.logger.warn('Skill preview cleanup failed', error) })
      }, this.discovery.previewTtlMs)
      return async () => {
        this.closed = true; clearInterval(sweep); this.http.dispose()
        this.startupCheckLifetime.abort()
        await this.startupChecks
        await Promise.allSettled([...this.discoveryReads])
        await this.tail.catch((_error: unknown) => { /* 操作错误已由请求处理，释放仍需继续。 */ })
        this.market.dispose()
        const released = await Promise.allSettled([...this.marketPreviews.values()].map(entry => entry.stage.dispose()))
        for (const result of released) if (result.status === 'rejected') this.owner.logger.warn('Skill preview cleanup failed', result.reason)
        this.marketPreviews.clear()
        this.removeProvider?.(); this.removeDisabled?.()
        await this.provider?.dispose()
        await Promise.all([...this.connections.values()].flatMap(items => [...items].map(handle => handle.dispose())))
        this.listeners.clear()
        await this.domain.close()
      }
    })
    await mkdir(this.root, { recursive: true })
    this.root = await realpath(this.root)
    await this.replaceProvider()
    this.replaceDisabled()
    this.owner.on('skills/change', () => { this.changed() })
    const tools: Context['tools'] & ToolPreparation = this.owner.tools
    const releasePrevious = async ({ agent }: { agent: Agent }): Promise<void> => {
      const key = scopeOf(agent.ctx)
      if (key === undefined) return
      const prior = this.bindings.get(key)
      if (prior === undefined || prior.preset === scopeParentOf(key)) return
      await prior.scope.dispose()
      if (this.bindings.get(key) === prior) this.bindings.delete(key)
    }
    tools.beforeResolve?.(releasePrevious)
    if (this.stockHost) this.owner.on('agent-preset/recomposed', async (event) => {
      await releasePrevious(event)
      return undefined
    })
    this.startupChecks = this.checkEnabledServers()
  }

  private async checkEnabledServers(): Promise<void> {
    const signal = this.startupCheckLifetime.signal
    const isAborted = () => signal.aborted
    const ids = [...this.domain.table('servers').entries()].filter(([, server]) => server.enabled).map(([id]) => id)
    for (const id of ids) {
      if (isAborted()) return
      if (!this.domain.table('servers').get(id)?.enabled || this.checks.has(id) || this.tested.has(id)) continue
      try { await this.testServer(id, signal) }
      catch (error) {
        if (!isAborted() && this.domain.table('servers').get(id)?.enabled) this.owner.logger.warn('MCP startup check did not complete', { id, error })
      }
    }
  }

  private discoveryRead<T>(action: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error('Resource service closed'))
    const task = Promise.resolve().then(action).finally(() => { this.discoveryReads.delete(task) })
    this.discoveryReads.add(task)
    return task
  }

  private preferences() { return this.domain.table('preferences').get('global') ?? { disabledSkills: [], directories: [] } }
  private async replaceProvider(): Promise<void> {
    this.removeProvider?.()
    if (this.provider !== undefined) await this.provider.dispose()
    this.removeProvider = this.owner.skills.registerProvider((control) => {
      this.provider = new FileSystemSkillProvider(this.owner, control, {
        providerName: 'atlas-managed-filesystem', customSkillDirs: [this.root, ...this.preferences().directories],
      })
      return this.provider
    })
  }
  private replaceDisabled(): void {
    if (!this.hasSkillPolicy()) return
    this.removeDisabled?.()
    this.removeDisabled = this.owner.skills.restrict({ deny: this.preferences().disabledSkills })
  }

  private async observeSkillProvider(provider: FileSystemSkillProvider,
    options: Parameters<FileSystemSkillProvider['inspect']>[0]): ReturnType<FileSystemSkillProvider['inspect']> {
    if (!this.stockHost) return provider.inspect(options)
    const found = await provider.list(options ?? {})
    return Array.isArray(found) ? { candidates: found, complete: true, diagnostics: [] } :
      { candidates: [...found.candidates], complete: found.complete, diagnostics: [] }
  }

  /** 当前注册表能否同时限制目录和技能正文。
   * @returns 支持全局和作用域规则时为真。
   */
  hasSkillPolicy(): boolean { return typeof this.owner.skills.restrict === 'function' && typeof this.owner.skills.inspect === 'function' }

  /** 检查宿主能否同时限制 MCP 工具声明、资源目录与调用。
   * @returns 支持角色级 MCP 限制时为真。
   */
  hasMcpRolePolicy(): boolean {
    if (!this.stockHost) return true
    const tools: Context['tools'] & ToolPreparation = this.owner.tools
    const resources: StockMcpResources = this.owner.mcpResources
    return typeof tools.restrictAtlasMcp === 'function' && typeof resources.atlasVisibleServers === 'function'
  }
  private changed(): void {
    this.owner.emit('atlas-resources/status-changed')
    for (const listener of [...this.listeners]) {
      try { listener() }
      catch (error) { this.owner.logger.warn('Resource catalog observer failed', error) }
    }
  }
  private serialize<T>(action: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error('Atlas resources are closed'))
    const task = this.tail.then(action)
    this.tail = task.catch((_error: unknown) => { /* 已失败请求不能阻止后续独立修改。 */ })
    return task
  }
  /**
 * 订阅当前资源变化。
 * @param listener 仅作失效通知的回调。
 * @returns 取消订阅。
 */
  observe(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }

  /**
 * 读取当前来源、技能与连接状态。
 * @param cwd 可选项目工作目录。
 * @returns 不含秘密的管理清单，包含受管候选与全局胜出技能；有效来源按原生注册表的胜出文件判断，完整性要求两次发现均完成。
 */
  @Remote('catalog')
  async catalog(cwd?: string): Promise<ResourceCatalog> {
    const provider = this.provider
    if (provider === undefined) throw new Error('Skill provider unavailable')
    const options = cwd === undefined ? {} : { cwd }
    const skills = this.owner.skills
    const skillPolicyAvailable = this.hasSkillPolicy()
    const winningSkills = skillPolicyAvailable ? skills.inspect(options) : skills.snapshot(options)
    const [observation, winning] = await Promise.all([this.observeSkillProvider(provider, options), winningSkills])
    const observed = skillPolicyAvailable ? new Set(this.preferences().disabledSkills) : new Set<string>()
    const candidates = [...observation.candidates, ...winning.skills.filter(skill => !observation.candidates
      .some(candidate => candidate.name === skill.name && candidate.path === skill.path))]
    const winningPaths = new Map(winning.skills.map(skill => [skill.name, skill.path]))
    return {
      skillPolicyAvailable,
      skills: candidates.map(skill => ({ name: skill.name, description: skill.description, path: skill.path ?? '', source: skill.source,
        enabled: !observed.has(skill.name), effective: winningPaths.has(skill.name) && winningPaths.get(skill.name) === skill.path,
        managed: skill.path !== undefined && relative(this.root, skill.path).split(/[\\/]/u)[0] !== '..'
          && !isAbsolute(relative(this.root, skill.path)), modelInvocable: skill.invocation.modelInvocable,
        userInvocable: skill.invocation.userInvocable })),
      servers: [...this.domain.table('servers').entries()].map(([, server]) => server),
      statuses: [...this.domain.table('servers').entries()].map(([id]) => this.status(id)),
      directories: this.preferences().directories,
      complete: observation.complete && winning.complete,
      diagnostics: observation.diagnostics,
    }
  }

  /**
 * 改变技能的全局使用状态。
 * @param request 技能名与目标状态。
 * @returns 保存完成。
 */
  @Remote('setSkillEnabled')
  setSkillEnabled(request: { name: string; enabled: boolean }): Promise<void> {
    return this.serialize(async () => {
      if (!this.hasSkillPolicy()) fail('skill-global-policy-unavailable', request.name)
      const current = this.preferences(), disabled = new Set(current.disabledSkills)
      if (request.enabled) disabled.delete(request.name); else disabled.add(request.name)
      await this.domain.table('preferences').put('global', { ...current, disabledSkills: [...disabled] })
      this.replaceDisabled(); this.changed()
    })
  }

  /**
 * 管理额外技能来源，不移动外部文件。
 * @param directories 绝对目录列表。
 * @returns 目录监视更新完成。
 */
  @Remote('setDirectories')
  setDirectories(directories: string[]): Promise<void> {
    return this.serialize(async () => {
      const paths: string[] = []
      for (const path of directories) {
        if (!isAbsolute(path) || !(await lstat(path)).isDirectory()) fail('invalid-directory', path)
        paths.push(await realpath(path))
      }
      await this.domain.table('preferences').put('global', { ...this.preferences(), directories: [...new Set(paths)] })
      await this.replaceProvider(); this.changed()
    })
  }

  /**
 * 读取当前管理目录中发现的技能内容。
 * @param path 已发现的技能文件路径。
 * @param cwd 项目目录。
 * @returns 原始 Markdown。
 */
  @Remote('readSkill')
  async readSkill(path: string, cwd?: string): Promise<string> {
    const catalog = await this.catalog(cwd)
    if (!catalog.skills.some(skill => skill.path === path)) fail('skill-not-found', path)
    return readFile(path, 'utf8')
  }

  /**
 * 原子保存受管技能；格式验证复用现有提供方。
 * @param request 名称、Markdown 和观察到的原文。
 * @returns 保存的技能名。
 */
  @Remote('saveSkill')
  saveSkill(request: { name: string; document: string; previous: string | null }): Promise<string> {
    return this.serialize(async () => {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(request.name)) fail('invalid-skill-name', request.name)
      const target = join(this.root, request.name), path = join(target, 'SKILL.md')
      for (const candidate of [target, path]) {
        try { if ((await lstat(candidate)).isSymbolicLink()) fail('skill-link', request.name) }
        catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error }
      }
      let current: string | null = null
      try { current = await readFile(path, 'utf8') } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error }
      if (current !== request.previous) fail('conflict', request.name)
      const stage = join(this.root, `.draft-${randomUUID()}`)
      await mkdir(stage)
      try {
        await mkdir(join(stage, request.name))
        await writeFile(join(stage, request.name, 'SKILL.md'), request.document)
        const probe = new FileSystemSkillProvider(this.owner, { invalidate: () => {}, signal: new AbortController().signal }, { providerName: 'atlas-skill-check', includeDefaultRoots: false, customSkillDirs: [stage], watch: false })
        try {
          const found = await probe.list({})
          const entries = Array.isArray(found) ? found : found.candidates
          if (entries.length !== 1 || entries[0]?.name !== request.name) fail('invalid-skill', request.name)
        } finally { await probe.dispose() }
        await mkdir(target, { recursive: true })
        const temporary = join(target, `.SKILL-${randomUUID()}.md`)
        await writeFile(temporary, request.document)
        await rename(temporary, path)
      } finally { await rm(stage, { recursive: true, force: true }) }
      await this.replaceProvider(); this.changed()
      return request.name
    })
  }

  private async stageImport(path: string): Promise<{ directory: string; dispose: () => Promise<void>; preview: SkillImportPreview }> {
    let stage: Awaited<ReturnType<typeof stageSkillImport>>
    try { stage = await stageSkillImport(path, this.root, this.configOptions.maxSkillImportBytes) }
    catch (cause) { throw new RemoteError('atlas-config/invalid', 'skill-import-invalid', { code: 'skill-import-invalid', resource: basename(path) }, { cause }) }
    try {
      const probe = new FileSystemSkillProvider(this.owner, { invalidate: () => {}, signal: new AbortController().signal }, {
        providerName: 'atlas-import-check', includeDefaultRoots: false, customSkillDirs: [dirname(stage.directory)], watch: false,
      })
      try {
        const found = await this.observeSkillProvider(probe, {})
        const candidate = found.candidates.find(skill => skill.path === join(stage.directory, 'SKILL.md'))
        if (candidate === undefined) fail('invalid-skill', basename(path))
        const contents = await inspectSkillPackage(stage.directory)
        let exists = false
        try { await lstat(join(this.root, candidate.name)); exists = true }
        catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error }
        return { ...stage, preview: { name: candidate.name, description: candidate.description,
          document: await readFile(join(stage.directory, 'SKILL.md'), 'utf8'), ...contents, exists } }
      } finally { await probe.dispose() }
    } catch (error) {
      await stage.dispose()
      throw error
    }
  }

  /**
   * 暂存并解析本地技能文件夹或 ZIP，返回前释放全部暂存文件，不发布技能或执行脚本。
   * @param path 本地技能根目录或 ZIP 文件路径；无效来源以 skill-import-invalid 失败。
   * @returns 原始正文、文件清单、内容指纹和同名受管目标是否存在；正文无效时以 invalid-skill 失败。
   */
  @Remote('previewSkillImport')
  async previewSkillImport(path: string): Promise<SkillImportPreview> {
    const stage = await this.stageImport(path)
    try { return stage.preview } finally { await stage.dispose() }
  }

  /**
   * 导入完整本地技能文件夹或 ZIP，不执行安装脚本；成功发布后刷新技能目录，失败释放暂存文件。
   * @param path 技能根目录或 ZIP 文件路径；无效来源以 skill-import-invalid、正文无效以 invalid-skill 失败。
   * @param expectedFingerprint 提供时必须与本次暂存内容相同，否则以 conflict 失败；省略时直接导入本次内容。
   * @returns 导入后的名称；已有同名受管目标以 skill-exists 失败，不覆盖已有内容。
   */
  @Remote('importSkill')
  importSkill(path: string, expectedFingerprint?: string): Promise<string> {
    return this.serialize(async () => {
      const stage = await this.stageImport(path)
      try {
        const preview = stage.preview
        if (preview.exists) fail('skill-exists', preview.name)
        if (expectedFingerprint !== undefined && expectedFingerprint !== preview.fingerprint) fail('conflict', preview.name)
        await rename(stage.directory, join(this.root, preview.name))
        await this.replaceProvider(); this.changed()
        return preview.name
      } finally { await stage.dispose() }
    })
  }

  /**
   * 读取归档用的受管技能文件及启停状态。
   * @param maximum 归档当前还可容纳的原始文件字节数。
   * @returns 独立元数据和文件。额外来源与删除区由当前实例保有。
   */
  exportSkillBackup(maximum: number): Promise<{ document: string; files: SkillBackupFile[] }> {
    return this.serialize(async () => {
      const candidates = (await readdir(this.root, { withFileTypes: true }))
        .filter(entry => /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(entry.name))
      if (candidates.some(entry => entry.isSymbolicLink())) throw new Error('Linked managed Skill cannot be archived')
      const names = candidates.filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
      const disabled = new Set(this.preferences().disabledSkills)
      const files: SkillBackupFile[] = []
      const skills = []
      let remaining = maximum
      for (const name of names) {
        const contents = await readSkillBackupFiles(join(this.root, name), Math.min(remaining, this.configOptions.maxSkillImportBytes))
        const executable = []
        for (const { path, data, mode } of contents.values()) {
          files.push({ path: `managed-skills/${name}/${path}`, data })
          remaining -= data.byteLength
          if (mode !== 0) executable.push({ path, mode })
        }
        skills.push({ name, enabled: !disabled.has(name), executable })
      }
      const document = JSON.stringify({ version: 1, skills })
      this.validateSkillBackup(document, files)
      await this.checkSkillDocuments(this.root, names)
      return { document, files }
    })
  }

  /**
   * 验证外层归档中技能数据的结构和文件归属。
   * @param document 技能清单。
   * @param files 归档中的受管文件。
   */
  validateSkillBackup(document: string, files: readonly SkillBackupFile[]): void {
    parseSkillBackup(document, files, this.configOptions.maxSkillImportBytes)
  }

  /**
   * 验证候选技能可由原生解析器读取，暂存内容在返回前清理。
   * @param document 技能清单。
   * @param files 归档中的受管文件。
   * @returns 所有正文校验完成。
   */
  async verifySkillBackup(document: string, files: readonly SkillBackupFile[]): Promise<void> {
    const skills = parseSkillBackup(document, files, this.configOptions.maxSkillImportBytes)
    if (skills.length === 0) return
    const stage = await stageSkillBackup(this.root, skills)
    try { await this.checkSkillDocuments(stage.directory, skills.map(skill => skill.name)) }
    finally { await stage.dispose() }
  }

  /**
   * 检查目标端同名文件、启停与外部来源。
   * @param document 技能清单。
   * @param files 归档中的受管文件。
   * @returns 当前无冲突时完成，不写入目标。
   */
  async checkSkillBackupTarget(document: string, files: readonly SkillBackupFile[]): Promise<void> {
    const skills = parseSkillBackup(document, files, this.configOptions.maxSkillImportBytes)
    await this.pendingSkillBackup(skills)
  }

  /**
   * 逐个发布目标端缺少的完整技能。已发布的相同文件及状态可在续办时直接复用。
   * @param document 技能清单。
   * @param files 归档中的受管文件。
   * @returns 文件及原生目录更新完成。
   */
  restoreSkillBackup(document: string, files: readonly SkillBackupFile[]): Promise<void> {
    return this.serialize(async () => {
      const skills = parseSkillBackup(document, files, this.configOptions.maxSkillImportBytes)
      if (skills.length === 0) return
      const pending = await this.pendingSkillBackup(skills)
      const stage = await stageSkillBackup(this.root, pending)
      try {
        await this.checkSkillDocuments(stage.directory, pending.map(skill => skill.name))
        const preferences = this.preferences()
        const disabled = new Set(preferences.disabledSkills)
        for (const skill of pending) if (!skill.enabled) disabled.add(skill.name)
        if (disabled.size !== preferences.disabledSkills.length) {
          await this.domain.table('preferences').put('global', { ...preferences, disabledSkills: [...disabled] })
        }
        this.replaceDisabled()
        for (const skill of pending) {
          const target = join(this.root, skill.name)
          if (await this.managedPathExists(target)) fail('skill-exists', skill.name)
          await rename(join(stage.directory, skill.name), target)
        }
        await this.replaceProvider(); this.changed()
      } finally { await stage.dispose() }
    })
  }

  private async checkSkillDocuments(directory: string, names: readonly string[]): Promise<void> {
    if (names.length === 0) return
    const probe = new FileSystemSkillProvider(this.owner, { invalidate: () => {}, signal: new AbortController().signal }, {
      providerName: 'atlas-backup-skill-check', includeDefaultRoots: false, customSkillDirs: [directory], watch: false,
    })
    try {
      const listed = await this.observeSkillProvider(probe, {})
      const paths = new Map(listed.candidates.map(skill => [skill.path, skill.name]))
      if (!listed.complete || names.some(name => paths.get(join(directory, name, 'SKILL.md')) !== name)) {
        throw new Error('Invalid backup Skill document')
      }
    } finally { await probe.dispose() }
  }

  private async managedPathExists(path: string): Promise<boolean> {
    try { await lstat(path); return true }
    catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
      throw error
    }
  }

  private async pendingSkillBackup(skills: readonly SkillBackupPackage[]): Promise<SkillBackupPackage[]> {
    if (skills.length === 0) return []
    const catalog = await this.catalog()
    const disabled = new Set(this.preferences().disabledSkills)
    const pending: SkillBackupPackage[] = []
    for (const skill of skills) {
      if (!skill.enabled && !catalog.skillPolicyAvailable) fail('skill-global-policy-unavailable', skill.name)
      const target = join(this.root, skill.name)
      if (!(await this.managedPathExists(target))) {
        if (!catalog.complete || catalog.skills.some(row => row.name === skill.name) || (skill.enabled && disabled.has(skill.name))) {
          fail('skill-exists', skill.name)
        }
        pending.push(skill)
        continue
      }
      const existing = await readSkillBackupFiles(target, this.configOptions.maxSkillImportBytes)
      if (skill.enabled === disabled.has(skill.name) || existing.size !== skill.files.size || [...existing.values()].some((file) => {
        const saved = skill.files.get(file.path)
        return saved === undefined || (process.platform !== 'win32' && file.mode !== saved.mode) || Buffer.compare(file.data, saved.data) !== 0
      })) fail('skill-exists', skill.name)
    }
    return pending
  }

  /**
   * 将受管副本移动到当前实例的恢复区，不访问导入来源。
   * @param request 名称与当前编辑原文。
   * @returns 可恢复移动及目录刷新完成。
   */
  @Remote('deleteSkill')
  deleteSkill(request: { name: string; previous: string }): Promise<void> {
    return this.serialize(async () => {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(request.name)) fail('invalid-skill-name', request.name)
      const target = join(this.root, request.name), path = join(target, 'SKILL.md')
      if ((await lstat(target)).isSymbolicLink() || (await lstat(path)).isSymbolicLink()) fail('skill-link', request.name)
      if (await readFile(path, 'utf8') !== request.previous) fail('conflict', request.name)
      await moveSkillToTrash(this.root, request.name)
      await this.replaceProvider(); this.changed()
    })
  }

  /**
 * 保存 MCP 定义；不会连接或调用工具。
 * @param request 当前配置和观察修订。
 * @returns 持久化的新定义。
 */
  @Remote('saveServer')
  saveServer(request: { server: McpServer; ifRevision: number | null }): Promise<McpServer> {
    return this.serialize(async () => {
      const server = serverSchema.parse(request.server)
      const old = this.domain.table('servers').get(server.id)
      if ((old?.revision ?? null) !== request.ifRevision) fail('conflict', server.name)
      if (old !== undefined && old.namespace !== server.namespace) fail('namespace-fixed', server.name)
      if ([...this.domain.table('servers').entries()].some(([id, value]) => id !== server.id && value.namespace === server.namespace)) fail('duplicate-namespace', server.namespace)
      if (server.transport === 'stdio' ? server.command.trim() === '' : !URL.canParse(server.url) || !['http:', 'https:'].includes(new URL(server.url).protocol)) fail('invalid-connection', server.name)
      for (const ref of [...Object.values(server.envRefs), ...Object.values(server.headerRefs)]) credentialRef(ref)
      const saved = { ...server, revision: (old?.revision ?? 0) + 1 }
      for (const [target, plain, refs] of [['env', saved.env, saved.envRefs], ['header', saved.headers, saved.headerRefs]] as const) {
        for (const [key, value] of Object.entries(plain)) {
          if (!sensitiveMcpKey(key)) continue
          refs[key] = await this.saveSecret({ id: saved.id, target, key, value })
          Reflect.deleteProperty(plain, key)
        }
      }
      await this.domain.table('servers').put(saved.id, saved)
      this.tested.delete(saved.id)
      this.checks.delete(saved.id)
      if (!saved.enabled) await Promise.all([...(this.connections.get(saved.id) ?? [])].map(handle => handle.dispose()))
      this.changed(); return saved
    })
  }

  /**
   * 导出已保存的 MCP 定义及凭据引用，不解析目标端或源端的凭据值。
   * @returns 版本化的连接文档。没有受管连接时省略该区段。
   */
  exportMcpBackup(): string | undefined {
    const servers = [...this.domain.table('servers').entries()].map(([, server]) => portableMcpServer(server))
      .sort((left, right) => left.id.localeCompare(right.id))
    return servers.length === 0 ? undefined : JSON.stringify({ version: 1, servers })
  }

  /**
   * 校验归档，并按需拒绝目标端同 ID 或命名空间的冲突。
   * @param document 连接归档。
   * @param forRestore 是否验证目标端。
   */
  validateMcpBackup(document: string, forRestore: boolean = false): void {
    const servers = parseMcpBackup(document)
    if (forRestore) this.pendingMcpBackup(servers)
  }

  /**
   * 恢复缺少的定义。目标端已有的相同连接保留原状态，导入的连接保持停用。
   * @param document 连接归档。
   * @returns 已保存缺少的定义，既有凭据和运行连接由目标实例保有。
   */
  restoreMcpBackup(document: string): Promise<void> {
    return this.serialize(async () => {
      const pending = this.pendingMcpBackup(parseMcpBackup(document))
      const table = this.domain.table('servers')
      let changed = false
      try {
        for (const server of pending) {
          await table.put(server.id, server)
          changed = true
        }
      } finally { if (changed) this.changed() }
    })
  }

  private pendingMcpBackup(servers: readonly McpServer[]): McpServer[] {
    const table = this.domain.table('servers')
    const owners = new Map([...table.entries()].map(([id, server]) => [server.namespace, id]))
    return servers.filter((server) => {
      const owner = owners.get(server.namespace)
      if (owner !== undefined && owner !== server.id) fail('duplicate-namespace', server.name)
      const previous = table.get(server.id)
      if (previous === undefined) return true
      if (!isDeepStrictEqual(portableMcpServer(previous), server)) fail('conflict', server.name)
      return false
    })
  }

  /**
 * 将常见 mcpServers JSON 转为待审阅配置，不保存或启动。
 * @param document 用户提供的配置原文。
 * @param format JSON／JSONC 或 TOML 格式；省略时按 JSON／JSONC 解析。
 * @returns 每项可独立编辑保存的定义。
 */
  @Remote('previewServers')
  previewServers(document: string, format?: 'json' | 'toml'): McpServer[] {
    if (Buffer.byteLength(document, 'utf8') > this.discovery.maxMcpFileBytes) fail('catalog-too-large', '')
    try { return parseMcpDocument(document, format ?? 'json') }
    catch (error) { if (error instanceof McpImportError) fail(error.code, ''); throw error }
  }

  /**
   * 用户请求时发现常用应用和当前项目的 MCP 文件，只返回无秘密摘要。
   * @param cwd 当前项目目录。
   * @returns 来源、文件错误、停用与重复状态，不写入或挂载。
   */
  @Remote('scanMcpSources')
  scanMcpSources(cwd?: string): Promise<McpSourceScan> {
    return this.discoveryRead(() => scanMcpSources(this.discovery, [...this.domain.table('servers').entries()].map(([, server]) => server), cwd))
  }

  /**
   * 读取用户选中的来源条目；原文件变化时要求重新扫描。
   * @param selection 已观察到的文件、名称和指纹。
   * @param cwd 当前项目。
   * @returns 尚未保存的连接草稿，完整值只在本次审阅中返回。
   */
  @Remote('previewMcpSource')
  async previewMcpSource(selection: McpSourceSelection, cwd?: string): Promise<McpServer> {
    try { return await this.discoveryRead(() => previewMcpSource(this.discovery, selection, cwd)) }
    catch (error) { if (error instanceof McpImportError) fail(error.code, selection.name); throw error }
  }

  /**
   * 浏览公开 MCP 官方目录，不解析凭据或启动服务。
   * @param request 搜索词、游标与刷新标记。
   * @param signal 当前请求取消信号。
   * @returns 当前目录页及缓存、过期或限流状态。
   */
  @Remote('browseMcpCatalog')
  async browseMcpCatalog(request: { query: string; cursor?: string; refresh?: boolean }, signal: AbortSignal): Promise<McpCatalogPage> {
    const query = z.string().trim().max(300).parse(request.query)
    if (query !== '' && Array.from(query).length < 3) fail('catalog-query-short', '')
    try { return await this.discoveryRead(() => browseMcpCatalog(this.http, this.discovery, { ...request, query }, signal)) }
    catch (error) { if (error instanceof CatalogError) fail(`catalog-${error.code}`, ''); throw error }
  }

  /**
   * 并行浏览公开 Skill 来源，单源不可用作为来源状态返回。
   * @param request 搜索词与明确刷新标记。
   * @param signal 当前操作取消信号。
   * @returns 原始来源链接与分别可观察的读取状态。
   */
  @Remote('browseSkillMarket')
  browseSkillMarket(request: { query: string; cursor?: string; refresh?: boolean }, signal: AbortSignal): Promise<SkillMarketPage> {
    return this.discoveryRead(() => this.market.browse({ ...request, query: z.string().trim().max(300).parse(request.query) }, signal))
  }

  private async expireMarketPreviews(): Promise<void> {
    for (const [id, entry] of this.marketPreviews) {
      if (entry.expiresAt > Date.now()) continue
      this.marketPreviews.delete(id); await entry.stage.dispose()
    }
  }

  /**
   * 固定本次下载字节并交给原生包校验，不执行包内容或发布 Skill。
   * @param id 用户已观察到的市场条目身份。
   * @param signal 当前操作取消信号。
   * @returns 受限时效的预览与完整文件指纹，返回前清理下载中间文件。
   */
  @Remote('previewMarketSkill')
  previewMarketSkill(id: SkillMarketId, signal: AbortSignal): Promise<SkillMarketPreview> {
    return this.serialize(async () => {
      await this.expireMarketPreviews()
      const downloaded = await this.market.download(id, this.configOptions.maxSkillImportBytes, signal).catch((error: unknown) => {
        if (error instanceof CatalogError) fail(`catalog-${error.code}`, '')
        throw error
      })
      const temporary = await mkdtemp(join(this.root, '.market-'))
      try {
        let source: string
        if (downloaded.kind === 'zip') {
          source = join(temporary, 'download.zip'); await writeFile(source, downloaded.bytes)
        } else {
          source = join(temporary, 'content'); await mkdir(source)
          for (const file of downloaded.files) {
            const destination = join(source, ...file.path.split('/'))
            await mkdir(dirname(destination), { recursive: true })
            await writeFile(destination, file.bytes, { flag: 'wx', mode: file.executable ? 0o755 : 0o644 })
          }
        }
        const stage = await this.stageImport(source)
        if (this.closed || signal.aborted) { await stage.dispose(); signal.throwIfAborted(); throw new Error('Resource service closed') }
        for (const [oldest, previous] of this.marketPreviews) {
          if (this.marketPreviews.size < this.discovery.maxPreviews) break
          this.marketPreviews.delete(oldest); await previous.stage.dispose()
        }
        const previewId = brandString<SkillMarketPreviewId>(randomUUID())
        this.marketPreviews.set(previewId, { stage, sourceUrl: downloaded.sourceUrl, expiresAt: Date.now() + this.discovery.previewTtlMs })
        return { id: previewId, preview: stage.preview, sourceUrl: downloaded.sourceUrl }
      } finally { await rm(temporary, { recursive: true, force: true }) }
    })
  }

  /**
   * 将已审阅的同一份暂存包发布到受管目录，不重新下载或覆盖同名目录。
   * @param request 预览身份与用户观察到的文件指纹。
   * @returns 已导入的 Skill 名称；过期预览需要重新审阅。
   */
  @Remote('importMarketSkill')
  importMarketSkill(request: { id: SkillMarketPreviewId; fingerprint: string }): Promise<string> {
    return this.serialize(async () => {
      await this.expireMarketPreviews()
      const entry = this.marketPreviews.get(request.id)
      if (entry === undefined) fail('catalog-expired', '')
      const { stage } = entry
      if (stage.preview.fingerprint !== request.fingerprint) fail('conflict', stage.preview.name)
      try { await lstat(join(this.root, stage.preview.name)); fail('skill-exists', stage.preview.name) }
      catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error }
      await rename(stage.directory, join(this.root, stage.preview.name))
      this.marketPreviews.delete(request.id); await stage.dispose()
      await this.replaceProvider(); this.changed()
      return stage.preview.name
    })
  }

  /**
   * 关闭预览时释放该包；已释放的身份可重复关闭。
   * @param id 本次临时预览身份。
   * @returns 暂存清理完成。
   */
  @Remote('releaseMarketSkill')
  releaseMarketSkill(id: SkillMarketPreviewId): Promise<void> {
    return this.serialize(async () => {
      const entry = this.marketPreviews.get(id)
      this.marketPreviews.delete(id); await entry?.stage.dispose()
    })
  }

  /**
   * 查看当前实例可恢复的受管 Skill，不混入外部 Skill 或自动清空记录。
   * @returns 最近删除在前的原包记录。
   */
  @Remote('trashedSkills')
  trashedSkills(): Promise<TrashedSkill[]> { return this.discoveryRead(() => listTrashedSkills(this.root)) }

  /**
   * 校验并恢复原始完整包，同名现有 Skill 不会被覆盖。
   * @param id 已观察到的删除记录身份。
   * @returns 已恢复名称，并使资源目录失效重读。
   */
  @Remote('restoreSkill')
  restoreSkill(id: SkillTrashId): Promise<string> {
    return this.serialize(async () => {
      try {
        const name = await restoreTrashedSkill(this.root, id, async (path, expected) => {
          const stage = await this.stageImport(path)
          try { if (stage.preview.name !== expected) fail('invalid-skill', expected) } finally { await stage.dispose() }
        })
        await this.replaceProvider(); this.changed(); return name
      } catch (error) { if (error instanceof SkillTrashError) fail(error.code, ''); throw error }
    })
  }

  /**
 * 写入连接专属凭据，不返回明文。
 * @param request 连接、目标字段和值。
 * @returns 可保存在配置中的引用。
 */
  @Remote('saveSecret')
  async saveSecret(request: { id: McpId; target: 'env' | 'header'; key: string; value: string }): Promise<string> {
    const ref = credentialRef(`ATLAS_MCP_${request.id.replace(/[^A-Za-z0-9]/gu, '_')}_${randomUUID().replaceAll('-', '_')}`)
    await this.owner.credentials.set(ref, request.value)
    return ref
  }

  /**
 * 删除连接定义并停止其运行实例。
 * @param id 连接标识。
 * @returns 删除完成。
 */
  @Remote('deleteServer')
  deleteServer(id: McpId): Promise<void> {
    return this.serialize(async () => {
      await this.domain.table('servers').delete(id)
      this.checks.delete(id)
      await Promise.all([...(this.connections.get(id) ?? [])].map(handle => handle.dispose()))
      this.tested.delete(id); this.changed()
    })
  }

  /** 不扫描技能目录或发起握手的 MCP 运行摘要。
   * @returns 启用服务、当前连接、最近测试、失败及过期数量。
   */
  activitySummary(): {
    enabled: number
    connected: number
    tested: number
    failed: number
    stale: number
    services: McpServiceObservation[]
  } {
    const servers = [...this.domain.table('servers').entries()].map(([, server]) => server).filter(server => server.enabled)
    const services: McpServiceObservation[] = []
    let connected = 0, tested = 0, failed = 0, stale = 0
    for (const server of servers) {
      const live = [...(this.connections.get(server.id) ?? [])].map(handle => ({
        state: handle.snapshot().status, current: this.revisions.get(handle) === server.revision,
      }))
      const check = this.tested.get(server.id)
      const currentCheck = check !== undefined && !check.stale && check.check?.revision === server.revision
      const online = live.some(value => value.current && value.state === 'connected')
      const broken = live.some(value => value.current && value.state === 'failed')
      const outdated = live.some(value => !value.current) || check !== undefined && !currentCheck
      const state = online ? broken ? 'partial' : 'connected' : broken ? 'failed' : currentCheck ? check.status === 'connected' ? 'tested' : 'failed' : outdated ? 'stale' : 'unknown'
      services.push({ name: server.name, state, failure: broken ? 'connection' : state === 'failed' ? check?.check?.failure ?? 'connection' : null,
        ...(this.checks.has(server.id) ? { checking: true } : {}),
        checkedAt: currentCheck ? check.check?.checkedAt ?? null : null })
      if (online) connected++
      if (currentCheck && check.status === 'connected') tested++
      if (state === 'partial' || state === 'failed') failed++
      if (outdated) stale++
    }
    return { enabled: servers.length, connected, tested, failed, stale, services }
  }

  private status(id: McpId): McpStatus {
    const handle = [...(this.connections.get(id) ?? [])].at(-1), running = handle?.snapshot()
    const check = this.tested.get(id)?.check ?? null
    if (running !== undefined && handle !== undefined) return { id, origin: 'agent', status: running.status, error: running.error ?? '', tools: [...running.tools],
      stale: this.revisions.get(handle) !== this.domain.table('servers').get(id)?.revision, check }
    if (this.checks.has(id)) return { id, origin: 'test', status: 'connecting', error: '', tools: check?.tools ?? [], stale: false, check }
    return this.tested.get(id) ?? { id, origin: 'none', status: 'idle', error: '', tools: [], stale: false, check: null }
  }
  private async config(server: McpServer, cwd?: string): Promise<{ config: McpConfig } | { credential: string }> {
    const values = { ...(server.transport === 'stdio' ? server.env : server.headers) }
    const refs = server.transport === 'stdio' ? server.envRefs : server.headerRefs
    for (const [key, ref] of Object.entries(refs)) {
      const hit = await this.owner.credentials.resolve(credentialRef(ref))
      if (hit === undefined) return { credential: ref }
      values[key] = hit.value
    }
    return { config: server.transport === 'stdio' ? {
      serverName: server.namespace, transport: 'stdio', command: server.command, args: server.args,
      cwd: server.cwd || cwd || dirname(this.root), env: values,
      toolCallTimeoutMs: this.configOptions.mcpCallTimeoutMs, failOnStartupError: false,
    } : { serverName: server.namespace, transport: 'streamable-http', url: server.url,
      headers: values, toolCallTimeoutMs: this.configOptions.mcpCallTimeoutMs, failOnStartupError: false } }
  }

  /**
 * 在独立作用域检查握手和发现，返回前释放连接；取消保留旧记录，过期检查以 conflict 失败且不写回目录。
 * @param id 已保存连接。
 * @param signal 请求取消信号。
 * @returns 含检查时间、耗时、失败类别和工具清单的结果；运行连接状态不受影响。
 */
  @Remote('testServer')
  async testServer(id: McpId, signal: AbortSignal): Promise<McpStatus> {
    signal.throwIfAborted()
    const server = this.domain.table('servers').get(id)
    if (server === undefined) fail('server-not-found', id)
    const token = {}, startedAt = performance.now()
    this.checks.set(id, token)
    this.changed()
    let scope: Scope | undefined, handle: AtlasMcpConnection | undefined, disposal: Promise<void> | undefined
    let timer: NodeJS.Timeout | undefined
    const timeout = { expired: false }
    let failure: McpCheck['failure'] = null, error = '', tools: McpCheck['tools'] = []
    const stop = () => { disposal ??= handle?.dispose(); return disposal }
    const abort = () => { void stop()?.catch((_error: unknown) => { /* 下方 finally 等待同一释放结果并传播错误。 */ }) }
    try {
      try {
        const resolved = await this.config(server)
        signal.throwIfAborted()
        if ('credential' in resolved) { failure = 'credentials'; error = 'credential-required' }
        else {
          scope = createScope(this.owner, {})
          handle = this.connectMcp(scope.ctx, { ...resolved.config, failOnStartupError: true })
          timer = setTimeout(() => { timeout.expired = true; abort() }, this.configOptions.mcpTestTimeoutMs)
          signal.addEventListener('abort', abort, { once: true })
          if (signal.aborted) abort()
          await handle.ready
          const snapshot = handle.snapshot()
          tools = [...snapshot.tools]; error = snapshot.error ?? ''
          if (snapshot.status !== 'connected') failure = 'connection'
        }
      } catch (caught) {
        signal.throwIfAborted()
        failure = 'connection'; error = String(caught)
      } finally {
        clearTimeout(timer); signal.removeEventListener('abort', abort)
        try { await stop() } finally { await scope?.dispose() }
      }
      signal.throwIfAborted()
      if (this.checks.get(id) !== token || this.domain.table('servers').get(id)?.revision !== server.revision) fail('conflict', server.name)
      if (timeout.expired) { failure = 'timeout'; error = 'MCP connection check timed out' }
      const check: McpCheck = { revision: server.revision, checkedAt: Date.now(), durationMs: performance.now() - startedAt,
        status: failure === null ? 'passed' : 'failed', failure, tools }
      const result: McpStatus = { id, origin: 'test', status: failure === null ? 'connected' : 'failed', error, tools,
        stale: false, check }
      this.tested.set(id, result)
      return result
    } finally {
      if (this.checks.get(id) === token) {
        this.checks.delete(id)
        this.changed()
      }
    }
  }

  /**
   * 校验本次会话明确引用的资源，缺失时停止启动或首轮请求。
   * @param agent 当前 Agent。
   * @param role 当前预设代际的角色。
   * @returns 所有明确引用仍可用。
   */
  async assertAvailable(agent: Agent, role: Role): Promise<void> {
    const key = scopeOf(agent.ctx)
    if (key === undefined) throw new Error('Role resources require an Agent scope')
    const cwd = await this.owner.workingDirectory.ensure(agent)
    if (role.skills.mode === 'selected') {
      if (!this.hasSkillPolicy()) fail('skill-role-policy-unavailable', role.id)
      const available = new Set((await this.owner.skills.list({ cwd, scope: key })).map(skill => skill.name))
      for (const name of role.skills.names) if (!available.has(name)) fail('skill-unavailable', name)
    }
    if (role.mcp.mode === 'selected') {
      for (const id of role.mcp.names) if (!this.domain.table('servers').get(brandString<McpId>(id))?.enabled) fail('mcp-unavailable', id)
    }
  }

  /**
 * 绑定角色资源到实际 Agent，所有注册随 Agent 释放。
 * @param agent 当前 Agent。
 * @param role 本次角色配置。
 * @returns 初始连接结算完成。
 */
  async bind(agent: Agent, role: Role): Promise<void> {
    const key = scopeOf(agent.ctx)
    if (key === undefined) throw new Error('Role resources require an Agent scope')
    const prior = this.bindings.get(key)
    const preset = scopeParentOf(key)
    if (this.stockHost && prior?.role === role && prior.preset === preset) return prior.ready
    if (prior !== undefined) await prior.scope.dispose()
    const scope = createScope(this.owner, key)
    const ready = Promise.resolve().then(() => this.bindRoleResources(agent, role, scope.ctx)).catch(async (error: unknown) => {
      await scope.dispose()
      if (this.bindings.get(key)?.scope === scope) this.bindings.delete(key)
      throw error
    })
    this.bindings.set(key, { scope, preset, role, ready })
    agent.ctx.effect(() => async () => {
      if (this.bindings.get(key)?.scope === scope) this.bindings.delete(key)
      await scope.dispose()
    })
    await ready
  }

  private async bindRoleResources(agent: Agent, role: Role, ctx: Context): Promise<void> {
    if (this.hasSkillPolicy()) ctx.skills.restrict(!role.capabilities.includes('skills') || role.skills.mode === 'none' ? { allow: [] } : role.skills.mode === 'all' ? { deny: [] } : { allow: role.skills.names })
    const browserNamespace = this.stockHost ? 'atlas-playwright-mcp' : 'playwright-mcp'
    const nativeBrowser = (namespace: string): boolean => namespace === browserNamespace && role.id === 'browser'
      && this.owner.get('atlasRoles')?.isBuiltInMode('browser') === true
    const allowsServer = (namespace: string) => nativeBrowser(namespace) || [...this.domain.table('servers').entries()].some(([id, server]) =>
      server.enabled && server.namespace === namespace && selected(role.mcp, id))
    const allowsTool = (name: string): boolean => {
      if (!name.startsWith('mcp__')) return true
      if (name.startsWith(`mcp__${browserNamespace}__`) && nativeBrowser(browserNamespace)) return true
      return [...this.domain.table('servers').entries()].some(([id, server]) => server.enabled && selected(role.mcp, id)
        && name.startsWith(`mcp__${server.namespace}__`))
    }
    if (this.stockHost) {
      const tools: Context['tools'] & ToolPreparation = ctx.tools
      if (tools.restrictAtlasMcp === undefined || !this.hasMcpRolePolicy()) {
        fail('mcp-role-policy-unavailable', role.id)
      }
      tools.restrictAtlasMcp(allowsServer, allowsTool)
    } else {
      ctx.mcpResources.restrict(allowsServer)
      ctx.tools.filter(tool => allowsTool(tool.name))
    }
    ctx.tools.guard((exec) => {
      if (this.stockHost && ['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'].includes(exec.name)) {
        const args = exec.arguments
        if (args === null || typeof args !== 'object' || !('server' in args) || typeof args.server !== 'string' || !allowsServer(args.server)) {
          return 'MCP service is disabled or unavailable for this role'
        }
      }
      return allowsTool(exec.name) ? undefined : 'MCP service is disabled or unavailable for this role'
    })
    const cwd = await ctx.workingDirectory.ensure(agent)
    await this.assertAvailable(agent, role)
    for (const [id, server] of this.domain.table('servers').entries()) {
      if (!server.enabled || !selected(role.mcp, id)) continue
      const resolved = await this.config(server, cwd)
      if ('credential' in resolved) fail('credential-required', resolved.credential)
      const current = this.domain.table('servers').get(id)
      if (!current?.enabled || current.revision !== server.revision) fail('conflict', server.name)
      const handle = this.connectMcp(ctx, resolved.config, { id, available: () =>
        this.domain.table('servers').get(id)?.enabled === true && selected(role.mcp, id) })
      let set = this.connections.get(id)
      if (set === undefined) { set = new Set(); this.connections.set(id, set) }
      set.add(handle)
      this.revisions.set(handle, server.revision)
      const stop = handle.subscribe(() => { this.changed() })
      ctx.effect(() => async () => { stop(); set.delete(handle); await handle.dispose(); this.changed() })
      await handle.ready
      this.changed()
    }
  }
}
