/** 真实 Atlas Web 组合中的配置、判断运行、失败、主题与紧凑布局验收。 */
import { createServer, type IncomingMessage } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { chromium, type WebSocketRoute, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { decisionId } from '@deepseek-ai/dsh-atlas-decision/types'
import type { McpId } from '@deepseek-ai/dsh-atlas-agents'
import type { ChannelNodeId } from '@deepseek-ai/dsh-atlas-channels/types'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { startHttpMcpFixture } from '../../../packages/mcp/mcp-client/tests/http-fixture.ts'
import { newEnglishPage } from './support.ts'
const evidence = process.env.ATLAS_DASHBOARD_EVIDENCE ?? fileURLToPath(new URL('../../../atlas/evidence/dashboard-status-20261109/', import.meta.url))
async function body(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
async function controlledEndpoint() {
  let requests = 0
  const release = Promise.withResolvers<undefined>()
  const tasks: Set<Promise<void>> = new Set()
  const server = createServer((request, response) => {
    const task = (async () => {
      if (request.url === '/mcp-refused') { response.writeHead(400); response.end('Controlled MCP refusal'); return }
      const value = await body(request)
      if (typeof value !== 'object' || value === null || !('model' in value) || typeof value.model !== 'string') throw Error('受控判断请求缺少模型')
      requests++; await release.promise
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ model: value.model, answers: { label: { type: 'choice', choice: 'blue', confidence: 1,
        probabilities: { blue: 1, red: 0, abstain: 0 } } }, usage: { input_tokens: 1, output_tokens: 0 } }))
    })().catch((error: unknown) => {
      if (!response.destroyed) { response.writeHead(500); response.end(String(error)) }
    }).finally(() => { tasks.delete(task) })
    tasks.add(task)
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw Error('未取得受控服务端口')
  const origin = `http://127.0.0.1:${address.port}`
  return { origin, get requests() { return requests }, release: () =>{  release.resolve(undefined) }, close: async () => {
    release.resolve(undefined)
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    await Promise.all(tasks)
  } }
}
async function closeDetails(page: Page, title: string) {
  await page.getByRole('dialog', { name: title, exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
}
it('shows real optional configuration and activity with automatic model checks and passive decision observation', async () => {
  const endpoint = await controlledEndpoint(), healthy = await startHttpMcpFixture()
  try {
    const scaffold = await launchWebScaffold({ replayFixture: fileURLToPath(new URL('./fixtures/model-badge/session.v4.jsonl', import.meta.url)),
      replayProvidersOnly: true, replayProviders: [{ id: 'deepseek-official', name: 'Dashboard fixture', models: [{ id: 'dashboard-model', name: 'Dashboard model' }] }],
      profile: { packages: [{ dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }] } })
    try {
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser), console = watchConsole(page), errors: string[] = []
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
        const sockets = new Map<WebSocketRoute, WebSocketRoute>()
        let hold = false
        await page.routeWebSocket(/\/api\/remote\.mux(?:\?|$)/, (route) => {
          if (hold) { void route.close({ code: 1012 }); return }
          const server = route.connectToServer()
          sockets.set(route, server)
          server.onClose(() => { sockets.delete(route); void route.close() })
        })
        await page.goto(scaffold.authenticatedUrl)
        const bar = page.getByRole('region', { name: 'Feature status', exact: true })
        await bar.waitFor()
        const indicator = (name: string) => bar.locator(`[data-feature="${name}"]`)
        await expect.poll(() => indicator('memory').getAttribute('data-state')).toBe('available')
        expect(await bar.getByRole('button').count()).toBe(7)
        expect(await page.getByRole('button', { name: 'Usage guide', exact: true }).count()).toBe(0)
        await expect.poll(() => bar.evaluate(element => ({
          text: element.textContent?.trim(), memory: element.querySelector('[data-feature="memory"]')?.getAttribute('data-state'),
        }))).toEqual({ text: '', memory: 'available' })
        expect(await page.locator('[aria-modal="true"]').count()).toBe(0)
        expect(endpoint.requests).toBe(0)
        const bounds = await bar.boundingBox(); if (bounds === null) throw Error('仪表盘未显示')
        expect(bounds.height).toBeLessThanOrEqual(40)
        await scaffold.ctx.settings.mutate('agent-default-model', [
          { op: 'set', path: ['provider'], value: 'deepseek-official' }, { op: 'set', path: ['model'], value: 'dashboard-model' },
        ])
        await expect.poll(() => indicator('model').getAttribute('data-state')).toBe('configured')
        await indicator('model').click()
        await page.getByRole('dialog', { name: 'Conversation model', exact: true }).getByText('dashboard-model', { exact: true }).waitFor()
        await closeDetails(page, 'Conversation model')
        await indicator('memory').click()
        const memoryCard = page.getByRole('dialog', { name: 'Memory search', exact: true })
        const top = await indicator('memory').boundingBox(), card = await memoryCard.boundingBox()
        expect(card!.y).toBeGreaterThanOrEqual(top!.y + top!.height)
        expect(await memoryCard.getAttribute('aria-modal')).toBeNull()
        const memory = scaffold.ctx.atlasMemory.catalog()
        const disabled = await scaffold.ctx.atlasMemory.controls({
          ifRevision: memory.revision, value: { ...memory.controls, recall: false },
        })
        expect(disabled.ok).toBe(true)
        await expect.poll(() => indicator('memory').getAttribute('data-state')).toBe('disabled')
        await memoryCard.getByText('Off', { exact: true }).first().waitFor()
        await closeDetails(page, 'Memory search')
        const nextMemory = scaffold.ctx.atlasMemory.catalog()
        await scaffold.ctx.atlasMemory.controls({ ifRevision: nextMemory.revision, value: { ...nextMemory.controls, recall: true } })
        const governance = scaffold.ctx.atlasMemory.catalog().governance
        await scaffold.ctx.atlasMemory.learningSettings({ ifPolicyRevision: governance.policyRevision, value: { ...governance.learning, mode: 'review' } })
        await indicator('jobs').click()
        const learningDetail = page.getByRole('dialog', { name: 'Background activity', exact: true })
        await learningDetail.locator('summary').filter({ hasText: 'Memory learning' }).click()
        await learningDetail.getByText('Review first', { exact: true }).waitFor()
        expect(await indicator('learning').count()).toBe(0)
        await closeDetails(page, 'Background activity')
        const decision = scaffold.ctx.atlasDecision.status()
        await scaffold.ctx.atlasDecision.configure({ revision: decision.revision, value: { ...decision.value, enabled: true,
          endpoint: `${endpoint.origin}/v1/systemone`, model: 'jev-1.14.0', credentialRef: '', purposes: { knowledge: true, tool: false } } })
        await expect.poll(() => indicator('decision').getAttribute('data-state')).toBe('configured')
        expect(endpoint.requests).toBe(0)
        const testing = scaffold.ctx.atlasDecision.testConnection({ id: decisionId('dashboard-controlled-test') })
        try {
          await expect.poll(() => endpoint.requests).toBe(1)
          await expect.poll(() => indicator('decision').getAttribute('data-busy')).toBe('true')
        } finally { endpoint.release() }
        await testing
        await expect.poll(() => indicator('decision').getAttribute('data-state')).toBe('available')
        const current = scaffold.ctx.atlasDecision.status()
        await scaffold.ctx.atlasDecision.configure({ revision: current.revision, value: { ...current.value, enabled: false } })
        await expect.poll(() => indicator('decision').getAttribute('data-state')).toBe('disabled')
        const server = await scaffold.ctx.atlasResources.saveServer({ ifRevision: null, server: {
          id: brandString<McpId>('dashboard-mcp'), revision: 0, name: 'Dashboard MCP', namespace: 'dashboard_mcp', enabled: true,
          transport: 'streamable-http', command: '', args: [], cwd: '', url: `${endpoint.origin}/mcp-refused`, env: {}, headers: {}, envRefs: {}, headerRefs: {},
        } })
        await expect.poll(() => indicator('mcp').getAttribute('data-state')).toBe('disconnected')
        await indicator('mcp').click()
        const mcpCard = page.getByRole('dialog', { name: 'MCP services' })
        await scaffold.ctx.atlasResources.testServer(server.id, new AbortController().signal)
        await expect.poll(() => indicator('mcp').getAttribute('data-state')).toBe('unavailable')
        await mcpCard.getByText('Dashboard MCP', { exact: true }).waitFor()
        const other = await scaffold.ctx.atlasResources.saveServer({ ifRevision: null, server: { ...server, id: brandString<McpId>('dashboard-other'), name: 'Healthy service', namespace: 'dashboard_good', url: healthy.url } })
        await scaffold.ctx.atlasResources.testServer(other.id, new AbortController().signal)
        await mcpCard.getByText('1/2', { exact: true }).waitFor()
        expect(await indicator('mcp').getAttribute('data-state')).toBe('partial')
        await mkdir(evidence, { recursive: true })
        await page.screenshot({ path: `${evidence}/desktop-mixed-services.png` })
        hold = true
        expect(sockets.size).toBeGreaterThan(0)
        for (const [client, server] of sockets) await Promise.all([client.close({ code: 1012 }), server.close({ code: 1012 })])
        await bar.getByRole('status').getByText('Reconnecting').waitFor()
        expect(await bar.locator('[data-state="checking"]').count()).toBe(7)
        expect(await mcpCard.getByText('1/2', { exact: true }).count()).toBe(0)
        hold = false
        await mcpCard.getByText('1/2', { exact: true }).waitFor()
        await bar.getByRole('status').waitFor({ state: 'hidden' })
        await closeDetails(page, 'MCP services')
        expect(await indicator('memory').getAttribute('data-state')).toBe('available')
        const presets = await scaffold.ctx.agentPresets.list(), preset = presets[0]
        if (preset === undefined) throw Error('正式组合缺少可用角色')
        const node = await scaffold.ctx.atlasChannels.putNode({ ifRevision: null, node: {
          id: brandString<ChannelNodeId>('dashboard-bot'), name: 'Dashboard inactive Bot', platform: 'qq_official_webhook', enabled: false,
          autostart: false, desired: 'paused', transport: 'native', cwd: scaffold.workspaceCwd, agentPreset: preset.id,
          permissionPreset: scaffold.ctx.permissionPresets.defaultPreset, provider: 'deepseek-official', model: 'dashboard-model', persona: '', toolAllow: null,
          apiOrigin: endpoint.origin, tokenOrigin: endpoint.origin, appId: '', publicKey: '', receiveId: '', maxInflight: 1, revision: 0,
        } })
        expect(node.ok).toBe(true)
        await indicator('bots').click()
        const bots = page.getByRole('dialog', { name: 'Messaging Bots', exact: true })
        await bots.getByText('Replies paused', { exact: true }).waitFor()
        expect(await bots.locator('dd').allTextContents()).toEqual(['1', '0', '1', '0'])
        await closeDetails(page, 'Messaging Bots')
        const backup = scaffold.ctx.atlasRecovery.status()
        await scaffold.ctx.atlasRecovery.configure({ revision: backup.revision, preferences: { ...backup.preferences, automatic: true } })
        await expect.poll(() => indicator('backup').getAttribute('data-state')).toBe('available')
        const updated = scaffold.ctx.atlasRecovery.status()
        await scaffold.ctx.atlasRecovery.configure({
          revision: updated.revision, preferences: { ...updated.preferences, automatic: false },
        })
        await expect.poll(() => indicator('backup').getAttribute('data-state')).toBe('disabled')
        expect(endpoint.requests).toBe(1)
        for (const feature of ['model', 'memory', 'decision', 'learning', 'backup'] as const) {
          await indicator(feature === 'learning' ? 'jobs' : feature).click()
          if (feature === 'learning') {
            const activities = page.getByRole('dialog', { name: 'Background activity', exact: true })
            await activities.locator('summary').filter({ hasText: 'Memory learning' }).click()
            await activities.getByRole('button', { name: 'Learning settings', exact: true }).click()
          } else await page.getByRole('dialog').locator('footer button').last().click()
          const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
          await settings.waitFor()
          if (feature === 'memory' || feature === 'learning') {
            await settings.locator('summary').filter({ hasText: 'Search maintenance and semantic preparation' }).click()
            await settings.getByRole('region', { name: 'Prepare semantic search', exact: true }).waitFor()
          } else if (feature === 'backup') {
            await settings.getByRole('heading', { name: 'Backup and restore', exact: true }).waitFor()
          } else {
            await settings.getByRole('region', { name: 'Memory embeddings', exact: true }).waitFor()
          }
          await settings.getByRole('button', { name: 'Close', exact: true }).click()
        }
        for (const feature of ['mcp', 'bots'] as const) {
          await indicator(feature).click()
          await page.getByRole('dialog').locator('footer button').last().click()
          if (feature === 'mcp') await page.getByRole('heading', { name: 'Agent roles', exact: true }).waitFor()
          else await page.getByRole('heading', { name: 'Bot', exact: true }).waitFor()
          expect(await bar.isVisible()).toBe(true)
        }
        const serialized = JSON.stringify(scaffold.ctx.atlasDashboard.snapshot())
        expect(serialized).not.toContain(endpoint.origin)
        expect(serialized).not.toContain('Dashboard inactive Bot')
        expect(Buffer.byteLength(serialized)).toBeLessThan(10_000)
        await mkdir(evidence, { recursive: true })
        await writeFile(`${evidence}/runtime-observations.json`, JSON.stringify({
          indicators: 7, desktopHeight: bounds.height, snapshotBytes: Buffer.byteLength(serialized),
          decisionRequests: endpoint.requests, automaticDecisionRequests: 0, navigationDestinations: 7,
          liveUpdateWhileOpen: true, rejectedAndHealthyMcp: '1/2', reconnectingDuringWebSocketLoss: 7, recoveredWithoutReload: true,
        }, null, 2) + '\n')
        await page.screenshot({ path: `${evidence}/live-desktop.png` })
        await scaffold.ctx.settings.update('locale', { preference: 'zh' })
        for (const [theme, label] of [['dark', '深色'], ['light', '浅色']] as const) {
          await page.setViewportSize({ width: 1680, height: 1000 })
          await page.getByRole('button', { name: '设置', exact: true }).click()
          const settings = page.getByRole('dialog', { name: '设置', exact: true })
          await settings.getByRole('button', { name: '通用设置', exact: true }).click()
          await settings.getByRole('button', { name: label, exact: true }).click()
          await settings.getByRole('button', { name: '关闭', exact: true }).click()
          await page.setViewportSize({ width: 390, height: 844 })
          await page.locator('[data-sidebar-drawer][data-sidebar-collapsed]').waitFor()
          await page.evaluate(async () => { await Promise.all(document.getAnimations().map(animation => animation.finished)) })
          const compact = page.getByRole('region', { name: '功能状态', exact: true })
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
          const box = await compact.boundingBox(); if (box === null) throw Error('窄屏仪表未显示')
          expect(box.height).toBeLessThanOrEqual(48)
          for (const button of await compact.getByRole('button').all()) {
            const bounds = await button.boundingBox(); if (bounds === null) throw Error('状态图标不可见')
            expect(bounds.x).toBeGreaterThanOrEqual(48); expect(bounds.x + bounds.width).toBeLessThanOrEqual(390)
          }
          await compact.locator('[data-feature="memory"]').click()
          const detail = page.getByRole('dialog', { name: '记忆检索', exact: true }); await detail.waitFor()
          const sheet = await detail.boundingBox()
          expect(sheet!.x).toBe(8); expect(sheet!.y + sheet!.height).toBeGreaterThan(830)
          await page.screenshot({ path: `${evidence}/detail-${theme}-390.png` })
          await page.keyboard.press('Escape'); await detail.waitFor({ state: 'hidden' })
          await page.screenshot({ path: `${evidence}/live-${theme}-390.png` })
        }
        const touch = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
        try {
          const touchConsole = watchConsole(touch)
          await touch.goto(scaffold.authenticatedUrl)
          const touchBar = touch.getByRole('region', { name: '功能状态', exact: true })
          await touchBar.waitFor()
          await touch.locator('[data-sidebar-drawer][data-sidebar-collapsed]').waitFor()
          for (const button of await touchBar.getByRole('button').all()) {
            const box = await button.boundingBox(); if (box === null) throw Error('触控状态图标不可见')
            expect(box.width).toBe(40); expect(box.height).toBe(40)
            expect(box.x).toBeGreaterThanOrEqual(48); expect(box.x + box.width).toBeLessThanOrEqual(390)
          }
          expect(await touch.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
          expect(touchConsole.pageErrors).toEqual([])
          await touch.screenshot({ path: `${evidence}/live-touch-390.png` })
        } finally { await touch.close() }
        expect(console.pageErrors).toEqual([]); expect(errors).toEqual([])
      } finally { await browser.close() }
    } finally { await scaffold.close() }
  } finally { await endpoint.close(); await healthy.close() }
})

it('automatically checks the saved provider and recovers without a conversation request or a click', async () => {
  const requests: string[] = []
  let status = 503
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`)
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ data: [{ id: 'status-model' }] }))
  })
  const root = await mkdtemp(join(tmpdir(), 'atlas-model-status-'))
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('受控模型目录未启动')
    const overlay = join(root, 'status.yml')
    await writeFile(overlay, '- id: ui-atlas-dashboard\n  config: { retryIntervalMs: 1000 }\n')
    const scaffold = await launchWebScaffold({ extraOverlayPath: overlay, deepSeekMissingCredential: true, profile: {
      packages: [{ dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }],
    } })
    try {
      await scaffold.ctx.settings.mutate('llm-pi-ai', [{ op: 'set', path: ['providers', 'status-route'], value: {
        api: 'openai-completions', baseURL: `http://127.0.0.1:${address.port}/v1`, models: [{ id: 'status-model' }],
      } }])
      await scaffold.ctx.settings.update('agent-default-model', { provider: 'status-route', model: 'status-model' })
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        await page.goto(scaffold.authenticatedUrl)
        const icon = page.locator('[data-feature="model"]')
        await expect.poll(() => icon.getAttribute('data-state'), { timeout: 15_000 }).toBe('partial')
        status = 200
        await expect.poll(() => icon.getAttribute('data-state'), { timeout: 10_000 }).toBe('available')
        await icon.click()
        const details = page.getByRole('dialog', { name: 'Conversation model' })
        await details.getByText('The provider returned this model in its live catalog.').waitFor()
        expect(await details.getByRole('button', { name: 'Refresh status' }).count()).toBe(0)
        expect(requests.length).toBeGreaterThanOrEqual(2)
        expect(new Set(requests)).toEqual(new Set(['GET /v1/models']))
      } finally { await browser.close() }
    } finally { await scaffold.close() }
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    await rm(root, { recursive: true, force: true })
  }
}, 90_000)
