/** 查询条件、取消和游标只由统一控制器维护。 */
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { SessionMessageSearchRequest, SessionMessageSearchPage, SessionSearchCursor } from '@deepseek-ai/dsh-session-query/types'
import { MessageSearchController } from '../src/client/message-search.ts'

type Search = (request: SessionMessageSearchRequest, signal: AbortSignal) => Promise<SessionMessageSearchPage>
const item = { sessionId: 'search-session' as SessionId, seq: 4 as SessionSeq, time: 1000, role: 'user' as const, kinds: ['text'] as const, snippet: '请把原图发回来' }
afterEach(() => { vi.useRealTimers() })

it('在统一范围内查询中文并继续消息级游标', async () => {
  const cursor = 'page-two' as SessionSearchCursor
  const search = vi.fn<Search>().mockResolvedValueOnce({ items: [item], nextCursor: cursor })
    .mockResolvedValueOnce({ items: [{ ...item, seq: 8 as SessionSeq }] })
  const controller = new MessageSearchController(search, async () => {})
  try {
    controller.open({ sessionIds: [item.sessionId], label: '微信', query: '原图' })
    await vi.waitFor(() => { expect(controller.source.getSnapshot().items).toHaveLength(1) })
    expect(search.mock.calls[0]?.[0]).toMatchObject({ query: '原图', sessionIds: [item.sessionId], kind: 'all', role: 'all', limit: 20 })
    controller.more()
    await vi.waitFor(() => { expect(controller.source.getSnapshot().items).toHaveLength(2) })
    expect(search.mock.calls[1]?.[0].cursor).toBe(cursor)
  } finally { controller.dispose() }
})

it('条件变化清空旧页，取消迟到结果并防抖关键词', async () => {
  vi.useFakeTimers()
  let finish: ((page: SessionMessageSearchPage) => void) | undefined
  const search = vi.fn<Search>().mockImplementationOnce(() => new Promise<SessionMessageSearchPage>((resolve) => { finish = resolve }))
    .mockResolvedValue({ items: [item] })
  const controller = new MessageSearchController(search, async () => {})
  try {
    controller.open()
    controller.update({ query: '原图' })
    expect(search.mock.calls[0]?.[1].aborted).toBe(true)
    finish?.({ items: [{ ...item, snippet: '旧结果' }] })
    await Promise.resolve()
    expect(controller.source.getSnapshot().items).toEqual([])
    await vi.advanceTimersByTimeAsync(250)
    expect(controller.source.getSnapshot().items).toEqual([item])
    controller.update({ kind: 'image' })
    await Promise.resolve()
    expect(search.mock.lastCall?.[0]).toMatchObject({ kind: 'image', query: '原图' })
    expect(search.mock.lastCall?.[0].cursor).toBeUndefined()
  } finally { controller.dispose() }
})

it.each(['SESSION_QUERY_STALE_CURSOR', 'SESSION_QUERY_INVALID_CURSOR'])(
  '游标失效（%s）保留已读取结果并允许从第一页刷新', async (code) => {
    const search = vi.fn<Search>().mockResolvedValueOnce({ items: [item], nextCursor: 'cursor' as SessionSearchCursor })
      .mockRejectedValueOnce(new Error(code)).mockResolvedValueOnce({ items: [item] })
    const controller = new MessageSearchController(search, async () => {})
    try {
      controller.open()
      await vi.waitFor(() => { expect(controller.source.getSnapshot().items).toHaveLength(1) })
      controller.more()
      await vi.waitFor(() => { expect(controller.source.getSnapshot().error).toBe('stale') })
      expect(controller.source.getSnapshot().items).toEqual([item])
      controller.refresh()
      await vi.waitFor(() => { expect(controller.source.getSnapshot().error).toBeNull() })
      expect(search.mock.lastCall?.[0].cursor).toBeUndefined()
    } finally { controller.dispose() }
  },
)

it('空身份集合不会退回全局，关闭或释放后忽略未完成请求', async () => {
  let finish: ((page: SessionMessageSearchPage) => void) | undefined
  const search = vi.fn<Search>(() => new Promise<SessionMessageSearchPage>((resolve) => { finish = resolve }))
  const controller = new MessageSearchController(search, async () => {})
  controller.open({ sessionIds: [] })
  expect(search.mock.calls[0]?.[0]).toMatchObject({ sessionIds: [] })
  controller.close()
  finish?.({ items: [item] })
  await Promise.resolve()
  expect(controller.source.getSnapshot()).toMatchObject({ open: false, items: [] })
  controller.dispose()
  controller.open()
  expect(search).toHaveBeenCalledOnce()
})

it('无效日期不会提交，打开失败后可重试同一条消息', async () => {
  const search = vi.fn<Search>().mockResolvedValue({ items: [item] })
  const navigate = vi.fn<(hit: typeof item | object, query: string, signal: AbortSignal) => Promise<void>>().mockRejectedValueOnce(new Error('Session unavailable')).mockResolvedValue()
  const controller = new MessageSearchController(search, navigate)
  try {
    controller.open()
    await vi.waitFor(() => { expect(controller.source.getSnapshot().items).toHaveLength(1) })
    await controller.openResult(item)
    expect(controller.source.getSnapshot()).toMatchObject({ open: true, error: 'open', items: [item] })
    controller.update({ period: 'custom', fromDate: '2026-11-30', toDate: '2026-11-01' })
    expect(controller.source.getSnapshot().error).toBe('date')
    expect(search).toHaveBeenCalledOnce()
    controller.open()
    await vi.waitFor(() => { expect(controller.source.getSnapshot().items).toHaveLength(1) })
    navigate.mockRejectedValueOnce(new Error('Session unavailable'))
    await controller.openResult(item)
    await controller.openResult()
    expect(navigate.mock.lastCall?.[0]).toEqual(item)
    expect(controller.source.getSnapshot().open).toBe(false)
  } finally { controller.dispose() }
})

it.each(['7', '30'] as const)('最近 %s 天在翻页时保持同一时间范围，刷新后重新计算', async (period) => {
  vi.useFakeTimers()
  const now = new Date('2026-11-03T12:00:00Z').getTime()
  vi.setSystemTime(now)
  const search = vi.fn<Search>().mockResolvedValue({ items: [item], nextCursor: 'cursor' as SessionSearchCursor })
  const controller = new MessageSearchController(search, async () => {})
  try {
    controller.open()
    await Promise.resolve()
    controller.update({ period })
    await Promise.resolve()
    const from = now - Number(period) * 86400000
    expect(search.mock.lastCall?.[0].from).toBe(from)
    vi.setSystemTime(now + 60000)
    controller.more()
    await Promise.resolve()
    expect(search.mock.lastCall?.[0]).toMatchObject({ from, cursor: 'cursor' })
    controller.refresh()
    await Promise.resolve()
    expect(search.mock.lastCall?.[0].from).toBe(from + 60000)
    expect(search.mock.lastCall?.[0].cursor).toBeUndefined()
  } finally { controller.dispose() }
})
