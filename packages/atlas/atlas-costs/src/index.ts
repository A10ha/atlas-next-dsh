/** 原生会话用量监测与历史费用数据；显式账本组合保留预算准入。 @module */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Context, Service } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { readUsage, type UsageHost } from './usage.ts'
import { PricingSync, bindingSchema, pricingSchema, referencePrices } from './pricing.ts'
import type { PricingConfig } from './pricing.ts'
import type {
  BudgetWrite,
  CostAttempt,
  CostAttemptId,
  CostBudget,
  CostLedger,
  CostsCatalog,
  CostUsage,
  PriceVersion,
  PriceWrite,
  UsageQuery,
  UsageReport,
  PricingBinding,
  PricingView,
  CatalogPrice,
} from './types.ts'

export type * from './types.ts'

/** 只读监测与历史账本组合使用同一持久数据所有者。 */
export interface Config extends PricingConfig {
  /** monitor 允许维护参考价格，不生产账目或准入预算。 */
  mode: 'ledger' | 'monitor'
  /** 单次监测最多读取的会话数，按创建时间从新到旧选择。 */
  monitorMaxSessions: number
  /** 单会话持久文件的最大物理字节数。 */
  monitorMaxSessionBytes: number
  /** 单次监测读取的持久文件总字节数上限。 */
  monitorMaxTotalBytes: number
  /** 单会话允许解码后参与统计的最大事件数。 */
  monitorMaxEvents: number
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    atlasCosts: AtlasCosts
  }
  interface Events {
    /** 参考价格或同步状态改变，使可见统计失效。 @mode emit */
    'atlas-costs/pricing-updated'(): void
  }
}

const money = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const currency = z.string().regex(/^[A-Z]{3}$/)
const priceFields = {
  provider: z.string().min(1).max(200),
  model: z.string().min(1).max(200),
  currency,
  inputMicroPerMillion: money,
  cacheReadMicroPerMillion: money,
  cacheWriteMicroPerMillion: money,
  outputMicroPerMillion: money,
}
const priceSchema: z.ZodType<PriceVersion> = z.object({
  ...priceFields,
  version: z.number().int().positive(),
  createdAt: z.number(),
})
const usageSchema: z.ZodType<CostUsage> = z.object({
  input: money,
  cacheRead: money,
  cacheWrite: money,
  output: money,
  reasoning: money,
})
const budgetSchema: z.ZodType<CostBudget> = z.object({
  rootId: z.string().transform(SessionId),
  version: z.number().int().positive(),
  currency,
  limitMicro: money,
  reserveMicro: money,
  enabled: z.boolean(),
})
const attemptSchema: z.ZodType<CostAttempt> = z.object({
  id: z.string().transform(brandString<CostAttemptId>),
  sessionId: z.string().transform(SessionId).nullable(),
  rootId: z.string().transform(SessionId).nullable(),
  provider: z.string(),
  model: z.string(),
  purpose: z.string().nullable(),
  startedAt: z.number(),
  endedAt: z.number().nullable(),
  price: priceSchema.nullable(),
  currency: currency.nullable(),
  reservedMicro: money,
  amountMicro: money.nullable(),
  usage: usageSchema.nullable(),
  status: z.enum(['pending', 'settled', 'unknown', 'reconciled']),
  reconciliation: z
    .object({ amountMicro: money, currency, note: z.string().min(1).max(2000), at: z.number() })
    .nullable(),
})
const ledgerSchema: z.ZodType<CostLedger> = z.object({
  prices: z.array(priceSchema),
  budgets: z.array(budgetSchema),
  attempts: z.array(attemptSchema),
  pricing: pricingSchema.optional(),
})
const spec = defineDomain({
  name: 'atlas_costs',
  version: 1,
  tables: { ledger: domainTable<'state', CostLedger>(ledgerSchema) },
})
const empty: CostLedger = { prices: [], budgets: [], attempts: [] }
const backupSchema = z.object({ version: z.literal(1), ledger: ledgerSchema }).strict()

function validateLedger(ledger: CostLedger): void {
  if (
    ledger.prices.some((row, index) => row.version !== index + 1) ||
    new Set(ledger.budgets.map(row => row.rootId)).size !== ledger.budgets.length ||
    new Set(ledger.attempts.map(row => row.id)).size !== ledger.attempts.length
  )
    throw new Error('Duplicate or unordered cost records')
  if (ledger.pricing !== undefined) {
    const key = (row: { provider: string; model: string }): string => JSON.stringify([row.provider, row.model])
    if (new Set(ledger.pricing.bindings.map(key)).size !== ledger.pricing.bindings.length ||
      new Set(ledger.pricing.prices.map(key)).size !== ledger.pricing.prices.length)
      throw new Error('Duplicate automatic pricing routes')
    for (const selection of ledger.pricing.bindings) {
      if (selection.manualVersion === 0) continue
      const manual = ledger.prices[selection.manualVersion - 1]
      if (manual === undefined || key(manual) !== key(selection)) throw new Error('Pricing selection references another manual price')
    }
  }
  for (const call of ledger.attempts) {
    if (
      call.price !== null &&
      (!isDeepStrictEqual(call.price, ledger.prices[call.price.version - 1]) ||
        call.price.provider !== call.provider ||
        call.price.model !== call.model)
    )
      throw new Error('Cost record price snapshot is inconsistent')
    if (call.usage !== null && call.usage.reasoning > call.usage.output)
      throw new Error('Reasoning usage exceeds output usage')
    if (call.status === 'settled') {
      if (
        call.price === null ||
        call.usage === null ||
        call.currency !== call.price.currency ||
        call.amountMicro !== chargeMicro(call.usage, call.price)
      )
        throw new Error('Settled cost record is inconsistent')
    } else if (call.status === 'reconciled') {
      if (
        call.reconciliation === null ||
        call.amountMicro !== call.reconciliation.amountMicro ||
        call.currency !== call.reconciliation.currency
      )
        throw new Error('Reconciled bill record is inconsistent')
    } else if (call.amountMicro !== null || call.reconciliation !== null)
      throw new Error('Unknown cost record carries a settled amount')
  }
}

function sumMicro(values: readonly number[]): number {
  const value = values.reduce((sum, amount) => sum + BigInt(amount), 0n)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Cost total exceeds supported precision')
  return Number(value)
}

function importedLedger(document: string): CostLedger {
  const { ledger } = backupSchema.parse(JSON.parse(document))
  validateLedger(ledger)
  return {
    ...ledger,
    attempts: ledger.attempts.map(call =>
      call.status === 'pending' ? { ...call, status: 'unknown', endedAt: call.endedAt ?? call.startedAt } : call,
    ),
  }
}

/**
 * 计算互不重叠用量桶的整数微货币费用，不额外计入 reasoning。
 * @param usage - Provider 最后一帧完整用量。
 * @param price - 请求开始时的价格版本。
 * @returns 向上取整至一个微货币单位的金额。
 */
export function chargeMicro(usage: CostUsage, price: PriceVersion): number {
  const total =
    BigInt(usage.input) * BigInt(price.inputMicroPerMillion) +
    BigInt(usage.cacheRead) * BigInt(price.cacheReadMicroPerMillion) +
    BigInt(usage.cacheWrite) * BigInt(price.cacheWriteMicroPerMillion) +
    BigInt(usage.output) * BigInt(price.outputMicroPerMillion)
  const rounded = (total + 999999n) / 1000000n
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Charge exceeds the supported amount')
  return Number(rounded)
}

function measured(usage: TokenUsage): CostUsage {
  return {
    input: usage.inputTokens,
    cacheRead: usage.cacheReadTokens ?? 0,
    cacheWrite: usage.cacheWriteTokens ?? 0,
    output: usage.outputTokens,
    reasoning: usage.reasoningTokens ?? 0,
  }
}

function exposure(ledger: CostLedger, rootId: SessionId, code: string): bigint {
  return ledger.attempts
    .filter(call => call.rootId === rootId && call.currency === code)
    .reduce((sum, call) => sum + BigInt(call.amountMicro ?? call.reservedMicro), 0n)
}

/** 只读监测与历史账目由本服务拥有，运行事实仍由原生 Session 维护。 */
export class AtlasCosts extends TypertRemoteService {
  static inject = ['llm', 'agents', 'sessions', 'sessionPersistence', 'storageDomain']
  static Config: s<Config> = s.object({ mode: s.union(['ledger', 'monitor']).default('ledger'),
    monitorMaxSessions: s.number().step(1).min(1).max(10000).default(200),
    monitorMaxSessionBytes: s.number().step(1).min(1024).default(8 * 1024 * 1024),
    monitorMaxTotalBytes: s.number().step(1).min(1024).default(32 * 1024 * 1024),
    monitorMaxEvents: s.number().step(1).min(1).default(100000),
    pricingCatalogUrl: s.string().default('https://models.dev/api.json'),
    pricingExchangeUrl: s.string().default('https://api.frankfurter.dev/v2/rate/USD/CNY'),
    pricingTimeoutMs: s.number().step(1).min(1).max(2147483647).default(15000),
    pricingMaxResponseBytes: s.number().step(1).min(1024).default(32 * 1024 * 1024),
    pricingSyncIntervalMs: s.number().step(1).min(60000).max(2147483647).default(86400000) })
  private domain!: Domain<typeof spec>
  private readonly active = new Map<CostAttemptId, Promise<void>>()
  private pricing!: PricingSync
  private closing = false
  private readonly monitorLifetime = new AbortController()
  private readonly monitorReads = new Set<Promise<UsageReport>>()
  constructor(ctx: Context, private readonly config: Config, private readonly usageHost?: Omit<UsageHost, 'allowsSession'>) {
    super(ctx, 'atlasCosts')
  }

  /** 独立包以当前调用作用域读取会话权限。
   * @param _id 待统计的会话。
   * @returns 会话是否可纳入统计。
   */
  protected allowsSession(_id: SessionId): boolean { return true }

  protected async [Service.init](): Promise<void> {
    for (const address of [this.config.pricingCatalogUrl, this.config.pricingExchangeUrl]) {
      const url = new URL(address)
      if (url.username || url.password || url.hash || (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))))
        throw new Error('Pricing endpoints require HTTPS or local HTTP without credentials or fragments')
    }
    this.domain = await this.ctx.storageDomain.open(spec)
    const table = this.domain.table('ledger')
    if (table.get('state') === undefined) await table.put('state', empty)
    validateLedger(this.ledger())
    if (this.config.mode === 'ledger') await table.update('state', ledger => ({
      ...ledger,
      attempts: ledger.attempts.map(call =>
        call.status === 'pending' ? { ...call, status: 'unknown', endedAt: Date.now() } : call,
      ),
    }))
    this.ctx.effect(
      () => async () => {
        this.closing = true
        this.monitorLifetime.abort()
        await Promise.allSettled(this.monitorReads)
        await Promise.all(this.active.values())
        await this.domain.close()
      },
      'atlas-costs: drain billing observations',
    )
    this.pricing = new PricingSync(this.config, { read: () => this.ledger(), update: change => this.update(change),
      targets: async signal => (await this.usage({ since: null, until: Date.now(), utcOffsetMinutes: 0 }, signal)).models
        .map(row => ({ provider: row.provider, model: row.model ?? '' })).filter(row => row.provider !== '' && row.model !== ''),
      changed: () => { this.ctx.emit('atlas-costs/pricing-updated') },
    }, fetch)
    this.ctx.effect(() => { this.pricing.start(); return () => this.pricing.close() }, 'atlas-costs: pricing sync lifetime')
    if (this.config.mode === 'ledger') this.ctx.on('llm/stream', (options, next) => this.track(options, next))
  }

  /** 只读取原生会话结算事实；读取失败与数量上限在返回值中标明。
   * @param request 统计时间范围和日期时区。
   * @param signal 请求取消。
   * @returns 已知 token 用量，包含失败重试和子会话，不重复计算继承前缀。
   */
  @Remote('usage')
  usage(request: UsageQuery, signal: AbortSignal): Promise<UsageReport> {
    const query = z.object({ sessionId: z.string().min(1).transform(SessionId).optional(), scope: z.enum(['all', 'learning']).optional(),
      since: z.number().int().nonnegative().nullable(), until: z.number().int().nonnegative(),
      utcOffsetMinutes: z.number().int().min(-840).max(840), interval: z.enum(['hour', 'day']).optional() }).strict()
      .refine(value => value.since === null || value.since <= value.until).parse(request)
    const lifetime = AbortSignal.any([signal, this.monitorLifetime.signal])
    const usageHost: UsageHost | undefined = this.usageHost === undefined ? undefined :
      { ...this.usageHost, allowsSession: id => this.allowsSession(id) }
    const task = (async () => {
      lifetime.throwIfAborted()
      const sessions = this.ctx.sessions.list().filter(session => (query.sessionId === undefined || session.id === query.sessionId) &&
        this.allowsSession(session.id))
      for (const session of sessions.slice(0, this.config.monitorMaxSessions)) {
        lifetime.throwIfAborted()
        await this.ctx.sessions.flush(session)
      }
      return readUsage(this.ctx.sessionPersistence, query, { maxSessions: this.config.monitorMaxSessions,
        maxSessionBytes: this.config.monitorMaxSessionBytes, maxTotalBytes: this.config.monitorMaxTotalBytes,
        maxEvents: this.config.monitorMaxEvents }, lifetime, usageHost)
    })()
    this.monitorReads.add(task)
    void task.then(() => { this.monitorReads.delete(task) }, () => { this.monitorReads.delete(task) })
    return task.then(report => ({ ...report, prices: referencePrices(this.ledger()), pricing: this.pricing.view() }))
  }

  /** 订阅原生会话调用结算的失效通知；初始通知用于读取当前统计。
   * @param signal 订阅生命周期。
   * @returns 合并连续变更后的通知序号。
   */
  @Remote({ mode: 'stream' })
  async *watchUsage(signal: AbortSignal): AsyncIterable<number> {
    const lifetime = AbortSignal.any([signal, this.monitorLifetime.signal])
    if (lifetime.aborted) return
    let revision = 0; let pending = true; let wake: (() => void) | undefined
    const stop = this.ctx.on('session/event', (session, event) => {
      if (!this.allowsSession(session.id)) return
      if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt' && event.type !== 'atlas-decision/settled' &&
        event.type !== 'turn/end' && this.usageHost?.decisionFrame(event)?.type !== 'atlas-decision/settled') return
      pending = true; revision++; wake?.()
    })
    const stopPricing = this.ctx.on('atlas-costs/pricing-updated', () => { pending = true; revision++; wake?.() })
    const abort = (): void => { wake?.() }
    lifetime.addEventListener('abort', abort, { once: true })
    try {
      while (!lifetime.aborted) {
        if (pending) { pending = false; yield revision; continue }
        await new Promise<void>((resolve) => { wake = resolve })
      }
    } finally { stop(); stopPricing(); lifetime.removeEventListener('abort', abort) }
  }

  private assertLedgerWritable(): void {
    if (this.config.mode === 'monitor') throw new HarnessError('The historical cost ledger is read-only in usage monitor mode.', 'ATLAS_USAGE_MONITOR')
  }

  private ledger(): CostLedger {
    return this.domain.table('ledger').get('state') as CostLedger
  }
  private update(fn: (ledger: CostLedger) => CostLedger): Promise<CostLedger> {
    if (this.closing) return Promise.reject(new Error('Atlas costs is closing'))
    return this.domain.table('ledger').update('state', fn)
  }

  /**
   * 读取真实调用、历史价格、预算及按币种汇总，不把未知金额计作零。
   * @returns 费用目录与未知调用数量。
   */
  @Remote('catalog')
  catalog(): CostsCatalog {
    const ledger = this.ledger()
    const codes = [...new Set(ledger.attempts.flatMap(call => (call.currency === null ? [] : [call.currency])))]
    return {
      ...ledger,
      unknownCalls: ledger.attempts.filter(call => call.amountMicro === null).length,
      currencies: codes.map(code => ({
        currency: code,
        amountMicro: sumMicro(
          ledger.attempts.filter(call => call.currency === code).map(call => call.amountMicro ?? 0),
        ),
        reservedMicro: sumMicro(
          ledger.attempts
            .filter(call => call.currency === code && call.amountMicro === null)
            .map(call => call.reservedMicro),
        ),
      })),
    }
  }

  /**
   * 追加参考价格版本；监测按当前单价估算，账本请求保留其历史价格。
   * @param request - 每百万 token 的整数微货币价格。
   * @returns 不可修改的新版本。
   */
  @Remote('addPrice')
  async addPrice(request: PriceWrite): Promise<PriceVersion> {
    const parsed = z.object(priceFields).strict().parse(request)
    const next = await this.update(ledger => ({
      ...ledger,
      prices: [...ledger.prices, { ...parsed, version: ledger.prices.length + 1, createdAt: Date.now() }],
    }))
    this.ctx.emit('atlas-costs/pricing-updated')
    return next.prices.at(-1) as PriceVersion
  }

  /** 明确开启或关闭定时同步；开启后立即尝试同步。
   * @param request 自动同步偏好。
   * @returns 当前价格同步状态。
   */
  @Remote('configurePricing')
  configurePricing(request: { automatic: boolean }): Promise<PricingView> {
    const parsed = z.object({ automatic: z.boolean() }).strict().parse(request)
    return this.pricing.automatic(parsed.automatic)
  }
  /** 读取公开模型目录供用户选择来源，不提交会话或凭据。
   * @param signal 读取生命周期。
   * @returns 有基础文本单价的目录条目。
   */
  @Remote('pricingCatalog')
  pricingCatalog(signal: AbortSignal): Promise<CatalogPrice[]> { return this.pricing.loadCatalog(signal) }
  /** 按当前目录及美元汇率更新自动价格，显式绑定可替换该路由的手动价格。
   * @param request 可选的原生路由和目录来源。
   * @returns 同步状态；失败保留已有价格。
   */
  @Remote('syncPricing')
  syncPricing(request: { binding?: PricingBinding }): Promise<PricingView> {
    const parsed = z.object({ binding: bindingSchema.optional() }).strict().parse(request)
    return this.pricing.sync(parsed.binding)
  }
  /** 中止当前同步并等待停止，已成功保存的参考价格保持不变。
   * @returns 取消后的同步状态。
   */
  @Remote('cancelPricing')
  cancelPricing(): Promise<PricingView> { return this.pricing.cancel() }

  /** 读取会话所属的实际根预算，不推断客户端的父子关系。
   * @param request 当前原生会话。
   * @returns 根身份与现有策略。
   */
  @Remote('budget')
  async budget(request: { sessionId: SessionId }): Promise<{ rootId: SessionId; value: CostBudget | null }> {
    const rootId = await this.rootOf(z.string().transform(SessionId).parse(request.sessionId))
    return { rootId, value: this.ledger().budgets.find(row => row.rootId === rootId) ?? null }
  }

  /**
   * 给根会话设置共享预算；普通 fork 不继承其来源预算。
   * @param request - 任意实际会话、观察版本和显式估算预留。
   * @returns 根会话准入策略。预留不是账单费用上限。
   */
  @Remote('setBudget')
  async setBudget(request: BudgetWrite): Promise<CostBudget> {
    this.assertLedgerWritable()
    const parsed = z
      .object({
        sessionId: z.string().transform(SessionId),
        ifVersion: z.number().int().positive().nullable(),
        currency,
        limitMicro: money,
        reserveMicro: money.positive(),
        enabled: z.boolean(),
      })
      .strict()
      .parse(request)
    const rootId = await this.rootOf(parsed.sessionId)
    const next = await this.update((ledger) => {
      const old = ledger.budgets.find(row => row.rootId === rootId)
      if ((old?.version ?? null) !== parsed.ifVersion) throw new Error('Budget version conflict')
      const budget: CostBudget = {
        rootId,
        version: (old?.version ?? 0) + 1,
        currency: parsed.currency,
        limitMicro: parsed.limitMicro,
        reserveMicro: parsed.reserveMicro,
        enabled: parsed.enabled,
      }
      return { ...ledger, budgets: [...ledger.budgets.filter(row => row.rootId !== rootId), budget] }
    })
    return next.budgets.find(row => row.rootId === rootId) as CostBudget
  }

  /**
   * 人类依据账单核对未知费用后才释放预留，不能更改已结算费用。
   * @param request - 未知调用、实际微货币金额、币种与核对说明。
   * @returns 已核对记录；相同请求重试幂等。
   */
  @Remote('reconcile')
  async reconcile(request: {
    readonly id: CostAttemptId
    readonly amountMicro: number
    readonly currency: string
    readonly note: string
  }): Promise<CostAttempt> {
    this.assertLedgerWritable()
    const parsed = z
      .object({
        id: z.string().transform(brandString<CostAttemptId>),
        amountMicro: money,
        currency,
        note: z.string().trim().min(1).max(2000),
      })
      .strict()
      .parse(request)
    if (this.active.has(parsed.id)) throw new Error('The model call is still active')
    const next = await this.update((ledger) => {
      const call = ledger.attempts.find(row => row.id === parsed.id)
      if (call === undefined) throw new Error('Cost attempt not found')
      if (
        call.status === 'reconciled' &&
        call.amountMicro === parsed.amountMicro &&
        call.currency === parsed.currency &&
        call.reconciliation?.note === parsed.note
      )
        return ledger
      if (call.status !== 'unknown') throw new Error('Only unknown cost attempts can be reconciled')
      const budget = ledger.budgets.find(row => row.rootId === call.rootId && row.enabled)
      if (budget !== undefined && budget.currency !== parsed.currency)
        throw new Error('Reconciliation must use the shared budget currency; no exchange rate is inferred')
      return {
        ...ledger,
        attempts: ledger.attempts.map(row =>
          row.id !== call.id
            ? row
            : {
              ...call,
              status: 'reconciled',
              amountMicro: parsed.amountMicro,
              currency: parsed.currency,
              reconciliation: {
                amountMicro: parsed.amountMicro,
                currency: parsed.currency,
                note: parsed.note,
                at: Date.now(),
              },
            },
        ),
      }
    })
    return next.attempts.find(row => row.id === parsed.id) as CostAttempt
  }

  private async rootOf(id: SessionId): Promise<SessionId> {
    const seen = new Set<SessionId>()
    let current = id
    for (;;) {
      if (seen.has(current)) throw new Error('Session ancestry contains a cycle')
      seen.add(current)
      const header = this.ctx.sessions.get(current)?.header ?? (await this.ctx.sessionPersistence.stat(current))?.header
      if (header === undefined) throw new Error('Cannot attribute cost: session ancestry is unavailable')
      if (header.origin !== 'subagent') return current
      if (header.parentSession === undefined) throw new Error('Cannot attribute cost: child session has no parent')
      current = header.parentSession
    }
  }

  private async reserve(id: CostAttemptId, options: GenerateOptions<string>): Promise<CostAttempt> {
    options.signal?.throwIfAborted()
    const sessionId = options.sessionId ?? this.ctx.agents.currentInitiator()?.id ?? null
    const rootId = sessionId === null ? null : await this.rootOf(sessionId)
    const ledger = await this.update((state) => {
      const price =
        state.prices.findLast(row => row.provider === options.provider && row.model === options.model) ?? null
      const budget = state.budgets.find(row => row.rootId === rootId && row.enabled)
      if (budget !== undefined) {
        if (price === null || price.currency !== budget.currency)
          throw new HarnessError(
            'Shared budget requires a known price in its currency. Add a matching price before retrying.',
            'ATLAS_BUDGET_PRICE',
          )
        if (
          state.attempts.some(
            call =>
              call.rootId === rootId &&
              call.amountMicro === null &&
              (call.currency !== budget.currency || call.reservedMicro === 0),
          )
        )
          throw new HarnessError(
            'Reconcile earlier unknown charges before spending from this budget.',
            'ATLAS_BUDGET_UNKNOWN',
          )
        if (exposure(state, budget.rootId, budget.currency) + BigInt(budget.reserveMicro) > BigInt(budget.limitMicro))
          throw new HarnessError(
            'Shared session budget cannot admit another estimated reservation. Raise the budget or reconcile pending charges.',
            'ATLAS_BUDGET_DENIED',
          )
      }
      const call: CostAttempt = {
        id,
        sessionId,
        rootId,
        provider: options.provider,
        model: options.model,
        purpose: options.purpose ?? null,
        startedAt: Date.now(),
        endedAt: null,
        price,
        currency: price?.currency ?? null,
        reservedMicro: budget?.reserveMicro ?? 0,
        amountMicro: null,
        usage: null,
        status: 'pending',
        reconciliation: null,
      }
      return { ...state, attempts: [...state.attempts, call] }
    })
    return ledger.attempts.find(row => row.id === id) as CostAttempt
  }

  private async settle(id: CostAttemptId, usage: CostUsage | null): Promise<void> {
    // 已准入流在卸载期间仍需提交结算，关闭只拒绝新准入和用户写入。
    await this.domain.table('ledger').update('state', ledger => ({
      ...ledger,
      attempts: ledger.attempts.map((call) => {
        if (call.id !== id || call.status !== 'pending') return call
        const amountMicro = usage !== null && call.price !== null ? chargeMicro(usage, call.price) : null
        return {
          ...call,
          usage,
          amountMicro,
          endedAt: Date.now(),
          status: amountMicro === null ? 'unknown' : 'settled',
        }
      }),
    }))
  }

  private async *track(
    options: GenerateOptions<string>,
    next: () => AsyncIterable<StreamChunk>,
  ): AsyncIterable<StreamChunk> {
    if (this.closing) throw new Error('Atlas costs is closing')
    const id = brandString<CostAttemptId>(randomUUID())
    const done = Promise.withResolvers<void>()
    this.active.set(id, done.promise)
    let accepted = false
    let usage: CostUsage | null = null
    try {
      await this.reserve(id, options)
      accepted = true
      for await (const chunk of next()) {
        if (chunk.type === 'usage') usage = measured(chunk.usage)
        yield chunk
      }
    } finally {
      try {
        if (accepted) await this.settle(id, usage)
      } finally {
        this.active.delete(id)
        done.resolve()
      }
    }
  }

  /**
   * 导出稳定账目 JSON，不包含模型消息或秘密。
   * @returns 版本化费用备份。
   */
  exportBackup(): string {
    return JSON.stringify({ version: 1, ledger: this.ledger() })
  }

  /**
   * 验证备份及可选的空域恢复条件。
   * @param document - 费用备份 JSON。
   * @param forRestore - 同时拒绝与当前非空账目冲突的备份。
   */
  validateBackup(document: string, forRestore: boolean = false): void {
    const ledger = importedLedger(document)
    if (forRestore && !isDeepStrictEqual(this.ledger(), empty) && !isDeepStrictEqual(this.ledger(), ledger))
      throw new Error('Cost backup conflicts with existing data')
  }

  /**
   * 恢复空账目或相同备份；重复恢复幂等。
   * @param document - 费用备份 JSON。
   * @returns 原子替换持久化完成。
   */
  async restoreBackup(document: string): Promise<void> {
    const imported = importedLedger(document)
    await this.update((ledger) => {
      if (!isDeepStrictEqual(ledger, empty) && !isDeepStrictEqual(ledger, imported))
        throw new Error('Cost backup conflicts with existing data')
      return imported
    })
  }
}
export default AtlasCosts
