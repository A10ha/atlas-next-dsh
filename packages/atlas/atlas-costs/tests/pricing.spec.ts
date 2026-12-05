/** 公共定价、汇率、手动优先及取消使用同一原子文档验证。 */
import { afterEach, expect, it, vi } from 'vitest'
import type { CostLedger, PriceVersion } from '../src/types.ts'
import { emptyPricing, parseCatalog, parseExchange, PricingSync, referencePrices } from '../src/pricing.ts'

const catalog = { public: { name: 'Public provider', models: { chat: { name: 'Chat', cost: { input: 1, output: 4, cache_read: 0.1 } } } } }
const binding = { provider: 'local', model: 'chat', catalogProvider: 'public', catalogModel: 'chat' }
const config = { pricingCatalogUrl: 'https://catalog.example/api.json', pricingExchangeUrl: 'https://fx.example/USD/CNY',
  pricingSyncIntervalMs: 60000, pricingTimeoutMs: 10000, pricingMaxResponseBytes: 1024 * 1024 }
const manual: PriceVersion = { provider: 'local', model: 'chat', currency: 'USD', inputMicroPerMillion: 1, outputMicroPerMillion: 2,
  cacheReadMicroPerMillion: 3, cacheWriteMicroPerMillion: 4, version: 1, createdAt: 1 }
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
function harness(initial: CostLedger = { prices: [], budgets: [], attempts: [] }, targets = [{ provider: 'local', model: 'chat' }]) {
  let ledger = initial
  let exchange = true
  const fetcher = vi.fn<typeof fetch>(async input => new Response(JSON.stringify((typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).includes('catalog.example') ? catalog :
    exchange ? { base: 'USD', quote: 'CNY', date: '2026-11-06', rate: 7 } : { base: 'CNY', quote: 'USD', date: '2026-11-06', rate: 1 / 7 })))
  const changed = vi.fn()
  const service = new PricingSync(config, { read: () => ledger, update: async (change) => { ledger = change(ledger); return ledger },
    targets: async () => targets, changed }, fetcher)
  return { service, fetcher, changed, read: () => ledger, write: (value: CostLedger) => { ledger = value },
    badExchange: () => { exchange = false } }
}
it('keeps absent cache prices unknown and rejects malformed or reverse currency quotes', () => {
  expect(parseCatalog(catalog)[0]).toMatchObject({ input: 1, output: 4, cacheRead: 0.1, cacheWrite: null })
  expect(() => parseCatalog({ public: { name: 'Public', models: { chat: { name: 'Chat', cost: { input: -1, output: 0 } } } } })).toThrow()
  expect(() => parseExchange({ base: 'CNY', quote: 'USD', date: '2026-11-06', rate: 7 })).toThrow()
  expect(() => parseExchange({ base: 'USD', quote: 'CNY', date: '2026-11-06', rate: 0 })).toThrow()
})
it('converts once, retains manual history, and gives a newer manual edit priority over a saved binding', async () => {
  const ui = harness({ prices: [manual], budgets: [], attempts: [] })
  try {
    expect((await ui.service.sync()).state.protectedManual).toBe(1)
    expect(referencePrices(ui.read())).toEqual([manual])
    const imported = await ui.service.sync(binding)
    expect(imported.state.prices[0]).toMatchObject({ currency: 'CNY', inputMicroPerMillion: 7000000, outputMicroPerMillion: 28000000,
      source: { usdToCny: 7, exchangeDate: '2026-11-06', missing: ['cacheWrite'] }, version: 1 })
    expect(ui.read().prices).toEqual([manual])
    expect(referencePrices(ui.read())[0]?.source).toBeDefined()
    await ui.service.sync()
    expect(ui.read().pricing?.prices[0]?.version).toBe(1)
    const newer = { ...manual, version: 2, createdAt: 2 }
    ui.write({ ...ui.read(), prices: [manual, newer] })
    await ui.service.sync()
    expect(referencePrices(ui.read())).toEqual([manual, newer])
  } finally { await ui.service.close() }
})
it('keeps last prices and rate intact when exchange validation fails', async () => {
  const ui = harness()
  try {
    await ui.service.sync(binding)
    const previous = ui.read()
    ui.badExchange()
    expect((await ui.service.sync()).failure).toBe('exchange')
    expect(ui.read()).toBe(previous)
  } finally { await ui.service.close() }
})
it('does not select between different providers offering the same model id', async () => {
  const ui = harness()
  ui.fetcher.mockImplementation(async input => new Response(JSON.stringify((typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).includes('catalog.example') ?
    { ...catalog, second: { name: 'Second', models: catalog.public.models } } : { base: 'USD', quote: 'CNY', date: '2026-11-06', rate: 7 })))
  try {
    const state = await ui.service.sync()
    expect(state.state.unmatched).toEqual([{ provider: 'local', model: 'chat' }])
    expect(state.state.prices).toEqual([])
  } finally { await ui.service.close() }
})
it('uses the official DeepSeek reference for a custom route while preserving exact routes and explicit selections', async () => {
  const model = 'deepseek-flash'
  const ui = harness(undefined, ['company', '302ai'].map(provider => ({ provider, model })))
  const entry = (input: number) => ({ name: 'Flash', cost: { input, output: 1 } })
  const published = { '302ai': { name: 'Relay', models: { [model]: entry(2) } }, deepseek: { name: 'DeepSeek', models: { [model]: entry(1) } } }
  ui.fetcher.mockImplementation(async url => Response.json(url === config.pricingCatalogUrl ? published :
    { base: 'USD', quote: 'CNY', date: '2026-11-06', rate: 7 }))
  try {
    const synced = (await ui.service.sync()).state
    expect(synced.matched).toBe(2)
    expect(synced.prices.map(row => [row.provider, row.source.provider, row.inputMicroPerMillion])).toEqual([
      ['company', 'deepseek', 7000000], ['302ai', '302ai', 14000000],
    ])
    const selected = await ui.service.sync({ provider: 'company', model, catalogProvider: '302ai', catalogModel: model })
    expect(selected.state.prices.find(row => row.provider === 'company')?.source.provider).toBe('302ai')
  } finally { await ui.service.close() }
})
it('does not publish a late response after cancellation and rejects a binding while another sync is running', async () => {
  const ui = harness()
  const held = Promise.withResolvers<Response>()
  ui.fetcher.mockReturnValueOnce(held.promise)
  const pending = ui.service.sync()
  await vi.waitFor(() => { expect(ui.fetcher).toHaveBeenCalledTimes(1) })
  expect((await ui.service.sync(binding)).failure).toBe('busy')
  const cancelled = ui.service.cancel()
  held.resolve(new Response(JSON.stringify(catalog)))
  await pending
  expect((await cancelled).failure).toBe('cancelled')
  expect(ui.read().pricing).toBeUndefined()
  await ui.service.close()
})
it('runs the saved automatic preference on startup and at its interval, then disposes its timer', async () => {
  vi.useFakeTimers()
  const ui = harness({ prices: [], budgets: [], attempts: [], pricing: { ...emptyPricing, automatic: true } })
  try {
    ui.service.start()
    await ui.service.sync()
    expect(ui.fetcher).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(config.pricingSyncIntervalMs)
    expect(ui.fetcher).toHaveBeenCalledTimes(4)
    await ui.service.automatic(false)
    await vi.advanceTimersByTimeAsync(config.pricingSyncIntervalMs)
    expect(ui.fetcher).toHaveBeenCalledTimes(4)
  } finally { await ui.service.close() }
  expect(vi.getTimerCount()).toBe(0)
})
