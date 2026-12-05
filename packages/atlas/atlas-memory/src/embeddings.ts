/** 有预算的前台语义排序与显式批次准备；持久缓存由本地派生索引拥有。 @module */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { isActiveMemory } from './entry-state.ts'
import { sameMemoryScope } from './governance.ts'
import type { AtlasMemoryId, MemoryEmbeddingFailure, MemoryEmbeddingSettings, MemoryEmbeddingStatus, MemoryEntry, MemorySnapshot, MemoryScope } from './types.ts'
import type { MemorySemanticCoverage, MemorySemanticResult, MemoryVectorCache } from './retrieval-types.ts'

/** 未配置时保持词法召回，不选择外部供应商。 */
export const emptyEmbeddingSettings: MemoryEmbeddingSettings = {
  enabled: false, endpoint: '', model: '', credentialRef: '', minSimilarity: 0.35,
}

/** 校验配置文件及远程写入，禁止在地址中携带秘密或向非本机 HTTP 发送文本。
 * @param input 待保存配置。
 * @returns 已验证的非秘密字段。
 */
export function parseEmbeddingSettings(input: unknown): MemoryEmbeddingSettings {
  return z.object({
    enabled: z.boolean(), endpoint: z.string().trim().max(2048).refine((text) => {
      if (text === '') return true
      try {
        const url = new URL(text)
        return !url.username && !url.password && !url.search && !url.hash &&
          (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
      } catch (_error) { return false }
    }),
    model: z.string().trim().max(240),
    credentialRef: z.string().trim().regex(/^(?:[A-Za-z_][A-Za-z0-9_]*)?$/),
    minSimilarity: z.number().min(0).max(1),
  }).strict().refine(value => !value.enabled || (value.endpoint !== '' && value.model !== '')).parse(input)
}

/** 单次向量调用的部署上限，不限制知识库参与检索的总条目数。 */
export interface EmbeddingLimits {
  timeoutMs: number
  maxResponseBytes: number
  /** 每次 HTTP 请求的最大输入条目数，包含查询。 */
  maxEntries: number
  maxInputChars: number
  /** 前台查询最多准备的新记录数，不限制已有缓存参与排序。 */
  foregroundMaxEntries: number
  /** 前台查询包含排队、凭据和 HTTP 的完整期限。 */
  requestDeadlineMs: number
  /** 同一运行器同时发送的 HTTP 请求上限。 */
  maxConcurrentRequests: number
}
/** 原生服务由所属注入作用域提供，运行器不访问 Cordis 全局状态。 */
export interface EmbeddingOperations {
  settings(): MemoryEmbeddingSettings
  metadata(): { revision: number; writable: boolean }
  configure(value: MemoryEmbeddingSettings, revision: number): Promise<void>
  credential(ref: string): Promise<string | undefined>
  current(id: AtlasMemoryId, version: string): boolean
  /** 读取当前仍可用的权威记录，遗忘、停用或撤回时为空。
   * @param id 精确记录身份。
   * @returns 当前可用版本，不能退回历史正文。
   */
  currentEntry(id: AtlasMemoryId): Readonly<MemoryEntry> | undefined
  report(failure: MemoryEmbeddingFailure, httpStatus: number | null): void
  /** 连接请求开始或结束后通知只读观察者。 */
  changed?(): void
}
const connectionSample = 'Atlas embedding connection test'

class EmbeddingFailure extends Error {
  constructor(readonly code: MemoryEmbeddingFailure, readonly httpStatus: number | null = null) { super(code) }
}
interface CachedVector { version: string; representation: string; vector: number[] }

async function readVectors(response: Response, limit: number, count: number): Promise<number[][]> {
  const reader = response.body?.getReader()
  if (reader === undefined) throw new EmbeddingFailure('invalid-response')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > limit) { await reader.cancel(); throw new EmbeddingFailure('invalid-response') }
      chunks.push(chunk.value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try {
    const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    const parsed = z.object({ data: z.array(z.object({
      index: z.number().int().nonnegative(), embedding: z.array(z.number()).min(1).max(65536),
    })).length(count) }).parse(body)
    const rows = parsed.data.toSorted((a, b) => a.index - b.index)
    const dimensions = rows[0]?.embedding.length
    if (rows.some((row, index) => row.index !== index || row.embedding.length !== dimensions ||
      !Number.isFinite(Math.hypot(...row.embedding)) || Math.hypot(...row.embedding) === 0)) throw new Error('Invalid vectors')
    return rows.map((row) => {
      const norm = Math.hypot(...row.embedding)
      return row.embedding.map(value => value / norm)
    })
  } catch (_error) { throw new EmbeddingFailure('invalid-response') }
}

/** 凭据解析不支持取消；中止只释放等待，不消费迟到秘密。 */
function untilAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => { signal.removeEventListener('abort', abort); reject(new EmbeddingFailure('cancelled')) }
    void operation.then(resolve, reject).finally(() => { signal.removeEventListener('abort', abort) })
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}

/** 向量只用于排序；调用失败交还词法召回，错误保留供设置页读取。 */
export class MemoryEmbeddings {
  private stamp = ''
  private readonly cache = new Map<AtlasMemoryId, CachedVector>()
  private readonly missing = new Map<AtlasMemoryId, string>()
  private readonly preparing = new Map<string, Promise<unknown>>()
  private readonly representations = new WeakMap<Readonly<MemoryEntry>, {
    scope: string
    title: string
    text: string
    limit: number
    value: string
  }>()
  private inspected: { snapshot: MemorySnapshot; scope: MemoryScope; expires: number; covered: number; total: number } | undefined
  private lastQuery: { text: string; vector: number[] } | undefined
  private readonly active = new Map<AbortController, Promise<unknown>>()
  private readonly rankings = new Set<Promise<MemorySemanticResult>>()
  private readonly preparations = new Set<Promise<MemorySemanticCoverage>>()
  private readonly waiting = new Set<() => void>()
  private requests = 0
  private closed = false
  private error: EmbeddingFailure | undefined
  private dimensions: number | null = null
  private checkedAt: number | null = null
  private reportedFailure: string | undefined
  /** 保存运行能力；未提供持久缓存时只使用实例内存。
   * @param operations 原生设置、凭据、当前版本和故障报告能力。
   * @param limits 单次请求的明确上限。
   * @param persistent 可重建缓存；省略时不触及文件。
   */
  constructor(private readonly operations: EmbeddingOperations, private readonly limits: EmbeddingLimits,
    private readonly persistent?: MemoryVectorCache) {}

  private modelKey(value: MemoryEmbeddingSettings): string {
    return createHash('sha256').update(JSON.stringify({ endpoint: value.endpoint, model: value.model,
      credentialRef: value.credentialRef, representation: 'atlas-memory-title-text-v2', maxInputChars: this.limits.maxInputChars })).digest('hex')
  }
  private accepts(stamp: string, signal: AbortSignal): boolean {
    return !this.closed && !signal.aborted && this.stamp === stamp && JSON.stringify(this.operations.settings()) === stamp
  }

  private settings(): MemoryEmbeddingSettings {
    const value = parseEmbeddingSettings(this.operations.settings())
    const stamp = JSON.stringify(value)
    if (stamp !== this.stamp) {
      this.cancel(); this.cache.clear(); this.missing.clear(); this.lastQuery = undefined; this.error = undefined
      this.inspected = undefined; this.dimensions = null; this.checkedAt = null; this.stamp = stamp
      this.reportedFailure = undefined
    }
    return value
  }
  /** 读取配置和最近状态，绝不查询远端。
   * @returns 脱敏的配置与派生缓存数量。
   */
  status(): MemoryEmbeddingStatus {
    const value = this.settings()
    if (!this.closed) this.prune()
    return { ...this.connectionStatus(), cachedEntries: this.closed ? 0 : this.persistent?.count(this.modelKey(value)) ?? this.cache.size }
  }
  /** 只读取连接事实，不遍历向量缓存。
   * @returns 配置、修订与最近请求状态。
   */
  connectionStatus(): Omit<MemoryEmbeddingStatus, 'cachedEntries'> {
    const value = this.settings()
    return { ...this.operations.metadata(), value, state: this.active.size > 0 ? 'loading' :
      this.error !== undefined ? 'failed' : this.checkedAt !== null ? 'ready' : !value.enabled ? 'disabled' : 'idle',
    error: this.error?.code ?? null, httpStatus: this.error?.httpStatus ?? null, dimensions: this.dimensions,
    checkedAt: this.checkedAt }
  }
  /** 保存配置并废弃旧模型缓存，不发送文本。
   * @param value 完整配置。
   * @param revision 观察到的原生设置修订。
   * @returns 保存后的权威状态；冲突或无效配置拒绝。
   */
  async configure(value: MemoryEmbeddingSettings, revision: number): Promise<MemoryEmbeddingStatus> {
    await this.operations.configure(parseEmbeddingSettings(value), z.number().int().nonnegative().parse(revision))
    this.cancel(); this.cache.clear(); this.missing.clear(); this.persistent?.clear(); this.lastQuery = undefined; this.dimensions = null
    this.inspected = undefined; this.error = undefined; this.checkedAt = null
    this.operations.changed?.()
    return this.status()
  }
  /** 在已启用的连接首次载入或保存后，用固定样本检查可达性。 */
  checkEnabled(): void {
    const value = this.settings()
    if (value.enabled && !this.closed) void this.request([connectionSample], value)
  }
  /** 仅发送固定测试文本，允许在启用自动召回前验证连接。
   * @returns 测试后状态；网络或协议失败返回类别而非外部正文，取消只标记本次返回而不覆盖最近连接事实。
   */
  async test(): Promise<MemoryEmbeddingStatus> {
    const value = this.settings()
    if (value.endpoint === '' || value.model === '') return { ...this.status(), state: 'unconfigured' }
    const result = await this.request([connectionSample], value)
    if (result instanceof EmbeddingFailure && result.code === 'cancelled') {
      return { ...this.status(), state: 'failed', error: 'cancelled', httpStatus: null }
    }
    return this.status()
  }
  /** 取消当前测试与召回请求，保留已完成的有效缓存。
   * @returns 是否存在可取消请求。
   */
  cancel(): boolean {
    for (const controller of this.active.keys()) controller.abort()
    return this.active.size > 0
  }
  /** 删除失效版本；每次记录变更后调用，不让撤回内容留在索引中。 */
  prune(): void {
    if (this.closed) return
    for (const [id, cached] of this.cache) {
      const entry = this.operations.currentEntry(id)
      if (entry === undefined || !this.operations.current(id, entry.version) || this.representation(entry) !== cached.representation) {
        this.cache.delete(id); this.missing.delete(id)
      }
    }
    for (const [id, representation] of this.missing) {
      const entry = this.operations.currentEntry(id)
      if (entry === undefined || !this.operations.current(id, entry.version) || this.representation(entry) !== representation) {
        this.missing.delete(id)
      }
    }
    this.persistent?.prune((id, version, representation) => {
      const entry = this.operations.currentEntry(id)
      return entry !== undefined && this.operations.current(id, entry.version) &&
        (representation === undefined ? entry.version === version : this.representation(entry) === representation)
    })
  }
  /** 获取实际编码表示的指纹，范围及截断后的正文相同才允许复用。
   * @param entry Host 提供的记录。
   * @returns 不包含原文的表示指纹。
   */
  representation(entry: Readonly<MemoryEntry>): string {
    const scope = JSON.stringify(entry.scope)
    const cached = this.representations.get(entry)
    if (cached !== undefined && cached.scope === scope && cached.title === entry.title && cached.text === entry.text &&
      cached.limit === this.limits.maxInputChars) return cached.value
    const value = createHash('sha256').update(JSON.stringify([entry.scope,
      `${entry.title}\n${entry.text}`.slice(0, this.limits.maxInputChars)])).digest('hex')
    this.representations.set(entry, { scope, title: entry.title, text: entry.text, limit: this.limits.maxInputChars, value })
    return value
  }
  /** 返回显式任务每批允许准备的记录数。
   * @returns 部署指定的 HTTP 输入上限。
   */
  get batchSize(): number { return this.limits.maxEntries }
  private cached(entry: Readonly<MemoryEntry>, key: string): CachedVector | undefined {
    const representation = this.representation(entry)
    const cached = this.cache.get(entry.id)
    if (cached?.representation === representation) {
      if (cached.version !== entry.version) this.persistent?.write(key, entry.id, entry.version, cached.vector, representation)
      cached.version = entry.version; return cached
    }
    if (this.missing.get(entry.id) === representation) return undefined
    const stored = this.persistent?.readRepresentation?.(key, entry.id, representation) ??
      this.persistent?.read(key, entry.id, entry.version)
    if (stored !== undefined && (this.dimensions === null || this.dimensions === stored.dimensions)) {
      this.dimensions = stored.dimensions
      const value = { version: entry.version, representation, vector: stored.vector }
      this.cache.set(entry.id, value)
      this.persistent?.write(key, entry.id, entry.version, stored.vector, representation)
      return value
    }
    this.missing.set(entry.id, representation)
    return undefined
  }
  /** 核对当前范围内有效版本的向量元数据，不发送正文或加载向量数组。
   * @param snapshot 权威记忆快照。
   * @param scope 已获准查看的准确范围。
   * @returns 已缓存条数与可准备条数。
   */
  inspectCoverage(snapshot: MemorySnapshot, scope: MemoryScope): { covered: number; total: number } {
    const value = this.settings(), now = Date.now(), previous = this.inspected
    if (previous?.snapshot === snapshot && sameMemoryScope(previous.scope, scope) && now < previous.expires)
      return { covered: previous.covered, total: previous.total }
    const key = this.modelKey(value), inventory = this.persistent?.inventory?.(key)
    let covered = 0, total = 0, expires = Infinity
    for (const entry of snapshot.entries) {
      if (!sameMemoryScope(entry.scope, scope)) continue
      for (const boundary of [entry.validFrom, entry.validUntil]) {
        if (boundary != null && boundary > now) expires = Math.min(expires, boundary)
      }
      if (!isActiveMemory(entry, now)) continue
      total++
      const stored = inventory?.get(entry.id), cached = this.cache.get(entry.id)
      const inMemory = cached !== undefined && (this.dimensions === null || cached.vector.length === this.dimensions) &&
        cached.representation === this.representation(entry)
      const onDisk = stored !== undefined && (this.dimensions === null || stored.dimensions === this.dimensions) &&
        (stored.representation === null ? stored.version === entry.version : stored.representation === this.representation(entry))
      if (inMemory || onDisk || this.persistent !== undefined && inventory === undefined && this.cached(entry, key) !== undefined) covered++
    }
    this.inspected = { snapshot, scope, expires, covered, total }
    return { covered, total }
  }
  /** 读取当前表示对给定集合的覆盖，零相似命中不会被误认为没有索引。
   * @param entries 当前请求允许的记录。
   * @returns 实际缓存覆盖及配置／失败状态，不发远端请求。
   */
  coverage(entries: readonly MemoryEntry[]): MemorySemanticCoverage {
    const value = this.settings()
    if (this.closed) return { covered: 0, total: entries.length, state: value.enabled ? 'partial' : 'disabled' }
    this.prune()
    const key = this.modelKey(value)
    const covered = entries.filter(entry => this.operations.current(entry.id, entry.version) &&
      this.cached(entry, key) !== undefined).length
    return { covered, total: entries.length, state: !value.enabled ? 'disabled' : this.error !== undefined ? 'failed' :
      covered === entries.length ? 'complete' : 'partial' }
  }
  /** 对全部有效缓存排序；前台预算为零且本次候选没有有效缓存时不发送查询。
   * @param entries 已确认且当前会话可访问的记录。
   * @param query 当前用户文本或明确工具检索词。
   * @param signal 取消所属 Agent 工作。
   * @returns 相似度与实际覆盖量；部分准备失败时仍可读取已完成的有效缓存。
   */
  rank(entries: readonly MemoryEntry[], query: string, signal: AbortSignal): Promise<MemorySemanticResult> {
    const task = this.rankEntries(entries, query, signal).finally(() => { this.rankings.delete(task) })
    this.rankings.add(task)
    return task
  }
  private async rankEntries(entries: readonly MemoryEntry[], query: string, signal: AbortSignal): Promise<MemorySemanticResult> {
    const value = this.settings()
    const stamp = this.stamp
    const empty = (): MemorySemanticResult => ({ hits: [], ...this.coverage(entries) })
    if (this.closed || !value.enabled || query.trim() === '' || entries.length === 0 || signal.aborted) return empty()
    this.prune()
    const candidates = entries.filter(entry => this.operations.current(entry.id, entry.version))
    if (candidates.length === 0) return empty()
    const key = this.modelKey(value)
    if (this.limits.foregroundMaxEntries === 0 && !candidates.some(entry => this.cached(entry, key) !== undefined)) return empty()
    const queryText = query.slice(0, this.limits.maxInputChars)
    let target = this.lastQuery?.text === queryText ? this.lastQuery.vector : undefined
    const batch = candidates.filter(entry => this.cached(entry, key) === undefined &&
      !this.preparing.has(this.flightKey(entry, key))).slice(0,
      Math.min(this.limits.foregroundMaxEntries, Math.max(0, this.limits.maxEntries - Number(target === undefined))))
    if (target === undefined || batch.length > 0) {
      const controller = new AbortController()
      const abort = (): void => { controller.abort(signal.reason) }
      signal.addEventListener('abort', abort, { once: true })
      if (!this.accepts(stamp, signal)) abort()
      const timer = setTimeout(() => { controller.abort(new EmbeddingFailure('timeout')) }, this.limits.requestDeadlineMs)
      try { target = await this.encode(batch, value, controller.signal, target === undefined ? queryText : undefined) ?? target }
      finally { clearTimeout(timer); signal.removeEventListener('abort', abort) }
    }
    if (target === undefined || !this.accepts(stamp, signal)) return empty()
    const vector = target
    const hits = candidates.flatMap((entry) => {
      const cached = this.cache.get(entry.id)
      if (cached === undefined || cached.vector.length !== vector.length || !this.operations.current(entry.id, entry.version)) return []
      let score = 0
      // 响应逐维解码且上方已比较维度，索引位置必定存在。
      for (const [index, component] of cached.vector.entries()) {
        score += component * (vector[index] as number)
      }
      return score >= value.minSimilarity ? [{ id: entry.id, score }] : []
    }).toSorted((a, b) => b.score - a.score)
    return { hits, ...this.coverage(entries) }
  }
  private flightKey(entry: Readonly<MemoryEntry>, key: string): string { return `${key}:${entry.id}:${this.representation(entry)}` }
  private async encode(entries: readonly MemoryEntry[], value: MemoryEmbeddingSettings, signal: AbortSignal,
    query?: string): Promise<number[] | undefined> {
    const stamp = this.stamp; const key = this.modelKey(value)
    const representations = new Map(entries.map(entry => [entry.id, this.representation(entry)]))
    const flights = entries.map(entry => this.flightKey(entry, key))
    const input = [...query === undefined ? [] : [query], ...entries.map(entry =>
      `${entry.title}\n${entry.text}`.slice(0, this.limits.maxInputChars))]
    const task = (async () => {
      const vectors = await this.request(input, value, signal, true)
      if (vectors === undefined || vectors instanceof EmbeddingFailure || !this.accepts(stamp, signal)) return undefined
      const target = query === undefined ? undefined : vectors[0]
      if (target !== undefined && query !== undefined) this.lastQuery = { text: query, vector: target }
      for (const [index, previous] of entries.entries()) {
        const current = this.operations.currentEntry(previous.id)
        if (current === undefined || !this.operations.current(current.id, current.version) ||
          this.representation(current) !== representations.get(previous.id)) continue
        for (const vector of vectors.slice(index + Number(query !== undefined), index + Number(query !== undefined) + 1)) {
          const representation = this.representation(current)
          this.inspected = undefined
          this.cache.set(current.id, { version: current.version, representation, vector }); this.missing.delete(current.id)
          this.persistent?.write(key, current.id, current.version, vector, representation)
        }
      }
      return target
    })()
    for (const flight of flights) this.preparing.set(flight, task)
    try { return await task }
    finally {
      for (const flight of flights) this.preparing.delete(flight)
      if (flights.length > 0) this.operations.changed?.()
    }
  }
  /** 为显式任务准备至多一个文档批次，遇到其他调用的同一文档时等待而不重复发送。
   * @param entries Host 在当前准确范围获准的活动记录。
   * @param signal 所属任务的取消信号。
   * @returns 批次完成后的当前缓存覆盖。
   */
  prepare(entries: readonly MemoryEntry[], signal: AbortSignal): Promise<MemorySemanticCoverage> {
    const task = this.prepareEntries(entries, signal).finally(() => { this.preparations.delete(task) })
    this.preparations.add(task); return task
  }
  private async prepareEntries(entries: readonly MemoryEntry[], signal: AbortSignal): Promise<MemorySemanticCoverage> {
    const value = this.settings(); const stamp = this.stamp; this.prune()
    if (this.closed || !value.enabled || signal.aborted) return this.coverage(entries)
    const key = this.modelKey(value)
    const pending = entries.filter(entry => this.operations.current(entry.id, entry.version) && this.cached(entry, key) === undefined)
    const batch = pending.filter(entry => !this.preparing.has(this.flightKey(entry, key))).slice(0, this.limits.maxEntries)
    if (batch.length > 0) await this.encode(batch, value, signal)
    else if (pending.length > 0) {
      try { await untilAbort(Promise.all(pending.map(entry => Promise.resolve(this.preparing.get(this.flightKey(entry, key))))), signal) }
      catch (error) { if (this.accepts(stamp, signal)) throw error }
      if (this.accepts(stamp, signal)) {
        const retry = pending.filter(entry => this.operations.current(entry.id, entry.version) && this.cached(entry, key) === undefined &&
          !this.preparing.has(this.flightKey(entry, key))).slice(0, this.limits.maxEntries)
        if (retry.length > 0) await this.encode(retry, value, signal)
      }
    }
    return this.coverage(entries)
  }
  private acquire(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(new EmbeddingFailure('cancelled'))
    if (this.requests < this.limits.maxConcurrentRequests) { this.requests++; return Promise.resolve() }
    return new Promise((resolve, reject) => {
      const cleanup = (): void => { this.waiting.delete(enter); signal.removeEventListener('abort', abort) }
      const enter = (): void => { cleanup(); this.requests++; resolve() }
      const abort = (): void => { cleanup(); reject(new EmbeddingFailure('cancelled')) }
      this.waiting.add(enter); signal.addEventListener('abort', abort, { once: true })
    })
  }
  private release(): void { this.requests--; this.waiting.values().next().value?.() }
  private async request(input: string[], value: MemoryEmbeddingSettings, signal?: AbortSignal,
    reportFailure = false): Promise<number[][] | EmbeddingFailure | undefined> {
    if (this.closed) return undefined
    const controller = new AbortController()
    const abort = (): void => { controller.abort() }
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted === true) controller.abort()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, this.limits.timeoutMs)
    const stamp = this.stamp
    const task = Promise.resolve().then(async (): Promise<number[][] | EmbeddingFailure | undefined> => {
      let acquired = false
      try {
        await this.acquire(controller.signal); acquired = true
        const secret = value.credentialRef === '' ? undefined : await untilAbort(this.operations.credential(value.credentialRef), controller.signal)
        if (value.credentialRef !== '' && secret === undefined) throw new EmbeddingFailure('missing-credential')
        controller.signal.throwIfAborted()
        const response = await fetch(value.endpoint, { method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { 'Content-Type': 'application/json', ...secret === undefined ? {} : { Authorization: `Bearer ${secret}` } },
          body: JSON.stringify({ model: value.model, input, encoding_format: 'float' }) })
        if (!response.ok) { await response.body?.cancel(); throw new EmbeddingFailure('http', response.status) }
        const vectors = await readVectors(response, this.limits.maxResponseBytes, input.length)
        if (this.dimensions !== null && vectors[0]?.length !== this.dimensions) throw new EmbeddingFailure('invalid-response')
        if (!this.accepts(stamp, controller.signal)) return undefined
        // 请求至少包含一项，响应数量已经协议解码验证。
        if (this.dimensions === null) this.inspected = undefined
        this.error = undefined; this.dimensions = (vectors[0] as number[]).length
        this.checkedAt = Date.now(); this.reportedFailure = undefined
        return vectors
      } catch (error) {
        const failure = controller.signal.aborted ? new EmbeddingFailure(timedOut ||
          signal?.reason instanceof EmbeddingFailure && signal.reason.code === 'timeout' ? 'timeout' : 'cancelled') :
          error instanceof EmbeddingFailure ? error : new EmbeddingFailure('network')
        if (!this.closed && this.stamp === stamp && failure.code !== 'cancelled') {
          this.checkedAt = Date.now()
          this.error = failure
          const identity = `${failure.code}:${failure.httpStatus}`
          if (reportFailure && this.reportedFailure !== identity) {
            this.operations.report(failure.code, failure.httpStatus); this.reportedFailure = identity
          }
        }
        return failure
      } finally {
        if (acquired) this.release()
        clearTimeout(timer); signal?.removeEventListener('abort', abort); this.active.delete(controller)
        this.operations.changed?.()
      }
    })
    this.active.set(controller, task)
    this.operations.changed?.()
    return task
  }
  /** 停止接收请求并等待取消完成，不留下异步写入。
   * @returns 所有本插件请求已释放后的完成信号。
   */
  async close(): Promise<void> {
    this.closed = true; this.cancel()
    await Promise.allSettled([...this.active.values(), ...this.rankings, ...this.preparations])
    this.cache.clear(); this.missing.clear(); this.lastQuery = undefined
  }
}
