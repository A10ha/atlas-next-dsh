/** 持久素材与历史工作台备份读取；不注册编排或执行能力。 @module */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Context, Service, type Volatile } from '@deepseek-ai/cordis'
import { z } from 'zod'
import s from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AttachmentId, EncodedImageAttachment, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-session-query'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import { SessionId, type SessionEvent, type SessionSeq } from '@deepseek-ai/dsh-session'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { parseGraph } from './graph.ts'
import type {
  AtlasFlow,
  AtlasFlowRun,
  AtlasNote,
  FlowId,
  FlowRunId,
  NoteId,
  NoteWrite,
  WorkbenchCatalog,
} from './types.ts'

/** 由原生设置服务投影的全局便签偏好。 */
export interface Config {
  /** 启用全局便签；关闭不会删除已保存素材。 */
  captureEnabled: Volatile<boolean>
  /** 输入停止至自动保存的等待毫秒数，由部署配置控制。 */
  captureSaveDelayMs: Volatile<number>
}

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    atlasWorkbench: AtlasWorkbench
  }
  interface Events {
    /**
     * 已提交素材变更的失效通知，不携带正文或授权后台发送。
     * @param id 受影响便签；恢复可使用空值表示重新核对。
     * @mode emit
     */
    'atlas-workbench/note-changed'(id: NoteId | null): void
  }
}

const imageSchema: z.ZodType<ImageAttachmentRef> = z.object({
  attachmentId: z.string().min(1).transform(brandString<AttachmentId>),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  bytes: z.number().int().positive(), width: z.number().int().positive(), height: z.number().int().positive(),
  name: z.string().optional(),
  originalDimensions: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).optional(),
}).transform(({ name, originalDimensions, ...image }): ImageAttachmentRef => ({ ...image,
  ...(name === undefined ? {} : { name }), ...(originalDimensions === undefined ? {} : { originalDimensions }) }))
const sourceSchema = z.object({ sessionId: z.string().min(1).transform(SessionId),
  messageId: z.string().min(1).transform(brandString<MessageId>), time: z.number().nonnegative(), text: z.string().max(100000) })
const noteSchema: z.ZodType<AtlasNote> = z.object({
  id: z.string().transform(brandString<NoteId>),
  version: z.number().int().positive(),
  title: z.string().max(500),
  text: z.string().max(100000),
  color: z.enum(['neutral', 'yellow', 'blue', 'green', 'pink']),
  pinned: z.boolean(),
  assets: z.array(z.string().min(1).max(8000)).max(100),
  images: z.array(imageSchema).optional(), source: sourceSchema.optional(),
  updatedAt: z.number(),
}).transform(({ images, source, ...note }): AtlasNote => ({ ...note,
  ...(images === undefined ? {} : { images }), ...(source === undefined ? {} : { source }) }))
const flowSchema: z.ZodType<AtlasFlow> = z.object({
  id: z.string().transform(brandString<FlowId>),
  version: z.number().int().positive(),
  name: z.string().min(1).max(200),
  description: z.string().max(4000),
  document: z.string().max(128000),
  reviewed: z.boolean(),
  updatedAt: z.number(),
})
const runSchema: z.ZodType<AtlasFlowRun> = z.object({
  id: z.string().transform(brandString<FlowRunId>),
  flowId: z.string().transform(brandString<FlowId>),
  flowVersion: z.number().int().positive(),
  sessionId: z.string().transform(SessionId),
  definition: z.string(),
  status: z.enum(['running', 'completed', 'cancelled', 'error', 'interrupted']),
  startedAt: z.number(),
  endedAt: z.number().optional(),
  output: z.string().optional(),
  error: z.string().optional(),
})
const spec = defineDomain({
  name: 'atlas_workbench',
  version: 1,
  tables: {
    notes: domainTable<NoteId, AtlasNote>(noteSchema),
    flows: domainTable<FlowId, AtlasFlow>(flowSchema),
    runs: domainTable<FlowRunId, AtlasFlowRun>(runSchema),
  },
})

const backupSchema = z.object({
  version: z.literal(1), notes: z.array(noteSchema), flows: z.array(flowSchema), runs: z.array(runSchema),
}).strict()

function readBackup(document: string) {
  const data = backupSchema.parse(JSON.parse(document))
  for (const flow of data.flows) parseGraph(flow.document)
  for (const rows of [data.notes, data.flows, data.runs]) {
    if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Duplicate backup record')
  }
  return { ...data, runs: data.runs.map(run => run.status === 'running' ? { ...run, status: 'interrupted' as const } : run) }
}

/** 素材服务保留既有存储与历史备份格式。 */
export class AtlasWorkbench extends TypertRemoteService {
  static inject = ['storageDomain']
  /** 全局便签偏好与部署级自动保存间隔。 */
  static Config = s.object({
    captureEnabled: s.boolean().default(true).volatile(),
    captureSaveDelayMs: s.number().step(1).min(100).max(10000).default(600).volatile(),
  })
  private domain!: Domain<typeof spec>
  private tail: Promise<void> = Promise.resolve()
  private closing = false
  private readonly mediaLifetime = new AbortController()
  private readonly mediaReads = new Set<Promise<unknown>>()
  private readonly pendingImages = new Map<NoteId, Map<AttachmentId, ImageAttachmentRef>>()

  constructor(private readonly ownerContext: Context, _config?: Config) {
    super(ownerContext, 'atlasWorkbench')
  }

  protected async [Service.init](): Promise<void> {
    this.ctx.inject(['settings'], (child) => {
      child.effect(() => child.settings.configure({ auto: false }, this.ownerContext.fiber), 'atlas-workbench: note preferences')
    })
    this.domain = await this.ctx.storageDomain.open(spec)
    // 冷启动只标记中断，绝不重放可能产生副作用的节点。
    for (const [id, run] of this.domain.table('runs').entries()) {
      if (run.status === 'running')
        await this.domain.table('runs').put(id, { ...run, status: 'interrupted', endedAt: Date.now() })
    }
    this.ctx.effect(
      () => async () => {
        this.closing = true
        this.mediaLifetime.abort()
        await Promise.allSettled([...this.mediaReads])
        await this.tail
        this.pendingImages.clear()
        await this.domain.close()
      },
      'atlas-workbench: release storage',
    )

  }

  /**
   * 获取当前工作台快照。
   * @returns 按置顶与修改时间排序的便签、定义和运行历史。
   */
  @Remote('catalog')
  catalog(): WorkbenchCatalog {
    return {
      notes: [...this.domain.table('notes').entries()]
        .map(([, row]) => row)
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt),
      flows: [...this.domain.table('flows').entries()].map(([, row]) => row).sort((a, b) => b.updatedAt - a.updatedAt),
      runs: [...this.domain.table('runs').entries()].map(([, row]) => row).sort((a, b) => b.startedAt - a.startedAt),
    }
  }

  /**
   * 按观察版本原子保存便签，冲突不会覆盖较新修改。
   * 采纳正文引用的本便签图片，新副本也可采纳来源待保存图片。
   * 副本保存不移除来源待保存图片；失败保留待保存图片。
   * @param request - 内容、颜色、置顶及文件引用。
   * @returns 保存后的便签。
   */
  @Remote('saveNote')
  saveNote(request: NoteWrite): Promise<AtlasNote> {
    return this.serialize(async () => {
      const id = request.id ?? brandString<NoteId>(randomUUID())
      const old = this.domain.table('notes').get(id)
      if ((old?.version ?? null) !== request.ifVersion) throw new Error('Note version conflict')
      const original = old ?? (request.copyFrom === undefined ? undefined : this.domain.table('notes').get(request.copyFrom))
      if (request.copyFrom !== undefined && original === undefined) throw new RemoteError('atlas-material/invalid', 'Source material is missing', { reason: 'conflict' })
      const pending = this.pendingImages.get(id)
      const copiedPending = old === undefined && request.copyFrom !== undefined ? this.pendingImages.get(request.copyFrom) : undefined
      const adopted = [...pending?.values() ?? [], ...copiedPending?.values() ?? []]
        .filter(image => request.text.includes(`atlas-image:${image.attachmentId}`))
      const images = new Map(original?.images?.map(image => [image.attachmentId, image]))
      for (const image of adopted) if (!images.has(image.attachmentId)) images.set(image.attachmentId, image)
      const row = noteSchema.parse({ ...request,
        images: images.size === 0 && original?.images === undefined ? undefined : [...images.values()], source: original?.source,
        id, version: (old?.version ?? 0) + 1, updatedAt: Date.now() })
      await this.domain.table('notes').put(id, row)
      for (const image of adopted) pending?.delete(image.attachmentId)
      if (pending?.size === 0) this.pendingImages.delete(id)
      this.notifyNoteChanged(id)
      return row
    })
  }

  /** 将用户图片交给原生附件准入，暂存为该便签可引用的图片；不创建素材或触发学习。
   * @param id 草稿或已保存便签的稳定标识。
   * @param input 用户上传的编码图片，不接受已有附件引用。
   * @param signal 上传生命周期；取消后不授予图片引用，原生写入仍等待完成。
   * @returns 原生图片引用；保存正文引用后才进入便签，失败可使用同一标识重试。
   */
  @Remote('uploadImage')
  uploadImage(id: NoteId, input: EncodedImageAttachment, signal: AbortSignal): Promise<ImageAttachmentRef> {
    z.string().min(1).parse(id)
    const attachments = this.ctx.get('attachments')
    if (attachments === undefined) throw new RemoteError('atlas-material/invalid', 'Material images unavailable', { reason: 'unavailable' })
    const lifetime = AbortSignal.any([signal, this.mediaLifetime.signal])
    const task = (async () => {
      lifetime.throwIfAborted()
      const [image] = await attachments.admitPromptContent([{ type: 'image', mediaType: input.mediaType, data: input.data,
        ...(input.name === undefined ? {} : { name: input.name }) }])
      lifetime.throwIfAborted()
      if (image?.type !== 'image') throw new Error('Image admission did not return an image')
      let pending = this.pendingImages.get(id)
      if (pending === undefined) this.pendingImages.set(id, pending = new Map<AttachmentId, ImageAttachmentRef>())
      pending.set(image.attachment.attachmentId, image.attachment)
      return image.attachment
    })()
    this.mediaReads.add(task)
    void task.finally(() => this.mediaReads.delete(task)).catch((_error: unknown) => { /* 调用方负责显示失败，释放仍会等待原生准入。 */ })
    return task
  }

  /** 收藏已结算回答，保留 Host 核对的原文和原生图片；重复 ID 不重复创建。
   * @param sessionId 回答所属会话。
   * @param messageId 已保存的助手消息。
   * @param id 客户端为本次收藏保留的稳定素材标识。
   * @param signal 调用生命周期。
   * @returns 已持久化的素材；失败不修改既有素材。
   */
  @Remote({ resources: { session: sessionId => sessionId } })
  captureAnswer(sessionId: SessionId, messageId: MessageId, id: NoteId, signal: AbortSignal): Promise<AtlasNote> {
    z.string().min(1).parse(id)
    const attachments = this.ctx.get('attachments')
    if (attachments === undefined) throw new RemoteError('atlas-material/invalid', 'Material capture unavailable', { reason: 'unavailable' })
    return this.withSourceAnswer(sessionId, messageId, signal, async (event, lifetime) => {
      const images: ImageAttachmentRef[] = []
      const parts: string[] = []
      for (const block of event.data.message.content) {
        if (block.type === 'text') parts.push(block.text)
        else if (block.type === 'image') {
          await attachments.readImage(block.attachment, lifetime)
          images.push(block.attachment)
          parts.push(`![${block.attachment.name?.replace(/[\[\]\\]/g, '') ?? ''}](atlas-image:${block.attachment.attachmentId})`)
        }
      }
      const text = parts.join('\n\n').trim()
      if (text === '') throw new RemoteError('atlas-material/invalid', 'Answer is empty', { reason: 'empty-answer' })
      return await this.serialize(async () => {
        lifetime.throwIfAborted()
        const old = this.domain.table('notes').get(id)
        if (old !== undefined) {
          if (old.source?.sessionId === sessionId && old.source.messageId === messageId) return old
          throw new RemoteError('atlas-material/invalid', 'Material ID already exists', { reason: 'conflict' })
        }
        const row = noteSchema.parse({ id, version: 1,
          title: parts.find(part => !part.startsWith('![') && part.trim() !== '')?.split('\n')[0]?.replace(/^#+\s*/, '').slice(0, 120) ?? '',
          text, images, source: { sessionId, messageId, time: event.time, text },
          assets: [], color: 'neutral', pinned: false, updatedAt: Date.now() })
        await this.domain.table('notes').put(id, row)
        this.notifyNoteChanged(id)
        return row
      })
    })
  }

  /** 定位旧素材保存的回答，沿用原会话读取权限。
   * @param sessionId 来源会话。
   * @param messageId 来源快照保存的助手消息身份。
   * @param signal 当前导航的取消信号。
   * @returns 持久回答事件序号。
   */
  @Remote({ resources: { session: sessionId => sessionId } })
  sourceAnswerSeq(sessionId: SessionId, messageId: MessageId, signal: AbortSignal): Promise<SessionSeq> {
    return this.withSourceAnswer(sessionId, messageId, signal, event => event.seq)
  }

  private withSourceAnswer<T>(sessionId: SessionId, messageId: MessageId, signal: AbortSignal,
    read: (event: Extract<SessionEvent, { type: 'assistant/message' }>, lifetime: AbortSignal) => T | Promise<T>): Promise<T> {
    z.string().min(1).parse(messageId)
    const query = this.ctx.get('sessionQuery')
    if (query === undefined) throw new RemoteError('atlas-material/invalid', 'Material source unavailable', { reason: 'unavailable' })
    const lifetime = AbortSignal.any([signal, this.mediaLifetime.signal])
    const task = (async () => {
      using observation = await query.observeSession(sessionId, { projectionMode: 'none', signal: lifetime })
      lifetime.throwIfAborted()
      const event = observation.events.find(row => row.type === 'assistant/message' && row.data.message.id === messageId)
      if (event?.type !== 'assistant/message') throw new RemoteError('atlas-material/invalid', 'Answer not found', { reason: 'missing-answer' })
      return await read(event, lifetime)
    })()
    this.mediaReads.add(task)
    void task.finally(() => this.mediaReads.delete(task)).catch((_error: unknown) => { /* 调用方负责显示失败，释放仍会等待读取。 */ })
    return task
  }

  /** 只读取当前素材持有或本次运行中为该便签上传的原生图片，不依赖原会话仍存在。
   * @param id 素材标识。
   * @param attachmentId 该素材已持有或待保存的图片标识。
   * @param signal 预览生命周期。
   * @returns 图片数据 URL；缺失或不属于素材的图片拒绝读取。
   */
  @Remote('imagePreview')
  imagePreview(id: NoteId, attachmentId: AttachmentId, signal: AbortSignal): Promise<string> {
    const image = this.domain.table('notes').get(id)?.images?.find(ref => ref.attachmentId === attachmentId)
      ?? this.pendingImages.get(id)?.get(attachmentId)
    if (image === undefined) throw new RemoteError('atlas-material/invalid', 'Image does not belong to material', { reason: 'missing-image' })
    const attachments = this.ctx.get('attachments')
    if (attachments === undefined) throw new RemoteError('atlas-material/invalid', 'Material images unavailable', { reason: 'unavailable' })
    const task = attachments.readImage(image, AbortSignal.any([signal, this.mediaLifetime.signal]))
      .then(value => `data:${value.ref.mediaType};base64,${Buffer.from(value.data).toString('base64')}`)
    this.mediaReads.add(task)
    void task.finally(() => this.mediaReads.delete(task)).catch((_error: unknown) => { /* 调用方负责显示失败，释放仍会等待读取。 */ })
    return task
  }

  /**
   * 删除确切版本的便签。
   * @param request - 便签与观察版本。
   * @returns 是否删除了存在的记录。
   */
  @Remote('deleteNote')
  deleteNote(request: { readonly id: NoteId; readonly ifVersion: number }): Promise<boolean> {
    return this.serialize(async () => {
      const old = this.domain.table('notes').get(request.id)
      if (old === undefined) return false
      if (old.version !== request.ifVersion) throw new Error('Note version conflict')
      const deleted = await this.domain.table('notes').delete(request.id)
      this.notifyNoteChanged(request.id)
      return deleted
    })
  }

  /**
   * 导出有稳定顺序的工作台业务备份，不包含原生会话或凭据。
   * @returns 版本化 JSON 文档。
   */
  exportBackup(): string {
    const catalog = this.catalog()
    const byId = <T extends { readonly id: string }>(rows: readonly T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id))
    return JSON.stringify({ version: 1, notes: byId(catalog.notes), flows: byId(catalog.flows), runs: byId(catalog.runs) })
  }

  /**
   * 验证备份数据，不修改领域。
   * @param document - 受版本和持久 schema 约束的 JSON。
   * @param forRestore - 同时预检当前领域是否与恢复内容兼容。
   */
  validateBackup(document: string, forRestore: boolean = false): void {
    const data = readBackup(document)
    if (forRestore) this.assertRestore(data)
  }

  /**
   * 恢复空领域或相同备份的已写入子集；所有冲突都在写入前拒绝。
   * @param document - 已验证的工作台备份。
   * @returns 全部缺失记录持久化后结束；重复调用幂等，运行中记录转为中断。
   */
  restoreBackup(document: string): Promise<void> {
    const data = readBackup(document)
    return this.serialize(async () => {
      this.assertRestore(data)
      for (const row of data.notes) if (!this.domain.table('notes').get(row.id)) await this.domain.table('notes').put(row.id, row)
      for (const row of data.flows) if (!this.domain.table('flows').get(row.id)) await this.domain.table('flows').put(row.id, row)
      for (const row of data.runs) if (!this.domain.table('runs').get(row.id)) await this.domain.table('runs').put(row.id, row)
      this.notifyNoteChanged(null)
    })
  }

  private assertRestore(data: ReturnType<typeof readBackup>): void {
    const current = readBackup(this.exportBackup())
    for (const name of ['notes', 'flows', 'runs'] as const) {
      for (const row of current[name]) {
        const imported = data[name].find(item => item.id === row.id)
        if (!isDeepStrictEqual(imported, row)) throw new Error('Workbench backup conflicts with existing data')
      }
    }
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error('Atlas workbench is closing'))
    const next = this.tail.then(action)
    this.tail = next.then(
      () => {},
      () => {},
    )
    return next
  }

  /** 提交后的观察者失败不改变已经落盘的素材结果。 */
  private notifyNoteChanged(id: NoteId | null): void {
    for (const listener of this.ctx.events.dispatch('emit', ['atlas-workbench/note-changed']) as Array<(id: NoteId | null) => unknown>) {
      try {
        const result = listener(id)
        if (result !== null && typeof result === 'object' && 'then' in result) {
          void Promise.resolve(result).catch((error: unknown) => { this.ctx.logger.warn('Atlas material observer failed', error) })
        }
      } catch (error) { this.ctx.logger.warn('Atlas material observer failed', error) }
    }
  }
}

export default AtlasWorkbench
