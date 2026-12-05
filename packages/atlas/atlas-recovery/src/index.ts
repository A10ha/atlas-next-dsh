/** 当前实例的恢复点、目录策略和空闲自动备份。 @module */
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync } from 'node:fs'
import { access, mkdir, realpath, unlink, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { redactSecrets } from '@deepseek-ai/dsh-settings'
import { principalOf, Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-config-editor'
import type {} from '@deepseek-ai/dsh-hmr'
import type {} from '@deepseek-ai/dsh-atlas-channels'
import { captureFiles, checksum, containsPath, parseSnapshot, realDirectory, snapshotRoots, summarize, type Snapshot } from './snapshot.ts'
import { cancelPendingRestore, stageRestore, pendingPath } from './restore.ts'
import { capturePluginData } from './portable.ts'
import type { BackupId, BackupPreferences, BackupPreview, BackupRecord, RecoveryFailure, RecoveryStatus, RestoreResult } from './types.ts'

export { prepareRecovery } from './restore.ts'
export { capturePluginData } from './portable.ts'

const object = z.record(z.string(), z.json())
const preferences = z.object({
  directory: z.string().min(1), automatic: z.boolean(),
  intervalHours: z.number().int().min(1).max(720), keepCount: z.number().int().min(1).max(365),
}).strict()
const savedSchema = z.object({ version: z.literal(1), preferences, lastBackupAt: z.number().nullable(), nextBackupAt: z.number().nullable(), automaticState: z.enum(['off', 'scheduled', 'waiting', 'failed']) }).strict()
const backupName = /^atlas-next-(manual|automatic|safety)-(\d+)-([a-f0-9-]+)\.json$/u
const pendingImportSchema = z.object({ version: z.literal(1), safetyBackup: z.string().regex(backupName),
  digest: z.string().regex(/^[a-f0-9]{64}$/u), document: z.string() }).strict()
type PendingImport = z.infer<typeof pendingImportSchema>

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** 备份策略、操作或恢复安排变化。 @mode parallel */
    'atlas-recovery/status-changed'(): void
  }
}

/** 必需路径与部署上限；用户的目录和自动策略独立持久化。 */
export interface Config {
  /** 当前产品数据目录。 */
  readonly home: string
  /** 完整 JSON 备份最大 UTF-8 字节数。 */
  readonly maxBackupBytes: number
  /** 调度器重查空闲和期限的间隔。 */
  readonly pollIntervalMs: number
  /** 全新实例采用的备份策略。 */
  readonly defaults: BackupPreferences
}

declare module '@deepseek-ai/cordis' { interface Context { atlasRecovery: AtlasRecovery } }

function fail(code: RecoveryFailure, cause?: unknown): never {
  throw new RemoteError('atlas-recovery/failed', code, { code }, cause === undefined ? undefined : { cause })
}

function validateKeys(schema: Schema, value: unknown, path = ''): void {
  if (value === null || typeof value !== 'object') return
  if (schema.type === 'transform' && schema.inner !== undefined) { validateKeys(schema.inner, value, path); return }
  if (schema.type === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      const field = Object.hasOwn(schema.dict ?? {}, key) ? schema.dict?.[key] : undefined
      if (field === undefined) throw new Error(`Unavailable setting field: ${path}.${key}`)
      validateKeys(field, child, `${path}.${key}`)
    }
  } else if ((schema.type === 'array' || schema.type === 'dict') && schema.inner !== undefined) {
    for (const child of Object.values(value)) validateKeys(schema.inner, child, `${path}[]`)
  }
}

function rejectExpressions(value: z.core.util.JSONType): void {
  if (value === null || typeof value !== 'object') return
  if (Object.hasOwn(value, '__jsExpr')) throw new Error('Executable settings are not supported in backups')
  for (const child of Object.values(value)) rejectExpressions(child)
}

/** 备份在持久化检查点读取；恢复只暂存，由启动准备模块切换并验证启动。 */
export class AtlasRecovery extends TypertRemoteService {
  static inject = ['agents', 'settings', 'configEditor', 'sessionPersistence', 'storageDomain', 'atlasChannels']
  static Config: Schema<Config> = Schema.object({
    home: Schema.string().required(), maxBackupBytes: Schema.natural().min(1024).required(),
    pollIntervalMs: Schema.natural().min(100).required(),
    defaults: Schema.object({
      directory: Schema.string().required(), automatic: Schema.boolean().required(),
      intervalHours: Schema.natural().min(1).max(720).required(), keepCount: Schema.natural().min(1).max(365).required(),
    }).required(),
  })
  private readonly home: string
  private readonly statePath: string
  private readonly importPath: string
  private state: z.infer<typeof savedSchema>
  private operation: Promise<unknown> | undefined
  private closed = false
  private stepBarrier: Promise<void> = Promise.resolve()
  private portableSource: Context | undefined
  private readonly validity = new Map<string, { mtimeMs: number; bytes: number; valid: boolean }>()

  constructor(ctx: Context, private readonly config: Config,
    private readonly pluginData?: {
      capture: () => Promise<Pick<Snapshot, 'files' | 'appVersion'>>
      validate: (data: Snapshot) => void
      checkTargets: (data: Snapshot) => void | Promise<void>
      validateAssets: (data: Snapshot) => Promise<void>
      importArchive: (data: Snapshot) => Promise<void>
    }) {
    super(ctx, 'atlasRecovery')
    mkdirSync(config.home, { recursive: true, mode: 0o700 })
    this.home = realDirectory(config.home)
    this.statePath = join(this.home, 'recovery', pluginData === undefined ? 'preferences.json' : 'plugin-preferences.json')
    this.importPath = join(this.home, 'recovery', 'pending-plugin-import.json')
    this.state = existsSync(this.statePath) ? savedSchema.parse(JSON.parse(readFileSync(this.statePath, 'utf8'))) : {
      version: 1, preferences: preferences.parse(config.defaults), lastBackupAt: null,
      nextBackupAt: config.defaults.automatic ? Date.now() + config.defaults.intervalHours * 3600000 : null,
      automaticState: config.defaults.automatic ? 'scheduled' : 'off',
    }
    ctx.on('agent/pre-step', async (_payload, next) => { await this.stepBarrier; return next() })
    if (pluginData === undefined) {
      ctx.inject(['atlasMemory', 'atlasRoles', 'atlasResources', 'atlasWorkbench', 'atlasCosts', 'attachments'], (child) => {
        child.effect(() => {
          this.portableSource = child
          return () => { this.portableSource = undefined }
        }, 'atlas-recovery: portable export')
      })
    }
    ctx.effect(() => {
      const timer = setInterval(() => { void this.automaticTick().catch((error: unknown) => { ctx.logger.error('Automatic backup failed', error) }) }, config.pollIntervalMs)
      timer.unref()
      return async () => { this.closed = true; clearInterval(timer); await this.operation?.catch((error: unknown) => { ctx.logger.error('Backup stopped with a failure', error) }) }
    }, 'atlas-recovery: automatic backup lifecycle')
  }

  private persist(): Promise<void> { return writeFileAtomic(this.statePath, JSON.stringify(this.state), { mode: 0o600, dirMode: 0o700 }) }

  private hasPendingRestore(): boolean {
    return this.pluginData === undefined && existsSync(pendingPath(this.home))
  }

  private assertOwner(): void {
    if (principalOf(this.ctx.invocation) !== undefined) fail('owner-required')
  }

  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (this.operation !== undefined || this.closed) fail('busy')
    const task = Promise.resolve().then(operation)
    this.operation = task
    this.ctx.emit('atlas-recovery/status-changed')
    try { return await task } finally { this.operation = undefined; this.ctx.emit('atlas-recovery/status-changed') }
  }

  private async directory(path: string): Promise<string> {
    if (!isAbsolute(path) || path.trim() === '') fail('directory')
    try {
      await mkdir(path, { recursive: true, mode: 0o700 })
      const canonical = await realpath(path)
      if (snapshotRoots.some(root => containsPath(join(this.home, root), canonical))
        || containsPath(join(this.home, 'recovery'), canonical) || canonical === this.home) fail('directory')
      await access(canonical, constants.R_OK | constants.W_OK)
      const probe = join(canonical, `.atlas-probe-${randomUUID()}`)
      await writeFile(probe, '', { flag: 'wx', mode: 0o600 }); unlinkSync(probe)
      return canonical
    } catch (cause) { fail('directory', cause) }
  }

  private read(id: BackupId): string {
    if (!backupName.test(id)) fail('invalid-backup')
    const path = join(this.state.preferences.directory, id)
    const stat = lstatSync(path)
    if (!stat.isFile()) fail('invalid-backup')
    if (stat.size > this.config.maxBackupBytes) fail('too-large')
    return readFileSync(path, 'utf8')
  }

  private source(request: { readonly id?: BackupId; readonly document?: string }): string {
    if (request.id !== undefined) {
      if (request.document !== undefined) fail('invalid-backup')
      return this.read(request.id)
    }
    const document = request.document ?? this.pendingImport()?.document
    if (document === undefined) fail('invalid-backup')
    return document
  }

  private pendingImport(): PendingImport | undefined {
    if (this.pluginData === undefined) return undefined
    try {
      const stat = lstatSync(this.importPath, { throwIfNoEntry: false })
      if (stat === undefined) return undefined
      if (!stat.isFile() || stat.size > this.config.maxBackupBytes * 6 + 512) fail('invalid-backup')
      const pending = pendingImportSchema.parse(JSON.parse(readFileSync(this.importPath, 'utf8')))
      if (checksum(pending.document) !== pending.digest) fail('invalid-backup')
      return pending
    } catch (cause) { fail('import-incomplete', cause) }
  }

  private parse(document: string): Snapshot {
    let data: Snapshot
    try { data = this.parseDocument(document) } catch (cause) { fail(cause instanceof RangeError ? 'too-large' : 'invalid-backup', cause) }
    if (this.pluginData !== undefined) {
      try { this.pluginData.validate(data) } catch (cause) { fail('invalid-backup', cause) }
      return data
    }
    const available = this.ctx.settings.describe({ redactSecrets: true })
    const entries = this.ctx.configEditor.entries()
    for (const row of data.settings) {
      const descriptor = available.find(item => item.ns === row.ns)
      if (descriptor === undefined) fail('invalid-backup')
      try {
        const schema = new Schema(object.parse(descriptor.schema) as Partial<Schema<unknown>>)
        rejectExpressions(row.section)
        validateKeys(schema, row.section)
        if (redactSecrets(schema as Schema<never>, row.section).secrets.some(secret => secret.set)) fail('invalid-backup')
        const entry = entries.find(item => item.options.id === row.ns)
        if (entry?.fiber === undefined) fail('invalid-backup')
        entry.fiber.resolveConfig({ ...entry.options.config, ...row.section })
      } catch (cause) { fail('invalid-backup', new Error(`Invalid settings: ${row.ns}`, { cause })) }
    }
    return data
  }

  private parseDocument(document: string): Snapshot {
    return parseSnapshot(document, this.config.maxBackupBytes,
      this.pluginData === undefined ? 'atlas-next-snapshot' : 'atlas-next-plugin-snapshot')
  }

  private async capture(): Promise<string> {
    if (this.ctx.agents.list().some(agent => agent.status === 'running')) fail('busy')
    if (this.pluginData !== undefined) return this.pluginArchive(this.pluginData.capture)
    const entries = this.ctx.configEditor.entries()
    for (const [id, key, directory] of [
      ['session-persistence-jsonl', 'root', 'sessions'], ['storage-json', 'root', 'storages'],
      ['atlas-agents', 'managedSkillDirectory', 'managed-skills'],
    ] as const) {
      const config = entries.find(entry => entry.options.id === id)?.fiber?.effectiveConfig
      const path: unknown = config === null || typeof config !== 'object' ? undefined : Reflect.get(config, key)
      if (typeof path !== 'string' || resolve(path) !== resolve(this.config.home, directory)) fail('layout')
    }
    let release = (): void => {}
    this.stepBarrier = new Promise<void>((resolve) => { release = resolve })
    try {
      await this.ctx.sessionPersistence.flush()
      return await this.ctx.storageDomain.checkpoint(() => {
        const descriptors = this.ctx.settings.describe({ redactSecrets: true })
        const files = captureFiles(this.home, this.config.maxBackupBytes)
        const channels = files.find(row => row.path === 'storages/atlas_channels.json')
        if (channels !== undefined) {
          const raw = object.parse(JSON.parse(Buffer.from(channels.data, 'base64').toString('utf8')))
          const stable = object.parse(JSON.parse(this.ctx.atlasChannels.exportBackup()))
          const bytes = Buffer.from(JSON.stringify({ ...raw, global: stable['state'] }))
          channels.data = bytes.toString('base64'); channels.digest = checksum(bytes)
        }
        const document = JSON.stringify({
          format: 'atlas-next-snapshot', version: 1, createdAt: Date.now(),
          appVersion: z.object({ version: z.string() }).parse(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))).version,
          files, settings: descriptors.map(row => ({ ns: row.ns, section: object.parse(row.value) })),
          secretsOmitted: descriptors.filter(row => row.secrets?.some(secret => secret.set)).map(row => row.ns),
        } satisfies Snapshot)
        if (Buffer.byteLength(document) > this.config.maxBackupBytes) fail('too-large')
        return Promise.resolve(document)
      })
    } finally { release() }
  }

  private async pluginArchive(capture: () => Promise<Pick<Snapshot, 'files' | 'appVersion'>>): Promise<string> {
    const backup = await capture().catch((cause: unknown) => fail(cause instanceof RangeError ? 'too-large' : 'storage', cause))
    const document = JSON.stringify({ ...backup, format: 'atlas-next-plugin-snapshot', version: 1,
      createdAt: Date.now(), settings: [], secretsOmitted: [],
    } satisfies Snapshot)
    if (Buffer.byteLength(document) > this.config.maxBackupBytes) fail('too-large')
    return document
  }

  private async create(kind: BackupRecord['kind']): Promise<BackupRecord> {
    if (this.hasPendingRestore()) fail('pending-restore')
    const directory = await this.directory(this.state.preferences.directory)
    const document = await this.capture()
    const data = this.pluginData === undefined ? this.parseDocument(document) : this.parse(document)
    const name = `atlas-next-${kind}-${data.createdAt}-${randomUUID()}.json`
    await writeFileAtomic(join(directory, name), document, { mode: 0o600, dirMode: 0o700 })
    const stat = statSync(join(directory, name))
    this.validity.set(join(directory, name), { mtimeMs: stat.mtimeMs, bytes: stat.size, valid: true })
    this.state = { ...this.state, lastBackupAt: data.createdAt }
    await this.persist()
    return { id: brandString<BackupId>(name), name, createdAt: data.createdAt, bytes: Buffer.byteLength(document), kind, valid: true }
  }

  private records(): BackupRecord[] {
    const directory = this.state.preferences.directory
    if (!existsSync(directory)) return []
    return readdirSync(directory).flatMap((name) => {
      const match = backupName.exec(name)
      if (match === null) return []
      const path = join(directory, name)
      const stat = lstatSync(path)
      if (!stat.isFile()) return []
      const key = realpathSync(path)
      const cached = this.validity.get(key)
      let valid = cached?.mtimeMs === stat.mtimeMs && cached.bytes === stat.size ? cached.valid : undefined
      if (valid === undefined) {
        valid = false
        try {
          const document = this.read(brandString<BackupId>(name))
          if (this.pluginData === undefined) this.parseDocument(document)
          else this.parse(document)
          valid = true
        } catch (_error) { /* 损坏文件保持可见，不进入自动清理。 */ }
        this.validity.set(key, { mtimeMs: stat.mtimeMs, bytes: stat.size, valid })
      }
      return [{ id: brandString<BackupId>(name), name, createdAt: Number(match[2]),
        bytes: stat.size, kind: match[1] as BackupRecord['kind'], valid }]
    }).sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name))
  }

  /**
   * 读取缓存的备份策略、运行状态及待恢复标记，不列出备份记录。
   * @returns 不含备份文件及正文的轻量状态。
   */
  activitySummary(): { automatic: boolean; state: RecoveryStatus['automaticState']; busy: boolean; lastBackupAt: number | null; nextBackupAt: number | null; pendingRestore: boolean } {
    return { automatic: this.state.preferences.automatic, state: this.state.automaticState, busy: this.operation !== undefined,
      lastBackupAt: this.state.lastBackupAt, nextBackupAt: this.state.nextBackupAt, pendingRestore: this.hasPendingRestore() }
  }

  /** 读取恢复点目录。
   * @returns 当前备份记录与策略；目录读取失败明确拒绝。
   */
  @Remote('status')
  status(): RecoveryStatus {
    this.assertOwner()
    return { ...this.state, maxBackupBytes: this.config.maxBackupBytes, revision: checksum(JSON.stringify(this.state.preferences)),
      records: this.records(), pendingRestore: this.hasPendingRestore(),
      ...(this.portableSource === undefined ? {} : { portableExportAvailable: true }),
      ...(this.pluginData === undefined ? {} : { pendingImport: existsSync(this.importPath) }) }
  }

  /**
   * 校验目录和修订后保存自动策略，不移动或删除旧目录中的备份。
   * @param request 完整策略及页面读取的修订。
   * @returns 持久化后的最新状态。
   */
  @Remote('configure')
  configure(request: { readonly preferences: BackupPreferences; readonly revision: string }): Promise<RecoveryStatus> {
    this.assertOwner()
    return this.exclusive(async () => {
      if (checksum(JSON.stringify(this.state.preferences)) !== request.revision) fail('conflict')
      const next = preferences.parse(request.preferences)
      const directory = await this.directory(next.directory)
      const state = { ...this.state, preferences: { ...next, directory }, nextBackupAt: next.automatic ? Date.now() + next.intervalHours * 3600000 : null, automaticState: next.automatic ? 'scheduled' as const : 'off' as const }
      await writeFileAtomic(this.statePath, JSON.stringify(state), { mode: 0o600, dirMode: 0o700 })
      this.state = state
      this.validity.clear()
      return this.status()
    })
  }

  /**
   * 创建并保留手动恢复点。
   * @returns 已提交的本地备份记录；失败不会返回成功记录。
   */
  @Remote('createBackup')
  createBackup(): Promise<BackupRecord> {
    this.assertOwner()
    return this.exclusive(() => this.create('manual'))
  }

  /**
   * 下载已有备份；不创建第二份文件。
   * @param id 当前目录的记录标识。
   * @returns 完整备份文档。
   */
  @Remote('download')
  download(id: BackupId): string { this.assertOwner(); return this.read(id) }

  /**
   * 导出可导入原版 DSH 的 Atlas 领域归档。
   * @returns 校验后的归档文档，供用户下载。
   */
  @Remote('exportPluginData')
  exportPluginData(): Promise<string> {
    this.assertOwner()
    return this.exclusive(async () => {
      if (this.hasPendingRestore()) fail('pending-restore')
      if (this.ctx.agents.list().some(agent => agent.status === 'running')) fail('busy')
      const source = this.portableSource
      if (source === undefined) fail('restore-unavailable')
      const document = await this.pluginArchive(() => capturePluginData(source, this.config.maxBackupBytes))
      try { parseSnapshot(document, this.config.maxBackupBytes, 'atlas-next-plugin-snapshot') }
      catch (cause) { fail('storage', cause) }
      return document
    })
  }

  /**
   * 检查选中的应用快照或独立归档，不修改目标数据。
   * @param request 目录记录或上传文件；两者均省略时检查未完成的独立导入。
   * @returns 用于独立确认的完整文件摘要。
   */
  @Remote('preview')
  preview(request: { readonly id?: BackupId; readonly document?: string }): BackupPreview {
    this.assertOwner()
    const document = this.source(request)
    return summarize(document, this.parse(document))
  }

  /**
   * 保留安全备份，暂存整应用恢复或完成独立领域导入。
   * @param request 精确预览的文件或记录及摘要；续办可只提供摘要。
   * @returns 重启要求和安全备份名称；冲突不覆盖现有领域，部分导入保留同一归档供续办。
   */
  @Remote('restore')
  restore(request: { readonly id?: BackupId; readonly document?: string; readonly expectedDigest: string }): Promise<RestoreResult> {
    this.assertOwner()
    return this.exclusive(async () => {
      if (this.pluginData !== undefined) return this.importPluginData(request)
      const document = this.source(request)
      if (checksum(document) !== request.expectedDigest) fail('invalid-backup')
      const data = this.parse(document)
      const safety = await this.create('safety')
      const configs = this.ctx.configEditor.configuration()
      const patch = data.settings.map((row) => {
        const entry = configs.find(item => item.entry.options.id === row.ns)?.entry
        if (entry === undefined) fail('invalid-backup')
        return { id: row.ns, config: { ...entry.options.config as object, ...row.section } }
      })
      await stageRestore(this.home, this.ctx.settings.documentPath, data, patch)
      return { restartRequired: true, safetyBackup: safety.name }
    })
  }

  private async importPluginData(request: {
    readonly id?: BackupId
    readonly document?: string
    readonly expectedDigest: string
  }): Promise<RestoreResult> {
    const driver = this.pluginData
    if (driver === undefined) fail('restore-unavailable')
    await mkdir(dirname(this.importPath), { recursive: true, mode: 0o700 })
    return withFileLock(this.importPath, async () => {
      if (this.ctx.agents.list().some(agent => agent.status === 'running')) fail('busy')
      let release = (): void => {}
      this.stepBarrier = new Promise<void>((resolve) => { release = resolve })
      try {
        const document = this.source(request)
        if (checksum(document) !== request.expectedDigest) fail('invalid-backup')
        const pending = this.pendingImport()
        if (pending !== undefined && pending.document !== document) fail('import-incomplete')
        const data = this.parse(document)
        try { await driver.checkTargets(data) } catch (cause) { fail('import-conflict', cause) }
        try { await driver.validateAssets(data) } catch (cause) { fail('invalid-backup', cause) }
        const safetyBackup = pending?.safetyBackup ?? (await this.create('safety')).name
        if (pending === undefined) {
          await writeFileAtomic(this.importPath, JSON.stringify({ version: 1, safetyBackup,
            digest: request.expectedDigest, document } satisfies PendingImport), { mode: 0o600 })
        }
        try {
          await driver.importArchive(data)
          await unlink(this.importPath)
        } catch (cause) { fail('import-incomplete', cause) }
        return { restartRequired: false, safetyBackup }
      } finally { release() }
    })
  }

  /**
   * 取消尚未执行的恢复，保留已生成的安全备份。
   * @returns 取消后的状态；已经开始切换的数据不能通过此方法取消。
   */
  @Remote('cancelRestore')
  cancelRestore(): RecoveryStatus {
    this.assertOwner()
    if (this.pluginData !== undefined) fail('restore-unavailable')
    if (this.operation !== undefined) fail('busy')
    cancelPendingRestore(this.home)
    this.ctx.emit('atlas-recovery/status-changed')
    return this.status()
  }

  private async automaticTick(): Promise<void> {
    if (this.closed || this.operation !== undefined || !this.state.preferences.automatic || this.hasPendingRestore()
      || (this.pluginData !== undefined && existsSync(this.importPath))
      || (this.state.nextBackupAt !== null && Date.now() < this.state.nextBackupAt)) return
    await this.exclusive(async () => {
      if (this.ctx.agents.list().some(agent => agent.status === 'running')) {
        if (this.state.automaticState !== 'waiting') { this.state = { ...this.state, automaticState: 'waiting' }; await this.persist() }
        return
      }
      try {
        await this.create('automatic')
        const automatic = this.records().filter(row => row.kind === 'automatic' && row.valid)
        for (const row of automatic.slice(this.state.preferences.keepCount)) {
          const path = join(this.state.preferences.directory, row.name)
          const key = realpathSync(path)
          unlinkSync(path); this.validity.delete(key)
        }
        this.state = { ...this.state, automaticState: 'scheduled', nextBackupAt: Date.now() + this.state.preferences.intervalHours * 3600000 }
      } catch (cause) {
        this.state = { ...this.state, automaticState: 'failed', nextBackupAt: Date.now() + this.state.preferences.intervalHours * 3600000 }
        this.ctx.logger.error('Automatic backup failed; previous backups retained', cause)
      }
      await this.persist()
    })
  }
}

export default AtlasRecovery
