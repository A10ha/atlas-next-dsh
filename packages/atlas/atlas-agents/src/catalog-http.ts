/** 公开目录请求拥有实例内有界缓存、条件请求、限流状态和可取消读取。 @module */
import type { DiscoveryConfig } from './config.ts'
import type { CatalogSourceState } from './types.ts'

type Failure = NonNullable<CatalogSourceState['error']>
/** 目录读取失败只携带机器分类，不携带响应正文或凭据。 */
export class CatalogError extends Error {
  constructor(readonly code: Failure | 'unsupported-download' | 'expired', readonly retryAt: number | null = null) { super(code) }
}
/** 已观察到的 JSON 与它自身的读取状态。 */
export interface CatalogResponse { value: unknown; state: Omit<CatalogSourceState, 'source'> }
interface CacheEntry { value: unknown; etag: string | null; at: number; retryAt: number | null }

/**
 * 公开目录地址只接受 HTTPS，本机无鉴权 HTTP 仅供明确配置的本地服务。
 * @param raw 配置或上游提供的地址。
 * @returns 已验证的 URL。
 */
export function publicCatalogUrl(raw: string): URL {
  const url = new URL(raw)
  if (url.username || url.password || url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) {
    throw new Error('Catalog URLs require HTTPS without embedded credentials')
  }
  return url
}

/**
 * 在流式读取时约束字节，声明长度不能替代实际长度检查。
 * @param response 当前请求的响应。
 * @param maxBytes 允许读取的累计字节数。
 * @returns 完整且未超过上限的响应字节。
 */
export async function readCatalogBytes(response: Response, maxBytes: number): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > maxBytes) { await response.body?.cancel(); throw new CatalogError('too-large') }
  if (response.body === null) return Buffer.alloc(0)
  const reader = response.body.getReader(), chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > maxBytes) { await reader.cancel(); throw new CatalogError('too-large') }
      chunks.push(next.value)
    }
    return Buffer.concat(chunks, size)
  } finally { reader.releaseLock() }
}

/** 实例释放时中止请求，缓存只包含公开目录元数据，不持久化另一份资源注册表。 */
export class CatalogHttp {
  private readonly cache = new Map<string, CacheEntry>()
  private readonly failures = new Map<string, CatalogError>()
  private readonly stop = new AbortController()
  constructor(private readonly config: DiscoveryConfig) {}

  /** 释放请求与实例缓存。 */
  dispose(): void { this.stop.abort(); this.cache.clear(); this.failures.clear() }

  /**
   * 下载明确地址，不携带环境令牌或 Cookie；重定向不隐式跟随。
   * @param raw 配置的公开地址。
   * @param signal 当前操作的取消信号。
   * @param headers 当前目录的协商请求头。
   * @returns 状态由调用方明确处理的响应。
   */
  async request(raw: string, signal: AbortSignal, headers: Record<string, string> = {}): Promise<Response> {
    const url = publicCatalogUrl(raw)
    try {
      return await fetch(url, { headers: { accept: 'application/json', ...headers }, redirect: 'error',
        signal: AbortSignal.any([signal, this.stop.signal, AbortSignal.timeout(this.config.requestTimeoutMs)]) })
    } catch (error) {
      if (signal.aborted || this.stop.signal.aborted) throw error
      throw new CatalogError('network')
    }
  }

  /**
   * 复用同一 URL 的公开 JSON；断网时保留旧结果并明确标为过期。
   * @param url 目录 URL，包含查询与游标。
   * @param signal 当前操作取消信号。
   * @param validate 当前来源的响应字段校验，失败不会替换旧缓存。
   * @param refresh 是否绕过新鲜度缓存，条件请求仍可返回 304。
   * @returns JSON 和独立读取状态。
   */
  async json(url: string, signal: AbortSignal, validate: (value: unknown) => void, refresh = false): Promise<CatalogResponse> {
    this.stop.signal.throwIfAborted(); signal.throwIfAborted()
    const held = this.cache.get(url), now = Date.now()
    const snapshot = (state: CatalogSourceState['state'], error: Failure | null = null): CatalogResponse => ({
      value: held?.value, state: { state, error, fetchedAt: held?.at ?? null, retryAt: held?.retryAt ?? null },
    })
    const previousFailure = this.failures.get(url)
    if (previousFailure?.retryAt !== null && previousFailure?.retryAt !== undefined && previousFailure.retryAt > now) {
      if (held === undefined) throw previousFailure
      return snapshot('stale', 'rate-limited')
    }
    if (held?.retryAt !== null && held?.retryAt !== undefined && held.retryAt > now) return snapshot('stale', 'rate-limited')
    if (!refresh && held !== undefined && now - held.at < this.config.cacheTtlMs) return snapshot('cached')
    try {
      const response = await this.request(url, signal, held?.etag ? { 'if-none-match': held.etag } : {})
      if (response.status === 304 && held !== undefined) {
        await response.body?.cancel()
        this.stop.signal.throwIfAborted(); signal.throwIfAborted()
        held.at = now; held.retryAt = null
        return snapshot('cached')
      }
      if (!response.ok) {
        const wait = response.headers.get('retry-after')
        const delay = wait === null ? NaN : Number(wait)
        const retryAt = response.status === 429 ? Number.isFinite(delay) ? now + Math.max(0, delay) * 1000
          : Math.max(now, Date.parse(wait ?? '') || now + this.config.cacheTtlMs) : null
        await response.body?.cancel()
        throw new CatalogError(response.status === 429 ? 'rate-limited' : 'network', retryAt)
      }
      const bytes = await readCatalogBytes(response, this.config.maxResponseBytes)
      let value: unknown
      try { value = JSON.parse(bytes.toString('utf8')) }
      catch (_error) { throw new CatalogError('invalid-response') }
      this.stop.signal.throwIfAborted(); signal.throwIfAborted()
      validate(value)
      this.failures.delete(url)
      this.cache.delete(url)
      this.cache.set(url, { value, at: now, etag: response.headers.get('etag'), retryAt: null })
      for (const key of this.cache.keys()) {
        if (this.cache.size <= this.config.maxCacheEntries) break
        this.cache.delete(key)
      }
      return { value, state: { state: 'ready', error: null, fetchedAt: now, retryAt: null } }
    } catch (error) {
      if (signal.aborted || this.stop.signal.aborted) throw error
      const failure = error instanceof CatalogError ? error : new CatalogError('invalid-response')
      this.failures.set(url, failure)
      for (const key of this.failures.keys()) {
        if (this.failures.size <= this.config.maxCacheEntries) break
        this.failures.delete(key)
      }
      if (held === undefined) throw failure
      held.retryAt = failure.retryAt
      return snapshot('stale', failure.code === 'too-large' || failure.code === 'network' || failure.code === 'rate-limited' ? failure.code : 'invalid-response')
    }
  }
}
