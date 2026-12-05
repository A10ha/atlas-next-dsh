/** Skill 市场只读取公开来源，下载字节交回原生导入器审阅。 @module */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { CatalogError, CatalogHttp, readCatalogBytes } from './catalog-http.ts'
import type { DiscoveryConfig } from './config.ts'
import type { CatalogSourceState, SkillMarketId, SkillMarketItem, SkillMarketPage } from './types.ts'

const clawItem = z.object({ slug: z.string(), displayName: z.string().optional(), summary: z.string().optional(),
  description: z.string().nullable().optional(), ownerHandle: z.string().optional(),
  owner: z.object({ handle: z.string().optional() }).optional(),
  version: z.string().optional(), latestVersion: z.object({ version: z.string() }).nullable().optional() })
const clawPage = z.object({ items: z.array(clawItem).max(100).optional(), results: z.array(clawItem).max(100).optional(),
  nextCursor: z.string().nullable().optional() })
const clawDetail = z.object({ latestVersion: z.object({ version: z.string().min(1) }) })
const githubRef = z.object({ object: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/u) }) })
const githubTree = z.object({ truncated: z.boolean().optional(),
  tree: z.array(z.object({ path: z.string(), type: z.string(), mode: z.string() })) })
const githubItems = z.array(z.object({ type: z.string(), name: z.string(), path: z.string() })).max(1000)
interface Download { source: 'clawhub' | 'anthropic'; slug: string; version: string; directory: string; item: SkillMarketItem }

/** 目录下载保持原文件，ZIP 由原生导入器解包，GitHub 仅下载选中目录。 */
export type SkillMarketDownload = { sourceUrl: string } & (
  | { kind: 'zip'; bytes: Buffer }
  | { kind: 'files'; files: { path: string; bytes: Buffer; executable: boolean }[] }
)

/** 市场目录与下载身份均由同一实例拥有，实例释放后旧身份不能启动下载。 */
export class SkillMarket {
  private readonly entries = new Map<SkillMarketId, Download>()
  constructor(private readonly http: CatalogHttp, private readonly config: DiscoveryConfig) {}

  /** 释放目录身份，已关闭实例不能复用旧条目。 */
  dispose(): void { this.entries.clear() }

  private remember(value: Download): SkillMarketItem {
    this.entries.delete(value.item.id); this.entries.set(value.item.id, value)
    for (const key of this.entries.keys()) {
      if (this.entries.size <= this.config.maxCacheEntries * this.config.pageSize) break
      this.entries.delete(key)
    }
    return value.item
  }

  private async clawhub(query: string, cursor: string | undefined, signal: AbortSignal, refresh: boolean):
  Promise<{ items: SkillMarketItem[]; cursor: string | null; state: CatalogSourceState }> {
    const url = new URL(`${this.config.clawhubUrl}/api/v1/${query ? 'search' : 'skills'}`)
    url.searchParams.set('limit', String(this.config.pageSize))
    if (query) url.searchParams.set('q', query)
    if (cursor && !query) url.searchParams.set('cursor', cursor)
    const result = await this.http.json(url.href, signal, (value) => { clawPage.parse(value) }, refresh)
    const page = clawPage.parse(result.value)
    const items = (page.items ?? page.results ?? []).map((value) => {
      const owner = value.ownerHandle ?? value.owner?.handle, version = value.latestVersion?.version ?? value.version ?? ''
      const id = brandString<SkillMarketId>(`clawhub:${value.slug}@${version}`)
      const item: SkillMarketItem = { id, source: 'clawhub', name: value.slug, title: value.displayName || value.slug,
        description: value.summary ?? value.description ?? '', version,
        sourceUrl: owner ? `${this.config.clawhubUrl}/${encodeURIComponent(owner)}/${encodeURIComponent(value.slug)}`
          : `${this.config.clawhubUrl}/api/v1/skills/${encodeURIComponent(value.slug)}` }
      return this.remember({ source: 'clawhub', slug: value.slug, version, directory: '', item })
    })
    return { items, cursor: query ? null : page.nextCursor ?? null, state: { source: 'clawhub', ...result.state } }
  }

  private async anthropic(query: string, signal: AbortSignal, refresh: boolean):
  Promise<{ items: SkillMarketItem[]; state: CatalogSourceState }> {
    const ref = await this.http.json(`${this.config.anthropicApiUrl}/git/ref/heads/main`, signal, (value) => { githubRef.parse(value) }, refresh)
    const sha = githubRef.parse(ref.value).object.sha
    const listing = await this.http.json(`${this.config.anthropicApiUrl}/contents/skills?ref=${sha}`, signal, (value) => { githubItems.parse(value) }, refresh)
    const items = githubItems.parse(listing.value).filter(value => value.type === 'dir' && value.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
      .map((value) => {
        if (!/^[a-z0-9][a-z0-9_-]*$/iu.test(value.name) || value.path !== `skills/${value.name}`) throw new CatalogError('invalid-response')
        const id = brandString<SkillMarketId>(`anthropic:${value.name}@${sha}`)
        const item: SkillMarketItem = { id, source: 'anthropic', name: value.name, title: value.name, description: '', version: sha.slice(0, 12),
          sourceUrl: `https://github.com/anthropics/skills/tree/${sha}/${value.path}` }
        return this.remember({ source: 'anthropic', slug: value.name, version: sha, directory: value.path, item })
      })
    const state = ref.state.state === 'stale' ? ref.state : listing.state
    return { items, state: { source: 'anthropic', ...state } }
  }

  /**
   * 并行读取两个公开来源，单源失败不会清空另一个来源；缓存命中后仍按当前搜索词过滤。
   * @param request 当前搜索词与明确刷新标记。
   * @param signal 当前操作取消信号。
   * @returns 当前返回窗口，不作为全量目录或安全认证。
   */
  async browse(request: { query: string; cursor?: string; refresh?: boolean }, signal: AbortSignal): Promise<SkillMarketPage> {
    const results = await Promise.allSettled([
      this.clawhub(request.query.trim(), request.cursor, signal, request.refresh ?? false),
      this.anthropic(request.query.trim(), signal, request.refresh ?? false),
    ])
    signal.throwIfAborted()
    const items: SkillMarketItem[] = [], sources: CatalogSourceState[] = []
    const first = results[0]
    const cursor = first.status === 'fulfilled' ? first.value.cursor : null
    for (const [index, result] of results.entries()) {
      if (result.status === 'fulfilled') { items.push(...result.value.items); sources.push(result.value.state); continue }
      const failure = result.reason instanceof CatalogError ? result.reason : new CatalogError('invalid-response')
      sources.push({ source: index === 0 ? 'clawhub' : 'anthropic', state: 'failed', fetchedAt: null,
        error: failure.code === 'unsupported-download' || failure.code === 'expired' ? 'invalid-response' : failure.code, retryAt: failure.retryAt })
    }
    return { items: [...new Map(items.map(item => [item.id, item])).values()], cursor, sources }
  }

  /**
   * 下载本实例目录中选中的固定版本，不接受任意 URL；GitHub 分发描述不当作 ZIP 解包。
   * @param id 用户已观察到的目录身份。
   * @param maxBytes 允许下载的压缩字节数。
   * @param signal 当前操作取消信号。
   * @returns ZIP 字节或固定提交下选中目录的完整文件及原始来源。
   */
  async download(id: SkillMarketId, maxBytes: number, signal: AbortSignal): Promise<SkillMarketDownload> {
    const held = this.entries.get(id)
    if (held === undefined) throw new CatalogError('expired')
    if (held.source === 'anthropic') {
      const tree = await this.http.json(`${this.config.anthropicApiUrl}/git/trees/${held.version}?recursive=1`, signal,
        (value) => { githubTree.parse(value) })
      const data = githubTree.parse(tree.value)
      if (data.truncated) throw new CatalogError('unsupported-download')
      const selected = data.tree.filter(value => value.path.startsWith(`${held.directory}/`) && value.type !== 'tree')
      if (selected.length > this.config.maxSkillFiles || !selected.some(value => value.path === `${held.directory}/SKILL.md`)) throw new CatalogError('unsupported-download')
      const files: { path: string; bytes: Buffer; executable: boolean }[] = []
      let size = 0
      for (const file of selected) {
        const relative = file.path.slice(held.directory.length + 1)
        if (file.type !== 'blob' || !['100644', '100755'].includes(file.mode) || relative === '' || relative.includes('\\')
          || relative.includes(':') || relative.split('/').some(part => part === '..' || part === '.' || part === '')) throw new CatalogError('unsupported-download')
        const response = await this.http.request(`${this.config.githubRawUrl}/${held.version}/${file.path.split('/').map(encodeURIComponent).join('/')}`, signal)
        if (!response.ok) { await response.body?.cancel(); throw new CatalogError('network') }
        const bytes = await readCatalogBytes(response, maxBytes - size)
        size += bytes.byteLength
        files.push({ path: relative, bytes, executable: file.mode === '100755' })
      }
      return { kind: 'files', files, sourceUrl: held.item.sourceUrl }
    }
    let version = held.version
    if (!version) {
      const detail = await this.http.json(`${this.config.clawhubUrl}/api/v1/skills/${encodeURIComponent(held.slug)}`, signal,
        (value) => { clawDetail.parse(value) })
      version = clawDetail.parse(detail.value).latestVersion.version
    }
    const url = `${this.config.clawhubUrl}/api/v1/download?slug=${encodeURIComponent(held.slug)}&version=${encodeURIComponent(version)}`
    const response = await this.http.request(url, signal, { accept: 'application/zip' })
    if (!response.ok) { await response.body?.cancel(); throw new CatalogError(response.status === 429 ? 'rate-limited' : 'network') }
    if (response.headers.get('content-type')?.includes('json')) { await response.body?.cancel(); throw new CatalogError('unsupported-download') }
    const bytes = await readCatalogBytes(response, maxBytes)
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new CatalogError('unsupported-download')
    return { kind: 'zip', bytes, sourceUrl: held.item.sourceUrl }
  }
}
