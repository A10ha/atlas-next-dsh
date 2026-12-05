/** models.dev 基础文本定价与公开美元汇率；只发送公共目录请求。 @module */
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { CatalogPrice, CostLedger, PricingBinding, PricingExchange, PricingFailure, PricingState, PricingView, PriceWrite, ReferencePrice, SyncedPrice } from './types.ts'

/** 同步时的部署限制。 */
export interface PricingConfig {
  /** 公开 models.dev JSON 地址；不携带鉴权。 */
  pricingCatalogUrl: string
  /** 返回明确 USD/CNY 报价及日期的 Frankfurter 地址。 */
  pricingExchangeUrl: string
  /** 单个 HTTP 请求及正文读取的期限，毫秒。 */
  pricingTimeoutMs: number
  /** 单个公开 JSON 响应的最大字节数。 */
  pricingMaxResponseBytes: number
  /** 用户启用自动同步后的检查间隔，毫秒。 */
  pricingSyncIntervalMs: number
}
/** 同一费用文档中的原子读写，由持久服务提供。 */
export interface PricingOperations {
  /** @returns 当前原子费用文档。 */
  read(): CostLedger
  /** @param change 原子变更。 @returns 已提交的费用文档。 */
  update(change: (ledger: CostLedger) => CostLedger): Promise<CostLedger>
  /** @param signal 查询取消。 @returns 已使用的原生模型路由。 */
  targets(signal: AbortSignal): Promise<readonly { provider: string; model: string }[]>
  /** 通知统计消费者重新读取当前结果。 */
  changed(): void
}
/** 未启用同步时，不发出后台网络请求。 */
export const emptyPricing: PricingState = {
  automatic: false, bindings: [], prices: [], lastSyncedAt: null, exchange: null, matched: 0, protectedManual: 0, unmatched: [],
}
const identity = z.string().min(1).max(200)
/** 验证来自客户端和备份的来源绑定。 */
export const bindingSchema = z.object({
  provider: identity, model: identity, catalogProvider: identity, catalogModel: identity,
}).strict()
/** 同步版本记录计算时使用的汇率及目录缺失类别。 */
export const priceSourceSchema = z.object({ provider: identity, model: identity,
  usdToCny: z.number().positive(), exchangeDate: z.iso.date(), missing: z.array(z.enum(['cacheRead', 'cacheWrite'])),
}).strict()
const microMoney = z.number().int().nonnegative()
const syncedPriceSchema: z.ZodType<SyncedPrice> = z.object({ provider: identity, model: identity, currency: z.literal('CNY'),
  inputMicroPerMillion: microMoney, outputMicroPerMillion: microMoney,
  cacheReadMicroPerMillion: microMoney, cacheWriteMicroPerMillion: microMoney,
  version: z.number().int().positive(), createdAt: z.number().nonnegative(), source: priceSourceSchema,
}).strict()
/** 同步偏好随原有费用备份保留，不改变已有账目。 */
export const pricingSchema: z.ZodType<PricingState> = z.object({
  automatic: z.boolean(), bindings: z.array(bindingSchema.extend({ manualVersion: z.number().int().nonnegative() })).max(2000),
  prices: z.array(syncedPriceSchema), lastSyncedAt: z.number().nonnegative().nullable(),
  exchange: z.object({ date: z.iso.date(), rate: z.number().positive() }).nullable(),
  matched: z.number().int().nonnegative(), protectedManual: z.number().int().nonnegative(),
  unmatched: z.array(z.object({ provider: identity, model: identity })),
}).strict()
const cost = z.number().nonnegative()
const modelSchema = z.object({ name: z.string(),
  cost: z.object({ input: cost, output: cost, cache_read: cost.optional(), cache_write: cost.optional() }) })
class SyncFailure extends Error { constructor(readonly code: PricingFailure) { super(code) } }

/** 解析公开 API；无基础文本价格的条目不当作免费模型。
 * @param value models.dev JSON。
 * @returns 完整、非负的基础文本价格。
 */
export function parseCatalog(value: unknown): CatalogPrice[] {
  const catalog = z.record(z.string(), z.object({ name: z.string(), models: z.record(z.string(), z.unknown()) })).parse(value)
  const result: CatalogPrice[] = []
  for (const [provider, data] of Object.entries(catalog)) {
    if (!identity.safeParse(provider).success) continue
    for (const [model, raw] of Object.entries(data.models)) {
      const parsed = modelSchema.safeParse(raw)
      if (!identity.safeParse(model).success || !parsed.success) continue
      result.push({ provider, providerName: data.name, model, name: parsed.data.name, input: parsed.data.cost.input,
        output: parsed.data.cost.output, cacheRead: parsed.data.cost.cache_read ?? null, cacheWrite: parsed.data.cost.cache_write ?? null })
    }
  }
  if (result.length === 0) throw new SyncFailure('catalog')
  return result
}
/** 验证币种、日期及非零汇率，不接受反向或未知报价。
 * @param value Frankfurter 单一汇率响应。
 * @returns 明确的美元兑人民币报价。
 */
export function parseExchange(value: unknown): PricingExchange {
  const quote = z.object({ date: z.iso.date(), base: z.literal('USD'), quote: z.literal('CNY'), rate: z.number().positive() }).parse(value)
  return { date: quote.date, rate: quote.rate }
}
function routeKey(row: { provider: string; model: string }): string { return JSON.stringify([row.provider, row.model]) }
function reference(row: CatalogPrice, native: { provider: string; model: string }, fx: PricingExchange): PriceWrite & Pick<SyncedPrice, 'source'> {
  const micro = (value: number): number => z.number().int().nonnegative().parse(Math.round(value * fx.rate * 1e6))
  return { ...native, currency: 'CNY', inputMicroPerMillion: micro(row.input), outputMicroPerMillion: micro(row.output),
    cacheReadMicroPerMillion: micro(row.cacheRead ?? 0), cacheWriteMicroPerMillion: micro(row.cacheWrite ?? 0),
    source: { provider: row.provider, model: row.model, usdToCny: fx.rate, exchangeDate: fx.date,
      missing: [...row.cacheRead === null ? ['cacheRead' as const] : [], ...row.cacheWrite === null ? ['cacheWrite' as const] : []] } }
}
/** 手动版本优先，只有明确切换来源后才采用自动参考价格。
 * @param ledger 同一原子文档中的手动版本与同步偏好。
 * @returns 不包含被手动覆盖的自动价格，且不改写手工历史。
 */
export function referencePrices(ledger: CostLedger): ReferencePrice[] {
  const automatic = (ledger.pricing?.prices ?? []).filter((price) => {
    const manual = ledger.prices.findLast(row => routeKey(row) === routeKey(price))
    const selection = ledger.pricing?.bindings.find(row => routeKey(row) === routeKey(price))
    return manual === undefined || selection !== undefined && manual.version <= selection.manualVersion
  })
  const replaced = new Set(automatic.map(routeKey))
  return [...ledger.prices.filter(row => !replaced.has(routeKey(row))), ...automatic]
}
/** 有界读取通过标准流取消超限响应，包含解析在内的期限由 fetch signal 约束。 */
async function readJson(response: Response, limit: number): Promise<unknown> {
  if (!response.ok || response.body === null) { await response.body?.cancel(); throw new Error('Public pricing request failed') }
  let size = 0
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, controller) {
    size += chunk.byteLength
    if (size > limit) controller.error(new Error('Pricing response exceeded its byte limit'))
    else controller.enqueue(chunk)
  } }))
  return new Response(body).json()
}

/** 单实例串行同步，写入前收齐价格和汇率，卸载取消并等待所有读取。 */
export class PricingSync {
  private readonly lifetime = new AbortController()
  private readonly reads = new Set<Promise<CatalogPrice[]>>()
  private catalog: readonly CatalogPrice[] | null = null
  private task: Promise<PricingView> | null = null
  private controller: AbortController | null = null
  private failure: PricingFailure | null = null
  private checkedAt: number | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  constructor(
    private readonly config: PricingConfig, private readonly operations: PricingOperations, private readonly fetcher: typeof fetch,
  ) {}
  /** 读取当前状态，不发出请求。
   * @returns 保留最近成功结果的同步视图。
   */
  view(): PricingView {
    return { state: this.operations.read().pricing ?? emptyPricing, pending: this.task !== null,
      failure: this.failure, checkedAt: this.checkedAt }
  }
  /** 启用持久偏好指定的定时任务，部署间隔内不重复启动。 */
  start(): void {
    const tick = (): void => {
      const state = this.view().state
      if (state.automatic && (state.lastSyncedAt === null || Date.now() - state.lastSyncedAt >= this.config.pricingSyncIntervalMs))
        void this.sync()
    }
    this.timer = setInterval(tick, this.config.pricingSyncIntervalMs)
    this.timer.unref()
    tick()
  }
  /** 保存自动同步偏好，启用后立即刷新，禁用后不启动新任务。
   * @param enabled 用户选择。
   * @returns 保存后的状态。
   */
  async automatic(enabled: boolean): Promise<PricingView> {
    await this.operations.update(ledger => ({ ...ledger, pricing: { ...(ledger.pricing ?? emptyPricing), automatic: enabled } }))
    this.operations.changed()
    return enabled ? this.sync() : this.view()
  }
  /** 显式选择价格来源时读取目录，不提交路由、会话或凭据。
   * @param signal 用户读取生命周期。
   * @returns 仅包含公开计价字段的模型目录。
   */
  loadCatalog(signal: AbortSignal): Promise<CatalogPrice[]> {
    if (this.catalog !== null) return Promise.resolve([...this.catalog])
    const lifetime = AbortSignal.any([this.lifetime.signal, signal])
    const task = this.request(this.config.pricingCatalogUrl, 'catalog', lifetime).then(parseCatalog)
    this.reads.add(task)
    void task.then((value) => { this.catalog = value; this.reads.delete(task) }, () => { this.reads.delete(task) })
    return task
  }
  private async request(url: string, failure: PricingFailure, signal: AbortSignal): Promise<unknown> {
    try {
      const response = await this.fetcher(url, { headers: { accept: 'application/json', 'user-agent': 'Atlas/0.2 pricing sync' },
        redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(this.config.pricingTimeoutMs)]) })
      return await readJson(response, this.config.pricingMaxResponseBytes)
    } catch (_error) { throw new SyncFailure(signal.aborted ? 'cancelled' : failure) }
  }
  /** 同时取得目录和汇率后原子保存；已有手动价格仅在用户明确选源时替换。
   * @param binding 可选的明确来源；省略时只更新自动价格及无手动价格的路由。
   * @returns 成功或保留旧价的失败视图。
   */
  sync(binding?: PricingBinding): Promise<PricingView> {
    if (this.task !== null) return binding === undefined ? this.task : Promise.resolve({ ...this.view(), failure: 'busy' })
    if (this.lifetime.signal.aborted) return Promise.resolve(this.view())
    this.failure = null; this.checkedAt = Date.now()
    this.controller = new AbortController()
    const signal = AbortSignal.any([this.lifetime.signal, this.controller.signal])
    const run = async (): Promise<PricingView> => {
      try {
        const catalog = parseCatalog(await this.request(this.config.pricingCatalogUrl, 'catalog', signal))
        const exchange = await this.request(this.config.pricingExchangeUrl, 'exchange', signal)
        let fx: PricingExchange
        try { fx = parseExchange(exchange) } catch (_error) { throw new SyncFailure('exchange') }
        if (binding !== undefined && !catalog.some(row => row.provider === binding.catalogProvider && row.model === binding.catalogModel))
          throw new SyncFailure('catalog')
        const targets = await this.operations.targets(signal)
        signal.throwIfAborted()
        await this.operations.update((ledger) => {
          signal.throwIfAborted()
          const old = ledger.pricing ?? emptyPricing
          const bindings = binding === undefined ? old.bindings : [...old.bindings.filter(row => routeKey(row) !== routeKey(binding)),
            { ...binding, manualVersion: ledger.prices.findLast(row => routeKey(row) === routeKey(binding))?.version ?? 0 }]
          const routes = new Map([...targets, ...ledger.prices, ...old.prices, ...bindings]
            .map(row => [routeKey(row), { provider: row.provider, model: row.model }]))
          const prices = new Map(old.prices.map(row => [routeKey(row), row]))
          let matched = 0; let protectedManual = 0
          const unmatched: { provider: string; model: string }[] = []
          for (const [key, route] of routes) {
            const latest = prices.get(key)
            const source = bindings.find(row => routeKey(row) === key)
            const manual = ledger.prices.findLast(row => routeKey(row) === key)
            if (manual !== undefined && (source === undefined || manual.version > source.manualVersion)) { protectedManual++; continue }
            const exact = catalog.find(row => row.provider === (source?.catalogProvider ?? route.provider) &&
              row.model === (source?.catalogModel ?? route.model))
            const candidates = exact !== undefined || source !== undefined ? [] : catalog.filter(row => row.model === route.model)
            const model = exact ?? (candidates.length === 1 ? candidates[0] : candidates.find(row =>
              row.provider === 'deepseek' && route.model.startsWith('deepseek-')))
            if (model === undefined) { unmatched.push(route); continue }
            const next = reference(model, route, fx)
            matched++
            if (latest !== undefined && isDeepStrictEqual({ ...latest, version: undefined, createdAt: undefined },
              { ...next, version: undefined, createdAt: undefined })) continue
            prices.set(key, { ...next, version: (latest?.version ?? 0) + 1, createdAt: Date.now() })
          }
          return { ...ledger, pricing: { automatic: old.automatic, bindings, prices: [...prices.values()],
            lastSyncedAt: Date.now(), exchange: fx, matched, protectedManual, unmatched } }
        })
        this.catalog = catalog
      } catch (error) {
        this.failure = signal.aborted ? 'cancelled' : error instanceof SyncFailure ? error.code : error instanceof z.ZodError ? 'catalog' : 'storage'
      } finally { this.controller = null; this.task = null; this.operations.changed() }
      return this.view()
    }
    // 将任务身份发布在异步读取完成之前，所有入口共享一次请求。
    const task = Promise.resolve().then(run)
    this.task = task
    this.operations.changed()
    return task
  }
  /** 取消当前同步；已有价格与偏好不回滚。
   * @returns 取消完成后的状态。
   */
  async cancel(): Promise<PricingView> { this.controller?.abort(); await this.task; return this.view() }
  /** 释放定时器与响应流，并等待写入停止。 */
  async close(): Promise<void> {
    this.lifetime.abort()
    if (this.timer !== null) clearInterval(this.timer)
    await Promise.allSettled([...this.reads, ...(this.task === null ? [] : [this.task])])
    this.catalog = null
  }
}
