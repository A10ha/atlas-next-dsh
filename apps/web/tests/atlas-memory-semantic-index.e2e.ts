/** 真实 HTTP 向量任务在 WebUI 中逐批可见，取消保留缓存并只续跑缺口。 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-atlas-memory'
import type { MemoryResult } from '@deepseek-ai/dsh-atlas-memory/types'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage, revealNavigationDrawer, writeComposerDraft } from './support.ts'

const personal = { kind: 'personal' as const }
const project = { kind: 'project' as const, key: '/controlled-semantic-project' }
const noTask = 'No preparation in progress.'
function value<T>(result: MemoryResult<T>): T {
  if (!result.ok) throw new Error(`受控夹具失败：${result.code}`)
  return result.value
}
async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
  return Buffer.concat(chunks).toString('utf8')
}
async function embeddingEndpoint() {
  const requests: string[][] = []
  const errors: string[] = []
  let probes = 0
  let holdAt = 2
  let held = Promise.withResolvers<undefined>()
  const pending = new Set<ReturnType<typeof handle>>()
  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const body = JSON.parse(await readBody(request)) as { input: string[] }
    if (!Array.isArray(body.input) || !body.input.every(text => typeof text === 'string')) throw new Error('向量请求缺少文本数组')
    if (body.input.length === 1 && body.input[0] === 'Atlas embedding connection test') probes++
    else {
      requests.push(body.input)
      if (requests.length === holdAt) await held.promise
    }
    if (!response.destroyed) {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ data: body.input.map((_text, index) => ({ index, embedding: [1, (index + 1) / 100, 0.25] })) }))
    }
  }
  const server = createServer((request, response) => {
    const task = handle(request, response).catch((error: unknown) => {
      errors.push(String(error))
      if (!response.destroyed) { response.writeHead(500); response.end() }
    }).finally(() => { pending.delete(task) })
    pending.add(task)
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('未取得受控向量端口')
  return { url: `http://127.0.0.1:${address.port}/v1/embeddings`, requests, errors, probes: () => probes,
    release: () => { held.resolve(undefined) },
    holdNext: () => { held = Promise.withResolvers<undefined>(); holdAt = requests.length + 1 },
    close: async () => {
      held.resolve(undefined); server.closeAllConnections()
      await new Promise<void>((resolve, reject) => { server.close((error) => { if (error === undefined) resolve(); else reject(error) }) })
      await Promise.all(pending)
    } }
}
async function preferences(page: Page, language: 'en' | 'zh' = 'en') {
  const settings = page.getByRole('dialog', { name: language === 'en' ? 'Settings' : '设置', exact: true })
  if (!await settings.isVisible()) {
    await revealNavigationDrawer(page, language)
    const trigger = page.getByRole('button', { name: language === 'en' ? 'Settings' : '设置', exact: true })
    await trigger.click()
  }
  const name = language === 'en' ? 'Memory preferences' : '记忆偏好'
  await settings.getByRole('button', { name, exact: true }).click()
  return settings.getByRole('region', { name: language === 'en' ? 'Prepare semantic search' : '准备语义检索', exact: true })
}

it('prepares a cold scope explicitly, edits during work, stops with partial coverage and resumes only missing vectors', async () => {
  const endpoint = await embeddingEndpoint()
  try {
    const scaffold = await launchWebScaffold({ profile: { packages: [{
      dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true,
    }] } })
    try {
      await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd, 'Progress workspace')
      for (let index = 0; index < 70; index++) value(await scaffold.ctx.atlasMemory.create({ kind: 'fact', scope: personal,
        title: `Personal cold fact ${index}`, text: `Controlled personal memory ${index} has an independent embedding.`,
        source: { label: 'User', text: `Explicit controlled fact ${index}` }, candidate: false }))
      for (let index = 0; index < 3; index++) value(await scaffold.ctx.atlasMemory.create({ kind: 'fact', scope: project,
        title: `Project cold fact ${index}`, text: `Project fact ${index} belongs to the separate controlled scope.`,
        source: { label: 'User', text: `Explicit controlled project fact ${index}` }, candidate: false }))
      const initial = scaffold.ctx.atlasMemory.embeddingStatus()
      await scaffold.ctx.atlasMemory.configureEmbedding({ ifRevision: initial.revision, value: { ...initial.value,
        enabled: true, endpoint: endpoint.url, model: 'controlled-semantic-v1', credentialRef: '' } })
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        const console = watchConsole(page)
        const consoleErrors: string[] = []
        page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
        await page.goto(scaffold.authenticatedUrl)
        const dashboard = page.locator('[data-atlas-dashboard]')
        await dashboard.waitFor()
        expect(await dashboard.getByRole('button').count()).toBe(8)
        const dashboardMemory = dashboard.locator('[data-feature="memory"]')
        await expect.poll(() => dashboardMemory.getAttribute('data-state')).toBe('partial')
        const dashboardBox = await dashboard.boundingBox()
        if (dashboardBox === null) throw new Error('顶部状态未显示')
        expect(dashboardBox.height).toBeLessThanOrEqual(40)
        await dashboardMemory.click()
        const memoryCard = page.getByRole('dialog', { name: 'Memory search' })
        await memoryCard.getByText('0/70', { exact: true }).waitFor()
        await memoryCard.getByRole('button', { name: 'Close' }).click()
        await page.getByRole('button', { name: 'Memory library', exact: true }).click()
        let controls = await preferences(page)
        await controls.getByText(noTask, { exact: true }).waitFor()
        await page.getByText('73 indexed memories · 0 cached vectors at last refresh', { exact: true }).waitFor()
        expect(endpoint.probes()).toBe(1)
        expect(endpoint.requests).toHaveLength(0)
        await controls.getByRole('button', { name: 'Prepare this scope', exact: true }).click()
        await expect.poll(() => endpoint.requests.length).toBe(2)
        const prepared = endpoint.requests[0]!.length
        const remaining = 70 - prepared
        await expect.poll(() => scaffold.ctx.atlasMemory.embeddingIndexStatus()?.prepared).toBe(prepared)
        await expect.poll(() => dashboardMemory.textContent()).toBe(`${prepared}/70`)
        expect(await dashboardMemory.getAttribute('data-state')).toBe('partial')
        expect(await dashboardMemory.getAttribute('data-busy')).toBe('true')
        await mkdir(fileURLToPath(new URL('../../../atlas/evidence/dashboard-status-20261109/', import.meta.url)), { recursive: true })
        await page.screenshot({ path: fileURLToPath(new URL('../../../atlas/evidence/dashboard-status-20261109/preparing.png', import.meta.url)) })
        await controls.getByText(`This task: ${prepared}/70 prepared · ${remaining} remaining · 0 failed`, { exact: true }).waitFor()
        await mkdir(fileURLToPath(new URL('../../../.artifacts/', import.meta.url)), { recursive: true })
        await controls.scrollIntoViewIfNeeded()
        await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/atlas-memory-semantic-partial-desktop.png', import.meta.url)) })
        const firstInputs = new Set(endpoint.requests[0])
        await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
        const activity = page.getByRole('region', { name: 'Memory search preparation', exact: true })
        expect(await activity.count()).toBe(0)
        expect(await dashboardMemory.getByRole('progressbar').getAttribute('value')).toBe(String(prepared))
        const countLayout = () => dashboardMemory.evaluate((button) => {
          const icon = button.querySelector('svg')!.getBoundingClientRect()
          const reading = button.children[1] as HTMLElement
          const box = reading.getBoundingClientRect()
          return { beside: box.left >= icon.right, centered: Math.abs(box.y + box.height / 2 - icon.y - icon.height / 2) < 1,
            fits: reading.scrollWidth === reading.clientWidth }
        })
        expect(await countLayout()).toEqual({ beside: true, centered: true, fits: true })
        expect(await page.locator('[aria-modal="true"]').count()).toBe(0)
        const workspace = page.getByRole('treeitem').filter({ hasText: 'Progress workspace' }).first()
        await workspace.hover()
        await workspace.getByRole('button', { name: 'New session in Progress workspace', exact: true }).click()
        const composer = page.locator('[data-composer-input]').first()
        await writeComposerDraft(page, composer, 'Draft stays editable during memory preparation')
        expect(await composer.innerText()).toBe('Draft stays editable during memory preparation')
        await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/atlas-memory-main-preparing-desktop.png', import.meta.url)) })
        await page.getByRole('button', { name: 'Quick note', exact: true }).click()
        const note = page.getByRole('region', { name: 'Quick note', exact: true })
        await note.getByRole('textbox', { name: 'Content', exact: true }).fill('Note saved during memory preparation')
        await expect.poll(() => scaffold.ctx.atlasWorkbench.catalog().notes.some(entry => entry.text === 'Note saved during memory preparation')).toBe(true)
        const surface = await note.evaluate((element) => {
          const style = getComputedStyle(element)
          return { border: style.borderTopWidth, shadow: style.boxShadow,
            thumb: style.getPropertyValue('--dsh-scrollbar-thumb').trim(),
            expectedThumb: style.getPropertyValue('--dsw-alias-scrollbar-bg-l2').trim() }
        })
        expect(surface.border).toBe('0px')
        expect(surface.shadow).not.toBe('none')
        expect(surface.thumb).toBe(surface.expectedThumb)
        await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/atlas-note-style.png', import.meta.url)) })
        await note.getByRole('button', { name: 'Close', exact: true }).click()
        await page.getByRole('button', { name: 'Memory library', exact: true }).click()
        await dashboardMemory.getByRole('progressbar').waitFor()
        await page.getByRole('list', { name: 'Memory and materials', exact: true }).getByRole('button', { name: /Project cold fact 0/ }).click()
        const details = page.getByRole('complementary', { name: 'Memory details', exact: true })
        await details.getByRole('button', { name: 'Edit', exact: true }).click()
        const content = page.getByRole('textbox', { name: 'Content', exact: true })
        expect(await content.isEnabled()).toBe(true)
        await content.fill('Knowledge stays editable while another scope is preparing.')
        await page.getByRole('button', { name: 'Save revision', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entries.find(entry => entry.title === 'Project cold fact 0')?.text)
          .toBe('Knowledge stays editable while another scope is preparing.')
        expect(scaffold.ctx.atlasMemory.embeddingIndexStatus()?.state).toBe('running')
        await details.getByRole('button', { name: 'Close', exact: true }).click()
        controls = await preferences(page)
        await controls.getByRole('combobox', { name: 'Scope', exact: true }).click()
        await page.getByRole('option', { name: 'Project', exact: true }).click()
        await controls.getByText('Another scope has a running preparation task. View it before preparing a different scope.', { exact: true }).waitFor()
        expect(await controls.getByRole('progressbar').count()).toBe(0)
        await controls.getByRole('button', { name: 'View running task', exact: true }).click()
        await controls.getByRole('button', { name: 'Stop preparation', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasMemory.embeddingIndexStatus()?.state).toBe('cancelled')
        await expect.poll(() => dashboardMemory.getAttribute('data-state')).toBe('partial')
        await controls.getByText(`This task: ${prepared}/70 prepared · ${remaining} remaining · 0 failed`, { exact: true }).waitFor()
        expect(scaffold.ctx.atlasMemory.embeddingStatus().cachedEntries).toBe(prepared)
        endpoint.release()
        const beforeResume = endpoint.requests.length
        endpoint.holdNext()
        await controls.getByRole('button', { name: 'Continue preparation', exact: true }).click()
        await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
        await dashboardMemory.getByRole('progressbar').waitFor()
        await workspace.hover()
        await workspace.getByRole('button', { name: 'New session in Progress workspace', exact: true }).click()
        expect(await composer.innerText()).toBe('Draft stays editable during memory preparation')
        await composer.click()
        endpoint.release()
        await page.getByRole('alert').filter({ hasText: 'Memory search preparation completed' }).waitFor()
        await expect.poll(() => dashboardMemory.textContent()).toBe('70/70')
        expect(await dashboardMemory.getAttribute('data-state')).toBe('available')
        await page.screenshot({ path: fileURLToPath(new URL('../../../atlas/evidence/dashboard-status-20261109/completed.png', import.meta.url)) })
        expect(await composer.evaluate(element => element.contains(document.activeElement))).toBe(true)
        await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/atlas-memory-main-completed-desktop.png', import.meta.url)) })
        expect(await activity.count()).toBe(0)
        expect(await composer.innerText()).toBe('Draft stays editable during memory preparation')
        expect(scaffold.ctx.atlasMemory.embeddingIndexStatus()?.state).toBe('completed')
        expect(endpoint.requests.slice(beforeResume).flat().some(input => firstInputs.has(input))).toBe(false)
        expect(endpoint.requests.slice(beforeResume).flat()).toHaveLength(remaining)
        controls = await preferences(page)
        await controls.getByRole('combobox', { name: 'Scope', exact: true }).click()
        await page.getByRole('option', { name: 'Project', exact: true }).click()
        await controls.getByRole('button', { name: 'Enter another path or ID', exact: true }).click()
        await controls.getByRole('textbox', { name: 'Project', exact: true }).fill(project.key)
        await controls.getByText(noTask, { exact: true }).waitFor()
        endpoint.holdNext()
        await controls.getByRole('button', { name: 'Prepare this scope', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasMemory.embeddingIndexStatus()?.total).toBe(3)
        await expect.poll(() => endpoint.requests.length).toBe(beforeResume + Math.ceil(remaining / prepared) + 1)
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        await settings.getByRole('button', { name: 'Models and providers', exact: true }).click()
        const embedding = settings.getByRole('region', { name: 'Memory embeddings', exact: true })
        await embedding.getByRole('button', { name: 'Configure', exact: true }).click()
        await embedding.getByRole('textbox', { name: 'Embedding model ID', exact: true }).fill('controlled-semantic-v2')
        await embedding.getByRole('button', { name: 'Save', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasMemory.embeddingStatus().value.model).toBe('controlled-semantic-v2')
        await expect.poll(() => scaffold.ctx.atlasMemory.embeddingIndexStatus()?.error).toBe('configuration-changed')
        await settings.getByRole('button', { name: 'Memory preferences', exact: true }).click()
        await controls.getByText(noTask, { exact: true }).waitFor()
        expect(await controls.getByRole('progressbar').count()).toBe(0)
        endpoint.release()
        const requestsBeforeReload = endpoint.requests.length
        await page.reload()
        controls = await preferences(page)
        await controls.getByText(noTask, { exact: true }).waitFor()
        expect(endpoint.requests).toHaveLength(requestsBeforeReload)
        await scaffold.ctx.settings.update('locale', { preference: 'zh' })
        const chineseControls = page.getByRole('region', { name: '准备语义检索', exact: true })
        await chineseControls.waitFor()
        await page.getByText('已索引 73 条记忆 · 上次刷新时缓存 0 条向量', { exact: true }).waitFor()
        endpoint.holdNext()
        await chineseControls.getByRole('button', { name: '准备当前范围', exact: true }).click()
        await chineseControls.getByText('正在准备当前范围', { exact: true }).waitFor()
        await chineseControls.scrollIntoViewIfNeeded()
        await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/atlas-memory-semantic-desktop.png', import.meta.url)) })
        for (const theme of ['深色', '浅色']) {
          await preferences(page, 'zh')
          await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '通用设置', exact: true }).click()
          await page.getByRole('button', { name: theme, exact: true }).click()
          await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '记忆偏好', exact: true }).click()
          await page.setViewportSize({ width: 390, height: 844 })
          await chineseControls.scrollIntoViewIfNeeded()
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
          await page.screenshot({ path: fileURLToPath(new URL(`../../../.artifacts/atlas-memory-semantic-${theme === '深色' ? 'dark' : 'light'}-390.png`, import.meta.url)) })
          await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '关闭', exact: true }).click()
          expect(await page.getByRole('region', { name: '记忆检索准备', exact: true }).count()).toBe(0)
          await dashboardMemory.getByRole('progressbar').waitFor()
          expect(await countLayout()).toEqual({ beside: true, centered: true, fits: true })
          const lastIcon = await dashboard.locator('[data-feature="backup"]').boundingBox()
          expect(lastIcon!.x + lastIcon!.width).toBeLessThanOrEqual(390)
          // 分开清空选区与提交中文文本，模拟输入法提交而非逐键键入汉字。
          await writeComposerDraft(page, composer, '')
          await expect.poll(() => composer.textContent()).toBe('')
          await page.keyboard.insertText('编码期间仍可正常输入')
          expect(await composer.innerText()).toBe('编码期间仍可正常输入')
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
          await page.screenshot({ path: fileURLToPath(new URL(`../../../.artifacts/atlas-memory-main-${theme === '深色' ? 'dark' : 'light'}-390.png`, import.meta.url)) })
          await page.setViewportSize({ width: 1680, height: 1000 })
        }
        await preferences(page, 'zh')
        await chineseControls.getByRole('button', { name: '停止准备', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasMemory.embeddingIndexStatus()?.state).toBe('cancelled')
        expect(await page.getByRole('region', { name: '记忆检索准备', exact: true }).count()).toBe(0)
        endpoint.release()
        expect(console.pageErrors).toEqual([])
        expect(consoleErrors).toEqual([])
        expect(endpoint.errors).toEqual([])
      } finally { await browser.close() }
    } finally { await scaffold.close() }
  } finally { await endpoint.close() }
})
