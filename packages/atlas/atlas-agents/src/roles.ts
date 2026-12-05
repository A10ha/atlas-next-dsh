/**
 * 角色编辑、AI 草稿和原生预设装配。
 * @module
 */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Context, Service } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { NativeToolExecutor } from '@deepseek-ai/dsh-tool-executor-native'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-settings'
import { roleDomain, roleSchema, roleDraftSchema, generationSchema } from './schema.ts'
import { builtInModes, compileRole, initialRoles, readTemplates, stockPresetId } from './templates.ts'
import type { AtlasResources } from './resources.ts'
import type { GenerateRoleRequest, RoleCatalog, Role, RoleCheck, RoleId, RoleWrite } from './types.ts'
import type { Config } from './config.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { atlasRoles: AtlasRoles; atlasResources: AtlasResources }
}

/** 已验证的预设装配入口和可用模式。 */
export interface RoleDeployment {
  readonly rolePrefix: string
  readonly compaction: string
  readonly resourceBinding: string
  readonly purgeBinding?: string
  readonly fileTools?: string
  readonly builtInModes: boolean | readonly string[]
  readonly stockHost?: boolean
}

const atlasDeployment: RoleDeployment = {
  rolePrefix: '', compaction: '@deepseek-ai/dsh-atlas-memory/compaction',
  resourceBinding: '@deepseek-ai/dsh-atlas-agents/binding', builtInModes: true,
}

const roleBackupSchema = z.object({ version: z.literal(1), roles: z.array(roleSchema) }).strict()
  .refine(({ roles }) => new Set(roles.map(role => role.id)).size === roles.length, 'Duplicate backup role id')
  .refine(({ roles }) => roles.every(role => role.revision > 0), 'Backup roles require a saved revision')

/** 角色的持久配置、生成请求与组合注册。 */
export class AtlasRoles extends TypertRemoteService {
  static inject = ['storageDomain', 'agentPresets', 'atlasResources', 'agents', 'sessions', 'settings', 'credentials']
  private domain!: Domain<typeof roleDomain>
  private templates!: Awaited<ReturnType<typeof readTemplates>>
  private readonly registrations = new Map<RoleId, () => Promise<void>>()
  private readonly modes = new Map<RoleId, Role>()
  private readonly listeners = new Set<() => void>()
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly owner: Context, private readonly configOptions: Config,
    private readonly deployment: RoleDeployment = atlasDeployment) { super(owner, 'atlasRoles') }
  protected async [Service.init](): Promise<void> {
    this.domain = await this.owner.storageDomain.open(roleDomain)
    this.owner.effect(() => async () => {
      this.listeners.clear()
      await this.tail.catch((_error: unknown) => { /* 请求已返回错误，释放仍需等待结束。 */ })
      await Promise.all([...this.registrations.values()].map(dispose => dispose()))
      await this.domain.close()
    })
    this.templates = await readTemplates(this.deployment.compaction, this.deployment.fileTools)
    if ([...this.domain.table('roles').entries()].length === 0) {
      for (const role of initialRoles(this.deployment.rolePrefix)) await this.domain.table('roles').put(role.id, role)
    }
    const occupied = new Set((this.deployment.stockHost ? this.owner.agentPresets.inspectCompositions() :
      await this.owner.agentPresets.list()).map(preset => preset.id))
    for (const [, role] of this.domain.table('roles').entries()) if (role.enabled) {
      if (occupied.has(role.id)) {
        this.owner.logger.warn(`角色 ${role.id} 与现有预设重名，已保留原生预设。`)
      } else if (role.skills.mode === 'selected' && !this.owner.atlasResources.hasSkillPolicy()) {
        this.owner.logger.warn(`角色 ${role.id} 需要当前 DSH 版本缺少的 Skill 白名单。`)
      } else await this.mount(role)
    }
    const availableModes = this.deployment.builtInModes
    for (const mode of builtInModes()) {
      if (availableModes !== true && (availableModes === false || !availableModes.includes(mode.id))) continue
      if (this.domain.table('roles').get(mode.id) !== undefined || occupied.has(mode.id)) {
        this.owner.logger.warn(`内置模式 ${mode.id} 的标识已被现有角色或预设占用；保留原配置，不启用该内置模式。`)
        continue
      }
      this.modes.set(mode.id, mode)
      await this.mount(mode)
      const mounted = await this.owner.agentPresets.resolve(mode.id)
      if (mounted.broken !== undefined) {
        this.modes.delete(mode.id)
        this.owner.logger.warn(`内置模式 ${mode.id} 未能激活；保留原生加载诊断，不授予模式能力。`, mounted.broken)
      }
    }
    this.owner.effect(() => this.owner.atlasResources.observe(() => { this.changed() }))
    if (this.deployment.stockHost) this.owner.on('agent-preset/definitions-changed', () => { this.changed() })

  }
  private changed(): void {
    for (const listener of [...this.listeners]) {
      try { listener() }
      catch (error) { this.owner.logger.warn('Role catalog observer failed', error) }
    }
  }
  private definition(role: Role) {
    const compositionRole = this.deployment.stockHost && role.skills.mode === 'none' ?
      { ...role, capabilities: role.capabilities.filter(capability => capability !== 'skills') } : role
    const definition = compileRole(compositionRole, this.templates[role.template])
    return { ...definition, plugins: [...definition.plugins,
      ...(this.modes.get(role.id) === role && role.id === 'purge' ? [{
        id: 'atlas-purge-binding', name: this.deployment.purgeBinding ?? '@deepseek-ai/dsh-atlas-agents/purge-binding',
      }] : []), {
        id: 'atlas-role-resources', name: this.deployment.resourceBinding, config: { role },
      }] }
  }
  private async mount(role: Role): Promise<void> {
    const registered = await this.owner.agentPresets.register(this.definition(role))
    this.registrations.set(role.id, registered)
  }
  /**
   * 检查标识是否属于本实例成功挂载的源码模式。
   * @param id 原生预设或角色标识。
   * @returns 模式由源码提供且没有被用户角色占用时为真。
   */
  isBuiltInMode(id: RoleId | string): boolean {
    return this.modes.has(brandString<RoleId>(id))
  }
  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const task = this.tail.then(action)
    this.tail = task.catch((_error: unknown) => { /* 已失败请求不能阻止后续独立修改。 */ })
    return task
  }

  /**
 * 读取角色和当前可用资源。
 * @param cwd 可选项目目录。
 * @returns 不含秘密的编辑清单。
 */
  @Remote('catalog')
  async catalog(cwd?: string): Promise<RoleCatalog> {
    const [resources, automationPresets] = await Promise.all([this.owner.atlasResources.catalog(cwd), this.deployment.stockHost
      ? this.owner.agentPresets.list().then(rows => rows.filter(row => row.broken === undefined)
        .map(row => ({ id: row.id, name: row.name ?? row.id })))
      : undefined])
    return { roles: [...[...this.domain.table('roles').entries()].map(([, value]) => value), ...this.modes.values()],
      defaultId: this.owner.agentPresets.defaultId, resources, builtInRoleIds: [...this.modes.keys()],
      ...(automationPresets === undefined ? {} : { automationPresets }) }
  }

  /**
 * 订阅目录；变更不会轮询或覆盖客户端草稿。
 * @param cwd 项目目录。
 * @param signal 订阅释放信号。
 * @returns 当前基线及后续快照。
 */
  @Remote({ mode: 'stream' })
  async *followCatalog(cwd: string | undefined, signal: AbortSignal): AsyncIterable<RoleCatalog> {
    let wake: (() => void) | undefined
    let dirty = true
    const isAborted = () => signal.aborted
    const changed = () => { dirty = true; wake?.() }
    this.listeners.add(changed)
    signal.addEventListener('abort', changed)
    try {
      while (!signal.aborted) {
        if (!dirty) await new Promise<void>((resolve) => { wake = resolve; if (dirty || signal.aborted) resolve() })
        if (isAborted()) break
        dirty = false; wake = undefined
        yield await this.catalog(cwd)
      }
    } finally { this.listeners.delete(changed); signal.removeEventListener('abort', changed) }
  }

  /**
 * 只检查配置与资源引用，不执行角色任务。
 * @param role 待检查配置。
 * @param cwd 项目目录。
 * @returns 缺失项及就绪状态。
 */
  @Remote('check')
  async check(role: Role, cwd?: string): Promise<RoleCheck> {
    roleSchema.parse(role)
    const resources = await this.owner.atlasResources.catalog(cwd)
    const issues: RoleCheck['issues'] = []
    if (!this.owner.atlasResources.hasMcpRolePolicy()) issues.push({ code: 'mcp-role-policy-unavailable', resource: role.id })
    if (role.skills.mode === 'selected') {
      if (!this.owner.atlasResources.hasSkillPolicy()) issues.push({ code: 'skill-role-policy-unavailable', resource: role.id })
      for (const name of role.skills.names) if (!resources.skills.some(skill => skill.name === name && skill.enabled)) issues.push({ code: 'skill-unavailable', resource: name })
    }
    if (role.mcp.mode === 'selected') {
      for (const id of role.mcp.names) if (!resources.servers.some(server => server.id === id && server.enabled)) issues.push({ code: 'mcp-unavailable', resource: id })
    }
    for (const server of resources.servers) {
      if (!server.enabled || role.mcp.mode === 'none' || (role.mcp.mode === 'selected' && !role.mcp.names.includes(server.id))) continue
      for (const ref of [...Object.values(server.envRefs), ...Object.values(server.headerRefs)]) {
        if (await this.owner.credentials.resolve(credentialRef(ref)) === undefined) issues.push({ code: 'credential-required', resource: server.name })
      }
    }
    if (role.skills.mode !== 'none' && !role.capabilities.includes('skills')) issues.push({ code: 'skill-tool-disabled', resource: '' })
    for (const id of role.delegates) if (!this.domain.table('roles').get(id)?.enabled) issues.push({ code: 'role-unavailable', resource: id })
    return { ready: issues.length === 0, issues }
  }

  /**
 * 保存角色并更新后续 Agent 可用的定义，运行中 Agent 保留原生代际。
 * @param request 当前角色和观察修订。
 * @returns 已保存角色。
 */
  @Remote('save')
  save(request: RoleWrite): Promise<Role> {
    return this.serialize(async () => {
      const role = roleSchema.parse(request.role), old = this.domain.table('roles').get(role.id)
      if (this.modes.has(role.id)) throw new RemoteError('atlas-config/invalid', 'builtin-mode', { code: 'builtin-mode', resource: role.id })
      if ((old?.revision ?? null) !== request.ifRevision) throw new RemoteError('atlas-config/invalid', 'conflict', { code: 'conflict', resource: role.id })
      if (!this.registrations.has(role.id) && (await this.owner.agentPresets.list()).some(preset => preset.id === role.id)) {
        throw new RemoteError('atlas-config/invalid', 'conflict', { code: 'conflict', resource: role.id })
      }
      const saved = { ...role, revision: (old?.revision ?? 0) + 1 }
      this.assertWritable(saved)
      await this.persistRole(saved, old)
      return saved
    })
  }

  /**
   * 导出当前持久角色及其资源引用，原生预设、内置模式和默认角色选择由目标实例持有。
   * @param forStock 导出到原版 DSH 时统一角色及其委派引用的标识。
   * @returns 可由另一个 Atlas 角色服务读取的版本化文档。
   */
  exportBackup(forStock: boolean = false): string {
    const roles = [...this.domain.table('roles').entries()].map(([, role]) => role)
      .sort((left, right) => left.id.localeCompare(right.id))
    const archived = forStock && !this.deployment.stockHost ? roles.map(role => ({ ...role,
      id: brandString<RoleId>(stockPresetId(role.id)),
      delegates: role.delegates.map(id => brandString<RoleId>(stockPresetId(id))),
    })) : roles
    return JSON.stringify(roleBackupSchema.parse({ version: 1, roles: archived }))
  }

  /**
   * 转换导出归档中其他领域保存的角色引用。
   * @param id 源配置档的预设标识。
   * @returns 目标原版 DSH 配置档的预设标识。
   */
  presetIdForStock(id: string): string {
    return this.deployment.stockHost ? id : stockPresetId(id)
  }

  /**
   * 校验角色归档结构，并可检查当前预设和目标角色的身份冲突。
   * @param document 已通过归档校验的角色文档。
   * @param forRestore 是否同时检查当前目标。
   * @returns 目标检查启用时等待原生预设目录。
   */
  validateBackup(document: string, forRestore: boolean = false): void | Promise<void> {
    const { roles } = roleBackupSchema.parse(JSON.parse(document))
    if (forRestore) return this.restorableRoles(roles).then(() => {})
  }

  /**
   * 恢复角色定义，逐项保留版本。失败后可再次导入同一归档。
   * @param document 已通过归档校验的角色文档。
   * @returns 所有归档角色均存在且应启用的角色已按宿主规则注册。
   */
  restoreBackup(document: string): Promise<void> {
    return this.serialize(async () => {
      const { roles } = roleBackupSchema.parse(JSON.parse(document))
      for (const { role, previous } of await this.restorableRoles(roles)) {
        await this.persistRole(role, previous)
      }
    })
  }

  private async restorableRoles(roles: readonly Role[]): Promise<{ role: Role; previous: Role | undefined }[]> {
    const pristine = new Map(initialRoles(this.deployment.rolePrefix).map(role => [role.id, role]))
    const occupied = new Set((await this.owner.agentPresets.list()).map(preset => preset.id))
    const target = this.domain.table('roles')
    const writes: { role: Role; previous: Role | undefined }[] = []
    for (const role of roles) {
      const previous = target.get(role.id)
      if (this.modes.has(role.id) || (occupied.has(role.id) && !this.registrations.has(role.id))) {
        throw new Error(`Backup role conflicts with existing preset: ${role.id}`)
      }
      const unchanged = isDeepStrictEqual(previous, role)
      if (unchanged && (!role.enabled || this.registrations.has(role.id))) continue
      if (!unchanged && previous !== undefined &&
        (role.revision <= previous.revision || !isDeepStrictEqual(previous, pristine.get(role.id)))) {
        throw new Error(`Backup role conflicts with existing role: ${role.id}`)
      }
      this.assertWritable(role)
      writes.push({ role, previous })
    }
    return writes
  }

  private assertWritable(role: Role): void {
    if (role.enabled && role.skills.mode === 'selected' && !this.owner.atlasResources.hasSkillPolicy()) throw new RemoteError('atlas-config/invalid', 'skill-role-policy-unavailable', { code: 'skill-role-policy-unavailable', resource: role.id })
    if (!role.enabled && role.id === this.owner.agentPresets.defaultId) throw new RemoteError('atlas-config/invalid', 'default-role', { code: 'default-role', resource: role.id })
    if (role.template === 'minimal' && (role.capabilities.includes('skills') || role.capabilities.includes('delegate'))) throw new RemoteError('atlas-config/invalid', 'minimal-template-capabilities', { code: 'minimal-template-capabilities', resource: '' })
  }

  private async persistRole(saved: Role, old: Role | undefined): Promise<void> {
    const roles = this.domain.table('roles')
    if (saved.enabled) {
      if (this.deployment.stockHost) {
        const previous = this.registrations.get(saved.id)
        await previous?.()
        this.registrations.delete(saved.id)
        try {
          await this.mount(saved)
          const { broken } = await this.owner.agentPresets.resolve(saved.id)
          if (broken !== undefined) throw new RemoteError('agent-preset/invalid', broken, { agentPreset: saved.id, reason: broken })
          await roles.put(saved.id, saved)
        } catch (error) {
          await this.registrations.get(saved.id)?.()
          this.registrations.delete(saved.id)
          if (previous !== undefined && old !== undefined) await this.mount(old)
          throw error
        }
      } else {
        const dispose = await this.owner.agentPresets.replace(this.definition(saved), () => roles.put(saved.id, saved))
        this.registrations.set(saved.id, dispose)
      }
    } else {
      await roles.put(saved.id, saved)
      await this.registrations.get(saved.id)?.()
      this.registrations.delete(saved.id)
    }
    this.changed()
  }

  /**
 * 将角色设为后续新会话默认值。
 * @param id 可用角色。
 * @returns 设置持久化完成。
 */
  @Remote('makeDefault')
  makeDefault(id: RoleId): Promise<void> {
    return this.serialize(async () => {
      const role = this.domain.table('roles').get(id) ?? this.modes.get(id)
      if (this.modes.has(id) && id === 'purge') throw new RemoteError('atlas-config/invalid', 'builtin-mode-default', { code: 'builtin-mode-default', resource: id })
      if (!role?.enabled || !this.registrations.has(id)) throw new RemoteError('atlas-config/invalid', 'role-unavailable', { code: 'role-unavailable', resource: '' })
      await this.owner.settings.update('agent-preset-registry', { selectedDefault: id })
      this.changed()
    })
  }

  /**
 * 删除非默认角色；引用它的配置需显式重新选择。
 * @param id 角色身份。
 * @returns 删除完成。
 */
  @Remote('deleteRole')
  deleteRole(id: RoleId): Promise<void> {
    return this.serialize(async () => {
      if (this.modes.has(id)) throw new RemoteError('atlas-config/invalid', 'builtin-mode', { code: 'builtin-mode', resource: id })
      if (id === this.owner.agentPresets.defaultId) throw new RemoteError('atlas-config/invalid', 'default-role', { code: 'default-role', resource: '' })
      await this.domain.table('roles').delete(id)
      await this.registrations.get(id)?.(); this.registrations.delete(id)
      this.changed()
    })
  }

  /**
 * 根据实际目录生成结构化草稿；不写角色、不安装资源。
 * @param request 描述、模型和可选基础角色。
 * @param signal 请求取消信号。
 * @returns 待用户审阅的角色配置。
 */
  @Remote('generate')
  async generate(request: GenerateRoleRequest, signal: AbortSignal): Promise<Role> {
    signal.throwIfAborted()
    const parsed = z.object({
      instruction: z.string().trim().min(1).max(8000), provider: z.string().min(1), model: z.string().min(1),
      base: roleDraftSchema.nullable(), cwd: z.string().optional(),
    }).strict().parse(request)
    const catalog = await this.owner.atlasResources.catalog(parsed.cwd)
    const base = parsed.base ?? { ...initialRoles(this.deployment.rolePrefix)[0], id: brandString<RoleId>(`role-${randomUUID()}`), revision: 0 }
    const sessionId = SessionId(randomUUID())
    let handle: AgentHandle | undefined
    let output = '', completed = false
    const hasCompleted = () => completed
    const stop = this.owner.on('session/event', (session, event) => {
      if (session.id !== sessionId) return
      if (event.type === 'assistant/message') output = event.data.message.content.filter(part => part.type === 'text').map(part => part.text).join('\n')
      if (event.type === 'turn/end') completed = event.data.reason.kind === 'completed'
    })
    const timeout = new AbortController()
    const activeSignal = AbortSignal.any([signal, timeout.signal])
    const cancel = () => { handle?.agent.cancel({ kind: 'user' }) }
    const timer = setTimeout(() => { timeout.abort(new Error('Role generation timed out')) }, this.configOptions.generationTimeoutMs)
    activeSignal.addEventListener('abort', cancel, { once: true })
    const bounded = (items: object[]): string => {
      const accepted: object[] = []
      for (const item of items) {
        if (JSON.stringify([...accepted, item]).length > this.configOptions.generationCatalogMaxChars) break
        accepted.push(item)
      }
      return JSON.stringify(accepted)
    }
    try {
      handle = await this.owner.agents.create({ sessionId, meta: { origin: 'subagent' }, signal: activeSignal,
        agentOptions: { provider: parsed.provider, model: parsed.model },
        setup: (ctx) => {
          ctx.tools.setExecutor(new NativeToolExecutor(ctx))
          if (this.deployment.stockHost) {
            ctx.tools.restrict({ allow: [] })
            ctx.tools.guard(() => 'Role drafts cannot call tools')
          } else ctx.tools.filter(() => false)
        } })
      activeSignal.throwIfAborted()
      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: [
        'ATLAS_ROLE_GENERATION',
        'Create an editable agent role. Return ONLY JSON fields name,description,prompt,template,capabilities,skills,mcp,delegates. Write human content in the user language. No tools or commands are available. Never claim to configure or install anything.',
        'template: standard or ptc. capabilities: read,write,terminal,web,skills,delegate,schedule. For read-only tasks omit write and terminal. mcp: {mode:"selected"|"none",names:[]}; mcp.names uses server IDs, never display names. delegates: []. Do not invent resources. Missing resources can be described in the prompt as optional requirements.',
        catalog.skillPolicyAvailable === false ? 'skills: {mode:"all"|"none",names:[]}. Choose none when a subset is requested.' : 'skills: {mode:"selected"|"none",names:[]}; skills.names uses exact skill names.',
        `Available skills: ${bounded(catalog.skills.filter(skill => skill.enabled).map(skill => ({ name: skill.name, description: skill.description })))}`,
        `Available MCP: ${bounded(catalog.servers.filter(server => server.enabled).map(server => ({ id: server.id, name: server.name })))}`,
        `Base: ${JSON.stringify(base)}`, `User request: ${parsed.instruction}`,
      ].join('\n') }], source: { kind: 'atlas-role-generation' } }))
      await handle.agent.whenIdle()
      activeSignal.throwIfAborted()
      if (!hasCompleted() || !await this.owner.sessions.flush(handle.agent.session)) throw new RemoteError('atlas-config/invalid', 'generation-failed', { code: 'generation-failed', resource: '' })
      let generated: unknown
      try { generated = JSON.parse(output.trim().replace(/^```(?:json)?\s*|\s*```$/gu, '')) }
      catch (_error) {
        throw new RemoteError('atlas-config/invalid', 'invalid-generation', { code: 'invalid-generation', resource: '' })
      }
      const proposal = generationSchema.safeParse(generated)
      if (!proposal.success) throw new RemoteError('atlas-config/invalid', 'invalid-generation', { code: 'invalid-generation', resource: '' })
      proposal.data.mcp.names = proposal.data.mcp.names.map((name) => {
        if (catalog.servers.some(server => server.id === name)) return name
        const matches = catalog.servers.filter(server => server.enabled && server.name === name)
        const [match] = matches
        return matches.length === 1 && match !== undefined ? match.id : name
      })
      const role = roleSchema.parse({
        ...base, ...proposal.data, id: base.id, revision: base.revision, enabled: base.enabled, advanced: false,
      })
      const check = await this.check(role, parsed.cwd)
      if (!check.ready) throw new RemoteError('atlas-config/invalid', 'invalid-generation', { code: 'invalid-generation', resource: check.issues.map(issue => issue.resource || issue.code).join(', ') })
      return role
    } finally { clearTimeout(timer); activeSignal.removeEventListener('abort', cancel); stop(); await handle?.dispose() }
  }
}
