/** 真实设置、凭据与 Remote 组合中的模型管理和向量连接测试。 */
import { createServer } from 'node:http'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-atlas-memory'
import type {} from '@deepseek-ai/dsh-atlas-costs'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, seedSession, watchConsole } from './scaffold.ts'
import { createChatScrollFixture } from './chat-scroll-fixture.ts'
import { newEnglishPage, pinBrowserClock, WEB_FIXTURE_TIME } from './support.ts'

it('selects a newly added provider model for memory learning and retains the choice after reload', async () => {
  const scaffold = await launchWebScaffold({ deepSeekMissingCredential: true, profile: { packages: [{
    dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true,
  }] } })
  try {
    await scaffold.ctx.settings.update('locale', { preference: 'zh' })
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      const console = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      const library = page.getByRole('region', { name: '记忆库', exact: true })
      const settings = page.getByRole('dialog', { name: '设置', exact: true })
      const preferences = settings.getByRole('region', { name: '记忆偏好', exact: true })
      const models = preferences.getByRole('combobox', { name: '学习模型', exact: true })
      await page.getByRole('button', { name: '记忆库', exact: true }).click()
      await library.getByRole('button', { name: '记忆偏好', exact: true }).click()
      await preferences.getByText('检索维护与语义准备', { exact: true }).click()
      await preferences.getByRole('region', { name: '准备语义检索' }).getByRole('button', { name: '打开模型设置' }).click()
      await settings.getByRole('button', { name: '添加模型提供商' }).click()
      await settings.getByRole('tab', { name: '自定义模型 API' }).click()
      const custom = settings.getByRole('tabpanel', { name: '自定义模型 API' })
      await custom.getByLabel('Provider ID').fill('workshop')
      await custom.getByLabel('显示名称', { exact: true }).fill('测试连接')
      await custom.getByLabel('API 地址').fill('https://workshop.example/v1')
      await custom.getByRole('button', { name: '添加模型', exact: true }).click()
      await custom.getByLabel('模型 ID 1').fill('workshop-flash')
      await custom.getByRole('button', { name: '创建提供商', exact: true }).click()
      await settings.getByRole('button', { name: '编辑 测试连接 (workshop)' }).waitFor()
      await settings.getByRole('searchbox', { name: '搜索供应商' }).fill('workshop-flash')
      await settings.getByText('https://workshop.example/v1', { exact: true }).waitFor()
      const directory = fileURLToPath(new URL('../../../.artifacts/', import.meta.url))
      await mkdir(directory, { recursive: true })
      await page.screenshot({ path: join(directory, 'memory-provider-search-zh.png') })
      await settings.getByRole('button', { name: '记忆偏好', exact: true }).click()
      await preferences.getByText('学习模型与高级选项', { exact: true }).click()
      await models.click()
      await page.getByRole('option', { name: /workshop-flash/i }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().governance.learning.model).toEqual({
        kind: 'specific', provider: 'workshop', model: 'workshop-flash',
      })
      await page.reload()
      await page.getByRole('button', { name: '记忆库', exact: true }).click()
      await library.getByRole('button', { name: '记忆偏好', exact: true }).click()
      await preferences.getByText('学习模型与高级选项', { exact: true }).click()
      await expect.poll(() => models.innerText()).toContain('workshop-flash')
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 844 })
        await models.scrollIntoViewIfNeeded()
        expect(await preferences.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
        await page.screenshot({ path: join(directory, `memory-model-settings-zh-${width}.png`) })
      }
      expect(console.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await scaffold.close() }
}, 90000)

it('manages providers, tests an independent embedding connection, and offers standalone usage statistics and reference pricing', async () => {
  const requests: unknown[] = []
  let failExchange = false
  const pricingRequests: string[] = []
  const server = createServer((request, response) => {
    if (request.method === 'GET') {
      pricingRequests.push(request.url ?? '')
      response.setHeader('content-type', 'application/json')
      if (request.url === '/fx') {
        response.statusCode = failExchange ? 503 : 200
        response.end(JSON.stringify({ base: 'USD', quote: 'CNY', date: '2026-01-15', rate: 7 }))
      } else response.end(JSON.stringify({
        public: { name: 'Public provider', models: { 'chat-public': { name: 'Public chat', cost: { input: 1, output: 4, cache_read: 0.1, cache_write: 2 } } } },
        archive: { name: 'Archive provider', models: { 'chat-archive': { name: 'Archive chat', cost: { input: 2, output: 6, cache_read: 0.2, cache_write: 1 } } } },
      }))
      return
    }
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    request.on('end', () => {
      requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }))
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('受控向量服务未启动')
  const overlayRoot = await mkdtemp(join(tmpdir(), 'atlas-pricing-web-'))
  try {
    const overlay = join(overlayRoot, 'pricing.yml')
    await writeFile(overlay, `- id: atlas-costs
  config: ${JSON.stringify({ mode: 'monitor', pricingCatalogUrl: `http://127.0.0.1:${address.port}/models`, pricingExchangeUrl: `http://127.0.0.1:${address.port}/fx` })}
`)
    const scaffold = await launchWebScaffold({ extraOverlayPath: overlay, deepSeekMissingCredential: true, profile: { packages: [{
      dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true,
    }] } })
    try {
      await scaffold.ctx.settings.mutate('llm-pi-ai', [{ op: 'set', path: ['providers', 'synthetic'], value: {
        displayName: 'Synthetic provider', api: 'openai-completions', baseURL: 'https://synthetic.example/v1', models: [{ id: 'chat-synthetic', name: 'Synthetic chat' }],
      } }])
      for (let model = 0; model < 2; model++) {
        const createdAt = WEB_FIXTURE_TIME - 6 * 86400000 - 3600000
        const handle = await scaffold.ctx.sessionPersistence.create({ version: SESSION_FORMAT_VERSION,
          id: SessionId(`atlas-chart-${model}`), createdAt, cwd: scaffold.workspaceCwd, isSeeded: false })
        try {
          const events: SessionEvent[] = []
          const append = (event: SessionEvent): void => { events.push(event) }
          for (let day = 0; day < 7; day++) {
            const time = createdAt + day * 86400000 + 1000
            const turn = day + 1
            append({ type: 'turn/start', seq: SessionSeq(events.length), time, data: { turn } })
            append({ type: 'step/start', seq: SessionSeq(events.length), time: time + 1, data: { turn, step: 1 } })
            if (day === 0) append({ type: 'request/header', seq: SessionSeq(events.length), time: time + 2,
              data: { reason: 'initial', header: { config: { provider: model === 0 ? 'synthetic' : 'archive',
                model: model === 0 ? 'chat-synthetic' : 'chat-archive' } } } })
            append({ type: 'assistant/attempt', seq: SessionSeq(events.length), time: time + 3,
              data: { turn, step: 1, stream: model === 1 && day === 0 ? [] : [{ type: 'chunk', time: time + 3, chunk: { type: 'usage', usage: {
                inputTokens: (model + 1) * (day + 1) * 1000, outputTokens: (day + 1) * 250,
                cacheReadTokens: 1200 + day * 100, cacheWriteTokens: model * 200,
              } } }] } })
            append({ type: 'step/end', seq: SessionSeq(events.length), time: time + 4, data: { turn, step: 1 } })
            append({ type: 'turn/end', seq: SessionSeq(events.length), time: time + 5, data: { turn, reason: { kind: 'completed' } } })
          }
          await handle.append(events)
        } finally { await handle.close() }
      }
      const usage = await scaffold.ctx.atlasCosts.usage(
        { since: null, until: WEB_FIXTURE_TIME + 1, utcOffsetMinutes: 480 }, new AbortController().signal)
      expect(usage).toMatchObject({ totals: { calls: 14, unknownCalls: 1 }, failedSessions: 0, truncated: false })
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        await pinBrowserClock(page)
        const console = watchConsole(page)
        await page.addInitScript(() => {
          localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: 'atlas-chart-0' }))
        })
        await page.goto(scaffold.authenticatedUrl)
        await page.locator('[data-composer-input]').first().waitFor()
        await page.getByRole('button', { name: 'Memory library', exact: true }).click()
        const library = page.getByRole('region', { name: 'Memory library', exact: true })
        await library.getByRole('button', { name: 'Memory preferences', exact: true }).click()
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        const preferences = settings.getByRole('region', { name: 'Memory preferences', exact: true })
        const recall = preferences.getByRole('checkbox', { name: 'Recall confirmed memory', exact: true })
        await expect.poll(() => recall.isChecked()).toBe(true)
        await recall.click()
        await expect.poll(() => scaffold.ctx.atlasMemory.catalog().controls.recall).toBe(false)
        await expect.poll(() => recall.isChecked()).toBe(false)
        await recall.click()
        await expect.poll(() => scaffold.ctx.atlasMemory.catalog().controls.recall).toBe(true)
        await expect.poll(() => recall.isChecked()).toBe(true)
        await preferences.getByText('Search maintenance and semantic preparation', { exact: true }).click()
        await preferences.getByRole('region', { name: 'Prepare semantic search' }).getByRole('button', { name: 'Open model settings' }).click()
        expect(await settings.getByRole('button', { name: 'Edit DeepSeek (deepseek-official)', exact: true }).count()).toBe(0)
        const providerSearch = settings.getByRole('searchbox', { name: 'Search providers' })
        await providerSearch.fill('CHAT-SYNTHETIC')
        await settings.getByText('https://synthetic.example/v1', { exact: true }).waitFor()
        await providerSearch.fill('Synthetic chat')
        await settings.getByText('https://synthetic.example/v1', { exact: true }).waitFor()
        expect(await settings.getByText('Models: 1', { exact: true }).count()).toBe(1)
        await settings.getByRole('button', { name: 'Edit Synthetic provider (synthetic)', exact: true }).click()
        await settings.getByRole('textbox', { name: 'Base URL', exact: true }).waitFor()
        await settings.getByRole('button', { name: 'Cancel', exact: true }).click()
        await settings.getByRole('searchbox', { name: 'Search providers' }).fill('')
        const embedding = settings.getByRole('region', { name: 'Memory embeddings', exact: true })
        await embedding.getByRole('button', { name: 'Configure', exact: true }).click()
        await embedding.getByRole('textbox', { name: 'Embedding endpoint', exact: true }).fill(`http://127.0.0.1:${address.port}/v1/embeddings`)
        await embedding.getByRole('textbox', { name: 'Embedding model ID', exact: true }).fill('synthetic-embedding')
        expect(await embedding.getByRole('button', { name: 'Test connection', exact: true }).isDisabled()).toBe(true)
        await embedding.getByRole('button', { name: 'Save', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasMemory.embeddingStatus().value.model).toBe('synthetic-embedding')
        expect(requests).toHaveLength(0)
        await embedding.getByRole('button', { name: 'Test connection', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasMemory.embeddingStatus().dimensions).toBe(2)
        expect(requests).toEqual([{ model: 'synthetic-embedding', input: ['Atlas embedding connection test'], encoding_format: 'float' }])
        expect(scaffold.ctx.atlasMemory.embeddingStatus().value.enabled).toBe(false)
        expect(await settings.getByRole('button', { name: 'Save budget', exact: true }).count()).toBe(0)
        expect(await settings.getByRole('button', { name: 'Add price revision', exact: true }).count()).toBe(0)
        await embedding.getByRole('button', { name: 'Collapse', exact: true }).click()
        expect(await embedding.getByText('synthetic-embedding', { exact: true }).isVisible()).toBe(true)
        await embedding.getByText('Last embedding request succeeded', { exact: true }).waitFor()
        expect(await settings.getByRole('region', { name: 'Usage statistics', exact: true }).count()).toBe(0)
        await settings.getByRole('button', { name: 'Usage statistics', exact: true }).click()
        const monitor = settings.getByRole('region', { name: 'Usage statistics', exact: true })
        const heatmap = monitor.getByRole('table', { name: 'Token heatmap' })
        await expect.poll(() => heatmap.getByRole('rowheader').count()).toBe(2)
        expect(await heatmap.getByRole('button').count()).toBe(14)
        expect(await heatmap.locator('button[data-heat="4"]').count()).toBeGreaterThan(0)
        await monitor.getByRole('combobox', { name: 'Usage period' }).click()
        await page.getByRole('option', { name: 'Today', exact: true }).click()
        await expect.poll(() => monitor.getByText('Hourly', { exact: true }).count()).toBe(1)
        await monitor.getByRole('combobox', { name: 'Usage period' }).click()
        await page.getByRole('option', { name: 'Last 7 days', exact: true }).click()
        await expect.poll(() => monitor.getByText('Daily', { exact: true }).count()).toBe(1)
        await compareOrRefreshGolden(fileURLToPath(new URL('./expected/atlas-model-settings/overview.expected.md', import.meta.url)),
          await captureStableAria(page, '[data-shortcut-modal="settings"]', scaffold.workspaceCwd), scaffold.mode)
        const reading = page.getByRole('status').filter({ hasText: 'Tokens' })
        const firstCell = heatmap.getByRole('button').first()
        expect(await firstCell.getAttribute('aria-label')).toMatch(/0 tokens$/)
        expect(await firstCell.getAttribute('data-partial')).toBeNull()
        for (const width of [1680, 783, 577, 390]) {
          await page.setViewportSize({ width, height: 779 })
          await firstCell.click()
          await reading.waitFor()
          expect(await heatmap.evaluate(table => [table, table.parentElement!].every(element =>
            getComputedStyle(element).outlineStyle === 'none' && getComputedStyle(element).boxShadow === 'none'))).toBe(true)
          expect(await reading.evaluate(el => el.getBoundingClientRect().right <= innerWidth)).toBe(true)
        }
        await firstCell.focus()
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press('ArrowDown')
        expect(await reading.innerText()).toContain('synthetic / chat-synthetic')
        await page.keyboard.press('Escape')
        expect(await settings.isVisible()).toBe(true)
        await expect.poll(() => reading.count()).toBe(0)
        await page.setViewportSize({ width: 1680, height: 1000 })
        await monitor.getByRole('combobox', { name: 'Usage period' }).click()
        await page.getByRole('option', { name: 'Custom dates', exact: true }).click()
        const dates = monitor.getByRole('form', { name: 'Custom usage dates' })
        await dates.getByLabel('From', { exact: true }).fill('2026-01-13')
        await dates.getByLabel('To', { exact: true }).fill('2026-01-12')
        expect(await dates.getByRole('button', { name: 'Apply', exact: true }).isDisabled()).toBe(true)
        await dates.getByLabel('To', { exact: true }).fill('2026-01-14')
        await dates.getByRole('button', { name: 'Apply', exact: true }).click()
        await expect.poll(() => monitor.getByText('Calls', { exact: true }).locator('..').locator('strong').innerText()).toBe('4')
        const tokenDetails = monitor.getByRole('tabpanel').locator('tbody details').first()
        await tokenDetails.locator('summary').click()
        expect(await tokenDetails.getByText('Cache read', { exact: true }).isVisible()).toBe(true)
        await monitor.getByRole('tab', { name: 'Models', exact: true }).click()
        expect(await monitor.getByRole('tabpanel').getByRole('cell', { name: 'chat-synthetic synthetic', exact: true }).count()).toBe(1)
        await monitor.getByRole('tab', { name: 'Pricing', exact: true }).click()
        await compareOrRefreshGolden(fileURLToPath(new URL('./expected/atlas-model-settings/pricing-controls.expected.md', import.meta.url)),
          await captureStableAria(page, 'section[aria-label="models.dev pricing sync"]', scaffold.workspaceCwd), scaffold.mode)
        await monitor.getByRole('article').filter({ hasText: 'chat-synthetic' }).getByRole('button', { name: 'Edit pricing' }).click()
        const pricing = monitor.getByRole('form', { name: 'Edit pricing' })
        await pricing.getByLabel('Input', { exact: true }).fill('1')
        await pricing.getByLabel('Output', { exact: true }).fill('4')
        await pricing.getByLabel('Cache read', { exact: true }).fill('0.1')
        await pricing.getByLabel('Cache write', { exact: true }).fill('2')
        await pricing.getByRole('button', { name: 'Save', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasCosts.catalog().prices.length).toBe(1)
        await expect.poll(() => pricing.count()).toBe(0)
        await monitor.getByRole('button', { name: 'Sync now', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasCosts.catalog().pricing?.matched).toBe(1)
        expect(scaffold.ctx.atlasCosts.catalog().pricing?.protectedManual).toBe(1)
        const sourceRow = monitor.getByRole('article').filter({ hasText: 'chat-synthetic' })
        await sourceRow.getByRole('button', { name: 'Choose price source', exact: true }).click()
        const sourceForm = monitor.getByRole('form', { name: 'Choose price source', exact: true })
        await sourceForm.getByRole('button', { name: 'Load models.dev catalog', exact: true }).click()
        await sourceForm.getByRole('combobox', { name: 'Pricing provider', exact: true }).click()
        await page.getByRole('option', { name: 'Public provider', exact: true }).click()
        await sourceForm.getByRole('combobox', { name: 'Pricing model', exact: true }).click()
        await page.getByRole('option', { name: 'Public chat · chat-public', exact: true }).click()
        await sourceForm.getByRole('button', { name: 'Use automatic pricing', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasCosts.catalog().pricing?.prices.length).toBe(2)
        await expect.poll(() => sourceForm.count()).toBe(0)
        expect(scaffold.ctx.atlasCosts.catalog().prices).toHaveLength(1)
        const automatic = monitor.getByRole('switch', { name: 'Sync prices automatically', exact: true })
        await automatic.click()
        await expect.poll(() => scaffold.ctx.atlasCosts.catalog().pricing?.automatic).toBe(true)
        await expect.poll(() => monitor.getByRole('button', { name: 'Sync now', exact: true }).isEnabled()).toBe(true)
        await automatic.click()
        await expect.poll(() => scaffold.ctx.atlasCosts.catalog().pricing?.automatic).toBe(false)
        const savedPricing = scaffold.ctx.atlasCosts.catalog().pricing
        failExchange = true
        await monitor.getByRole('button', { name: 'Sync now', exact: true }).click()
        await monitor.getByRole('alert').filter({ hasText: 'USD/CNY' }).waitFor()
        expect(scaffold.ctx.atlasCosts.catalog().pricing).toEqual(savedPricing)
        failExchange = false
        await monitor.getByRole('button', { name: 'Sync now', exact: true }).click()
        await expect.poll(() => monitor.getByRole('alert').count()).toBe(0)
        expect(pricingRequests).toContain('/models')
        expect(pricingRequests).toContain('/fx')
        await compareOrRefreshGolden(fileURLToPath(new URL('./expected/atlas-model-settings/pricing.expected.md', import.meta.url)),
          await captureStableAria(page, '[role="tabpanel"] > div:has(> article)', scaffold.workspaceCwd), scaffold.mode)
        for (const width of [1280, 390]) {
          await page.setViewportSize({ width, height: 844 })
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
          expect(await sourceRow.evaluate(card => card.scrollWidth === card.clientWidth)).toBe(true)
          await monitor.getByRole('button', { name: 'Sync now', exact: true }).scrollIntoViewIfNeeded()
          if (process.env.ATLAS_UI_EVIDENCE === '1') await page.screenshot({ path: fileURLToPath(new URL(`../../../atlas/evidence/usage-heatmap-20261109-pricing-${width}.png`, import.meta.url)) })
        }
        await page.setViewportSize({ width: 1680, height: 1000 })
        await monitor.getByRole('tab', { name: 'Request logs', exact: true }).click()
        expect(await monitor.getByRole('tabpanel').getByRole('table').getByText('CNY', { exact: true }).count()).toBeGreaterThan(0)
        await monitor.getByRole('combobox', { name: 'Usage period' }).click()
        await page.getByRole('option', { name: 'Last 7 days', exact: true }).click()
        await expect.poll(() => monitor.getByText('Daily', { exact: true }).count()).toBe(1)
        const firstModel = monitor.locator('[data-usage-model]').first()
        await firstModel.hover()
        await reading.waitFor()
        expect(await reading.innerText()).toContain('archive / chat-archive')
        expect(await reading.innerText()).not.toContain('chat-synthetic')
        await page.getByText('Pricing sync finished', { exact: true }).waitFor({ state: 'hidden' })
        if (process.env.ATLAS_UI_EVIDENCE === '1') await page.screenshot({ path: fileURLToPath(new URL('../../../atlas/evidence/usage-heatmap-20261109-hover.png', import.meta.url)) })
        await firstModel.press('Escape')
        await monitor.getByRole('heading', { name: 'Usage statistics' }).hover()
        await scaffold.ctx.settings.update('locale', { preference: 'zh' })
        await page.getByRole('heading', { name: 'Token 热力图' }).waitFor()
        for (const width of [1280, 783, 390]) {
          await page.setViewportSize({ width, height: 844 })
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
          if (process.env.ATLAS_UI_EVIDENCE === '1') await page.screenshot({ path: fileURLToPath(new URL(`../../../atlas/evidence/usage-heatmap-20261109-${width}.png`, import.meta.url)) })
        }
        await page.setViewportSize({ width: 1280, height: 844 })
        await page.emulateMedia({ colorScheme: 'dark' })
        if (process.env.ATLAS_UI_EVIDENCE === '1') await page.screenshot({ path: fileURLToPath(new URL('../../../atlas/evidence/usage-heatmap-20261109-dark.png', import.meta.url)) })
        await page.emulateMedia({ colorScheme: 'light' })
        await scaffold.ctx.settings.update('locale', { preference: 'en' })
        await settings.getByRole('button', { name: 'Models and providers', exact: true }).click()
        await embedding.getByRole('button', { name: 'Configure', exact: true }).click()
        await embedding.getByRole('textbox', { name: 'Embedding model ID', exact: true }).fill('unsaved-embedding')
        for (const width of [1280, 1024, 390]) {
          await page.setViewportSize({ width, height: 844 })
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
          expect(await embedding.getByRole('textbox', { name: 'Embedding model ID', exact: true }).inputValue()).toBe('unsaved-embedding')
        }
        await settings.getByRole('button', { name: 'Add model provider', exact: true }).click()
        await settings.getByRole('combobox', { name: 'Provider', exact: true }).click()
        const picker = await page.getByRole('listbox', { name: 'Provider', exact: true }).boundingBox()
        expect(picker).not.toBeNull()
        expect(picker!.height).toBeLessThanOrEqual(320)
        expect(picker!.x).toBeGreaterThanOrEqual(0)
        expect(picker!.x + picker!.width).toBeLessThanOrEqual(390)
        await page.keyboard.press('Escape')
        expect(await settings.isVisible()).toBe(true)
        expect(await embedding.getByRole('textbox', { name: 'Embedding model ID', exact: true }).inputValue()).toBe('unsaved-embedding')
        expect(console.pageErrors).toEqual([])
        const touchPage = await browser.newPage({ viewport: { width: 1280, height: 844 }, locale: 'en-US', timezoneId: 'Asia/Shanghai', hasTouch: true, isMobile: true })
        try {
          await pinBrowserClock(touchPage)
          await touchPage.goto(scaffold.authenticatedUrl)
          await touchPage.locator('[data-atlas-dashboard] [data-feature="memory"]').waitFor()
          await touchPage.getByRole('button', { name: 'Settings', exact: true }).tap()
          const touchSettings = touchPage.getByRole('dialog', { name: 'Settings', exact: true })
          await touchSettings.getByRole('button', { name: 'Usage statistics', exact: true }).tap()
          await touchPage.setViewportSize({ width: 390, height: 844 })
          const touchMonitor = touchSettings.getByRole('region', { name: 'Usage statistics', exact: true })
          const node = touchMonitor.locator('[data-usage-model]').first()
          await node.tap()
          await expect.poll(() => touchPage.getByRole('status').filter({ hasText: 'Tokens' }).innerText()).toContain('archive / chat-archive')
          expect(await touchPage.getByRole('status').filter({ hasText: 'Tokens' }).innerText()).not.toContain('chat-synthetic')
          await touchMonitor.getByRole('heading', { name: 'Usage statistics', exact: true }).tap()
          await expect.poll(() => touchPage.getByRole('status').filter({ hasText: 'Tokens' }).count()).toBe(0)
          expect(await touchPage.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
        } finally { await touchPage.close() }
      } finally { await browser.close() }
    } finally { await scaffold.close() }
  } finally {
    server.closeAllConnections(); await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    await rm(overlayRoot, { recursive: true, force: true })
  }
}, 120000)

it('shows the active session cost in CNY when switching chats or updating prices', async () => {
  const scaffold = await launchWebScaffold({ deepSeekMissingCredential: true, profile: { packages: [{
    dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true,
  }] } })
  try {
    for (const turns of [1, 2]) {
      const fixture = createChatScrollFixture({ markerPrefix: `COST${turns}`, title: `Cost chat ${turns}`, turns })
      await seedSession(scaffold, fixture.log, `atlas-cost-${turns}`)
    }
    const price = { provider: 'deepseek-official', model: 'deepseek-v4-flash', currency: 'CNY',
      inputMicroPerMillion: 1000000, outputMicroPerMillion: 2000000, cacheReadMicroPerMillion: 0, cacheWriteMicroPerMillion: 0 }
    await scaffold.ctx.atlasCosts.addPrice(price)
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      await pinBrowserClock(page)
      await page.goto(scaffold.authenticatedUrl)
      const group = page.locator('[data-row-key^="workspace:"]').first()
      await group.waitFor()
      if (await group.getAttribute('aria-expanded') === 'false') await group.click()
      const cost = page.locator('[data-composer-stat="atlas-session-cost"]')
      for (const [turns, amount] of [[1, '0.002407'], [2, '0.004821']] as const) {
        await page.locator(`[data-row-key="session:atlas-cost-${turns}"]`).click()
        await expect.poll(() => cost.allTextContents(), { timeout: 10000 }).toEqual([`≈ ${amount} CNY`])
      }
      await scaffold.ctx.atlasCosts.addPrice({ ...price, inputMicroPerMillion: 2000000 })
      await expect.poll(() => cost.allTextContents(), { timeout: 10000 }).toEqual(['≈ 0.008842 CNY'])
      await page.setViewportSize({ width: 390, height: 844 })
      expect(await cost.evaluate(el => el.clientWidth >= el.scrollWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true)
      await compareOrRefreshGolden(fileURLToPath(new URL('./expected/atlas-model-settings/session-cost.expected.md', import.meta.url)),
        await captureStableAria(page, '[data-composer-stat="atlas-session-cost"]', scaffold.workspaceCwd), scaffold.mode)
    } finally { await browser.close() }
  } finally { await scaffold.close() }
}, 90000)
