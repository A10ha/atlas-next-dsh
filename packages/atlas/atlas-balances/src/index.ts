/** 显式供应商余额查询，与模型调用、费用账本及预算准入隔离。 @module */
import { Context, Service, type Volatile } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-settings'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { parseBalanceQuery, parseBalanceValues } from './adapters.ts'
import type { BalanceCatalog, BalanceConfigureRequest, BalanceFailureCode, BalanceQuery, BalanceValue, ProviderBalanceView } from './types.ts'
export type * from './types.ts'

/** 只有查询配置持久化，金额缓存随插件生命周期释放。 */
export interface Config {
  /** 按 DSH 路由保存格式、端点和凭据引用；不保存秘密。 */
  queries: Volatile<Record<string, BalanceQuery>>
  /** 整次查询的期限，单位为毫秒。 */
  timeoutMs: number
  /** 最近成功金额的有效时间，单位为毫秒。 */
  staleAfterMs: number
  /** 响应正文的最大字节数。 */
  maxResponseBytes: number
}

interface Cache {
  stamp: string
  values: BalanceValue[]
  updatedAt: number | null
  checkedAt: number | null
  error: BalanceFailureCode | null
  httpStatus: number | null
}
interface Active { stamp: string; controller: AbortController; promise: Promise<BalanceCatalog> }
class QueryFailure extends Error {
  constructor(readonly code: BalanceFailureCode, readonly httpStatus: number | null = null) { super(code) }
}

/** 有界读取完整 JSON；取消和超限均释放响应流。 */
async function readJson(response: Response, limit: number): Promise<unknown> {
  const reader = response.body?.getReader()
  if (reader === undefined) throw new QueryFailure('invalid-response')
  let size = 0
  const chunks: Uint8Array[] = []
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > limit) { await reader.cancel(); throw new QueryFailure('invalid-response') }
      chunks.push(chunk.value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch (_error) { throw new QueryFailure('invalid-response') }
}

/** 凭据提供方没有取消参数，外层中止只释放本次等待，不消费迟到秘密。 */
function untilAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => { signal.removeEventListener('abort', abort); reject(new QueryFailure('cancelled')) }
    void operation.then(resolve, reject).finally(() => { signal.removeEventListener('abort', abort) })
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}

declare module '@deepseek-ai/cordis' { interface Context { atlasBalances: AtlasBalances } }

/** 只在明确刷新时访问账户；所有 Remote 均由原生 Gateway 鉴权。 */
export class AtlasBalances extends TypertRemoteService {
  static inject = ['llm', 'credentials', 'settings']
  static Config = s.object({
    queries: s.dict(s.object({ adapter: s.union(['deepseek', 'openrouter']).required(), endpoint: s.string().required(), credentialRef: s.string().required() })).default({}).volatile(),
    timeoutMs: s.number().step(1).min(50).max(120000).default(6000),
    staleAfterMs: s.number().step(1).min(100).max(86400000).default(300000),
    maxResponseBytes: s.number().step(1).min(1024).max(1048576).default(65536),
  })
  private readonly cache = new Map<string, Cache>()
  private readonly active = new Map<string, Active>()
  private closing = false
  constructor(private readonly ownerContext: Context, private readonly config: Config) { super(ownerContext, 'atlasBalances') }
  protected [Service.init](): void {
    for (const value of Object.values(this.config.queries.get())) parseBalanceQuery(value)
    this.ownerContext.effect(() => this.ctx.settings.configure({ auto: false }, this.ownerContext.fiber), 'atlas-balances: custom settings')
    this.ctx.effect(() => async () => {
      this.closing = true
      for (const query of this.active.values()) query.controller.abort()
      await Promise.allSettled([...this.active.values()].map(query => query.promise))
      this.active.clear(); this.cache.clear()
    }, 'atlas-balances: abort and drain queries')
  }
  private get namespace(): string { return this.ownerContext.fiber.entry?.options.id ?? 'atlas-balances' }
  private queryOf(provider: string): BalanceQuery | null {
    const queries = this.config.queries.get()
    return Object.hasOwn(queries, provider) ? parseBalanceQuery(queries[provider]) : null
  }
  private view(provider: string): ProviderBalanceView {
    const query = this.queryOf(provider)
    const stamp = JSON.stringify(query)
    const old = this.cache.get(provider)
    if (old !== undefined && old.stamp !== stamp) this.cache.delete(provider)
    const current = this.active.get(provider)
    if (current !== undefined && current.stamp !== stamp) current.controller.abort()
    const value = this.cache.get(provider)
    const stale = value?.updatedAt !== null && value?.updatedAt !== undefined &&
      (value.error !== null || Date.now() - value.updatedAt >= this.config.staleAfterMs)
    const known = ['deepseek-official', 'deepseek', 'openrouter'].includes(provider)
    const status: ProviderBalanceView['status'] = query === null ? known ? 'unconfigured' : 'unsupported' :
      current?.stamp === stamp ? 'loading' : value?.error !== null && value?.error !== undefined ? 'failed' :
        value?.updatedAt === null || value === undefined ? 'idle' : stale ? 'stale' : 'success'
    return { provider, query, status, values: structuredClone(value?.values ?? []), updatedAt: value?.updatedAt ?? null,
      checkedAt: value?.checkedAt ?? null, stale, error: value?.error ?? null, httpStatus: value?.httpStatus ?? null }
  }
  /** 读取配置与最近成功值；不会解析秘密或访问外部账户。
   * @returns 原生设置修订与所有已知路由状态。
   */
  @Remote('catalog')
  catalog(): BalanceCatalog {
    const descriptor = this.ctx.settings.describe({ redactSecrets: true }).find(row => row.ns === this.namespace)
    const providers = new Set([...this.ctx.llm.listConfigurableProviders().map(row => row.provider),
      ...this.ctx.llm.listProviders().map(row => row.id), ...Object.keys(this.config.queries.get()), ...this.cache.keys()])
    return { revision: descriptor?.revision ?? 0, writable: descriptor !== undefined,
      providers: [...providers].map(provider => this.view(provider)) }
  }
  /** 单独保存查询配置；null 重置用户覆盖，金额与预算均不改变。
   * @param request 路由、配置及观察修订。
   * @returns 写入后的权威配置与状态。
   */
  @Remote('configure')
  async configure(request: BalanceConfigureRequest): Promise<BalanceCatalog> {
    const parsed = z.object({
      provider: z.string().min(1).max(240), query: z.unknown(), ifRevision: z.number().int().nonnegative(),
    }).strict().parse(request)
    const query = parsed.query === null ? null : parseBalanceQuery(parsed.query)
    await this.ctx.settings.mutate(this.namespace, [query === null ? { op: 'unset', path: ['queries', parsed.provider] } :
      { op: 'set', path: ['queries', parsed.provider], value: { adapter: query.adapter, endpoint: query.endpoint, credentialRef: query.credentialRef } }], parsed.ifRevision)
    this.active.get(parsed.provider)?.controller.abort()
    this.cache.delete(parsed.provider)
    return this.catalog()
  }
  /** 用户明确刷新时才发起 GET；同一路由的并发刷新共用一次请求。
   * @param request 确切供应商路由。
   * @returns 查询完成后状态；取消保留既有查询事实，失败保留过期旧值，首次失败没有金额。
   */
  @Remote('refresh')
  refresh(request: { provider: string }): Promise<BalanceCatalog> {
    const provider = z.string().min(1).max(240).parse(request.provider)
    if (this.closing) return Promise.reject(new QueryFailure('cancelled'))
    const query = this.queryOf(provider)
    if (query === null) return Promise.resolve(this.catalog())
    const stamp = JSON.stringify(query)
    const running = this.active.get(provider)
    if (running?.stamp === stamp) return running.promise
    running?.controller.abort()
    if (this.cache.get(provider)?.stamp !== stamp) this.cache.delete(provider)
    const controller = new AbortController()
    const promise = this.perform(provider, query, stamp, controller).finally(() => {
      if (this.active.get(provider)?.controller === controller) this.active.delete(provider)
    }).then(() => {
      if (this.closing) throw new QueryFailure('cancelled')
      return this.catalog()
    })
    this.active.set(provider, { stamp, controller, promise })
    return promise
  }
  /** 取消进行中的查询，不删除最近成功值。
   * @param request 供应商路由。
   * @returns 是否存在可取消请求。
   */
  @Remote('cancel')
  cancel(request: { provider: string }): boolean {
    const active = this.active.get(request.provider)
    active?.controller.abort()
    return active !== undefined
  }
  private async perform(provider: string, query: BalanceQuery, stamp: string, controller: AbortController): Promise<void> {
    const attempt = { timedOut: false }
    const timer = setTimeout(() => { attempt.timedOut = true; controller.abort() }, this.config.timeoutMs)
    let values: BalanceValue[] | undefined
    let failure: QueryFailure | undefined
    try {
      const secret = await untilAbort(this.ctx.credentials.resolve(credentialRef(query.credentialRef)), controller.signal)
      if (secret === undefined) throw new QueryFailure('missing-credential')
      controller.signal.throwIfAborted()
      const response = await fetch(query.endpoint, { method: 'GET', headers: { Authorization: `Bearer ${secret.value}` }, redirect: 'error', signal: controller.signal })
      if (!response.ok) { await response.body?.cancel(); throw new QueryFailure('http', response.status) }
      const body = await readJson(response, this.config.maxResponseBytes)
      controller.signal.throwIfAborted()
      try { values = parseBalanceValues(query.adapter, body) } catch (_error) { throw new QueryFailure('invalid-response') }
    } catch (error) {
      failure = controller.signal.aborted ? new QueryFailure(attempt.timedOut ? 'timeout' : 'cancelled') :
        error instanceof QueryFailure ? error : new QueryFailure('network')
    } finally { clearTimeout(timer) }
    if (this.closing || failure?.code === 'cancelled' || JSON.stringify(this.queryOf(provider)) !== stamp) return
    const old = this.cache.get(provider)
    this.cache.set(provider, { stamp, values: values ?? old?.values ?? [],
      updatedAt: values === undefined ? old?.updatedAt ?? null : Date.now(),
      checkedAt: Date.now(), error: failure?.code ?? null, httpStatus: failure?.httpStatus ?? null })
  }
}
export default AtlasBalances
