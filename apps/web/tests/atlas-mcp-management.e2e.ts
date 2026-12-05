/** MCP 接入表单、检查反馈与快捷管理的真实浏览器验收。 @module */
import { createServer } from 'node:http'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-atlas-agents'
import { startHttpMcpFixture } from '../../../packages/mcp/mcp-client/tests/http-fixture.ts'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

/** 固定可见文案用于 Host 编译面的浏览器验收。 */
const text = {
  'navigation': 'Agents and tools',
  'mcp': 'MCP services',
  'newMcp': 'Add service',
  'mcpSaveCheck': 'Save and check',
  'mcpNameRequired': 'Enter a service name.',
  'name': 'Name',
  'url': 'Server URL',
  'mcpAuth': 'Authentication',
  'mcpBearer': 'Bearer token',
  'secret': 'Authorization token',
  'mcpAddHeader': 'Add header',
  'headers': 'Headers',
  'mcpKey': 'Key',
  'mcpValue': 'Value',
  'mcpCheckPassed': 'Connection check passed',
  'back': 'Back',
  'mcpAvailable': 'Check passed',
  'test': 'Test connection',
  'mcpMore': 'More',
  'mcpDuplicate': 'Duplicate service',
  'mcpCopiedName': 'Copy',
  'mcpConnectionFailure': 'Could not connect. Check the address, command and connection settings.',
  'status': 'Status',
  'mcpAttention': 'Needs attention',
  'mcpDelete': 'Delete service',
  'mcpDeleteHeading': 'Delete this service?',
  'cancel': 'Cancel',
  'remove': 'Delete',
  'mcpAll': 'All services',
  'mcpLocal': 'Local programs',
  'command': 'Executable',
  'mcpAddArgument': 'Add argument',
  'args': 'Arguments',
  'mcpAddVariable': 'Add variable',
  'env': 'Environment variables',
  'importMcp': 'Import services',
  'view': 'View',
  'mcpImportReview': 'Review configuration',
  'mcpEdit': 'Edit connection',
} as const

it('configures local and remote MCP services with forms, checks availability, and manages them from the list', async () => {
  const evidence = process.env.ATLAS_MCP_EVIDENCE === undefined ? undefined : await mkdtemp(join(tmpdir(), 'atlas-mcp-ui-'))
  if (evidence !== undefined) console.info('MCP UI evidence:', evidence)
  const mcp = await startHttpMcpFixture()
  const unavailable = createServer((_request, response) => { response.writeHead(503).end() })
  try {
    await new Promise<void>((resolve, reject) => { unavailable.once('error', reject); unavailable.listen(0, '127.0.0.1', resolve) })
    const address = unavailable.address()
    if (address === null || typeof address === 'string') throw new Error('Missing MCP failure fixture address')
    const failureUrl = `http://127.0.0.1:${address.port}/mcp`
    const scaffold = await launchWebScaffold({ deepSeekMissingCredential: true,
      extraOverlayPath: fileURLToPath(new URL('./atlas-agent-config.overlay.yml', import.meta.url)),
      profile: { packages: [{ dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }] },
    })
    try {
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        await page.setViewportSize({ width: 1440, height: 960 })
        const console = watchConsole(page)
        await page.goto(scaffold.authenticatedUrl)
        await page.locator('[data-composer-input]').first().waitFor()
        await page.getByRole('navigation', { name: 'Global panels', exact: true }).getByRole('button', { name: text.navigation, exact: true }).click()
        const panel = page.locator('[data-atlas-agents]')
        await panel.getByRole('button', { name: text.mcp, exact: true }).click()
        const manager = panel.locator('[data-mcp-manager]')

        await manager.getByRole('button', { name: text.newMcp, exact: true }).click()
        await manager.getByRole('button', { name: text.mcpSaveCheck, exact: true }).click()
        await manager.getByText(text.mcpNameRequired, { exact: true }).waitFor()
        expect((await scaffold.ctx.atlasResources.catalog()).servers).toEqual([])
        await manager.getByRole('textbox', { name: text.name, exact: true }).fill('Documentation gateway')
        await manager.getByRole('textbox', { name: text.url, exact: true }).fill(mcp.url)
        await manager.getByRole('combobox', { name: text.mcpAuth, exact: true }).click()
        await page.getByRole('option', { name: text.mcpBearer, exact: true }).click()
        await manager.getByLabel(text.secret, { exact: true }).fill('ui-mcp-fixture-token')
        await manager.getByRole('button', { name: text.mcpAddHeader, exact: true }).click()
        await manager.getByRole('textbox', { name: `${text.headers} ${text.mcpKey} 1`, exact: true }).fill('X-Workspace')
        await manager.getByRole('textbox', { name: `${text.headers} ${text.mcpValue} 1`, exact: true }).fill('fixture')
        await manager.getByRole('button', { name: text.mcpSaveCheck, exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).statuses[0]?.check?.status).toBe('passed')
        const first = (await scaffold.ctx.atlasResources.catalog()).servers[0]!
        expect(first.headers.Authorization).toBeUndefined()
        expect(first.headerRefs.Authorization).toBeDefined()
        expect(mcp.authorization.length).toBeGreaterThan(0)
        expect(mcp.authorization.every(value => value === 'Bearer ui-mcp-fixture-token')).toBe(true)
        expect(mcp.calls).toEqual([])
        await manager.locator('[data-mcp-check]').getByText(text.mcpCheckPassed, { exact: true }).waitFor()
        expect(await page.getByRole('alert').filter({ hasText: text.mcpCheckPassed }).count()).toBe(0)
        if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'remote-editor-light.png'), fullPage: true, animations: 'disabled' })
        await manager.getByRole('button', { name: text.back, exact: true }).click()
        const firstRow = manager.locator(`[data-mcp-server="${first.id}"]`)
        await firstRow.getByText(text.mcpAvailable, { exact: true }).waitFor()
        await firstRow.getByRole('switch').click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).servers[0]?.enabled).toBe(false)
        await expect.poll(() => firstRow.getByRole('switch').getAttribute('aria-checked')).toBe('false')
        await firstRow.getByRole('switch').click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).servers[0]?.enabled).toBe(true)
        await firstRow.getByRole('button', { name: text.test, exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).statuses[0]?.check?.status).toBe('passed')

        await firstRow.getByRole('button', { name: text.mcpMore, exact: true }).click()
        await page.getByRole('menuitem', { name: text.mcpDuplicate, exact: true }).click()
        expect(await manager.getByRole('textbox', { name: text.name, exact: true }).inputValue()).toContain(text.mcpCopiedName)
        await manager.getByRole('textbox', { name: text.name, exact: true }).fill('Unavailable gateway')
        await manager.getByRole('textbox', { name: text.url, exact: true }).fill(failureUrl)
        await manager.getByRole('button', { name: text.mcpSaveCheck, exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).statuses.find(status => status.id !== first.id)?.check?.failure).toBe('connection')
        await manager.getByText(text.mcpConnectionFailure, { exact: true }).waitFor()
        expect(await manager.getByRole('textbox', { name: text.url, exact: true }).inputValue()).toBe(failureUrl)
        await manager.getByRole('button', { name: text.back, exact: true }).click()
        await manager.getByRole('combobox', { name: text.status, exact: true }).click()
        await page.getByRole('option', { name: text.mcpAttention, exact: true }).click()
        expect(await manager.locator('[data-mcp-server]').count()).toBe(1)
        const failedRow = manager.locator('[data-mcp-server]').first()
        await failedRow.getByRole('button', { name: text.mcpMore, exact: true }).click()
        await page.getByRole('menuitem', { name: text.mcpDelete, exact: true }).click()
        const deletion = page.getByRole('dialog', { name: text.mcpDeleteHeading, exact: true })
        await deletion.getByRole('button', { name: text.cancel, exact: true }).click()
        expect((await scaffold.ctx.atlasResources.catalog()).servers).toHaveLength(2)
        await failedRow.getByRole('button', { name: text.mcpMore, exact: true }).click()
        await page.getByRole('menuitem', { name: text.mcpDelete, exact: true }).click()
        await deletion.getByRole('button', { name: text.remove, exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).servers.length).toBe(1)
        await manager.getByRole('combobox', { name: text.status, exact: true }).click()
        await page.getByRole('option', { name: text.mcpAll, exact: true }).click()

        await manager.getByRole('button', { name: text.newMcp, exact: true }).click()
        await manager.getByRole('radio', { name: 'Local program', exact: true }).check()
        await manager.getByRole('textbox', { name: text.name, exact: true }).fill('Local calculator')
        await manager.getByRole('textbox', { name: text.command, exact: true }).fill(process.execPath)
        await manager.getByRole('button', { name: text.mcpAddArgument, exact: true }).click()
        await manager.getByRole('textbox', { name: `${text.args} 1`, exact: true }).fill(fileURLToPath(new URL('../../../packages/mcp/mcp-client/tests/fixture-server.ts', import.meta.url)))
        await manager.getByRole('button', { name: text.mcpAddVariable, exact: true }).click()
        await manager.getByRole('textbox', { name: `${text.env} ${text.mcpKey} 1`, exact: true }).fill('MCP_FIXTURE_LABEL')
        await manager.getByRole('textbox', { name: `${text.env} ${text.mcpValue} 1`, exact: true }).fill('ui-local')
        await manager.getByRole('button', { name: text.mcpSaveCheck, exact: true }).click()
        // 本地进程冷启动须覆盖服务的检查预算，不能使用默认的一秒轮询期限。
        await expect.poll(async () => {
          const catalog = await scaffold.ctx.atlasResources.catalog()
          return catalog.statuses.find(status => status.id !== first.id)?.check?.status
        }, { timeout: 20_000 }).toBe('passed')
        await manager.getByRole('button', { name: text.back, exact: true }).click()

        await manager.getByRole('button', { name: text.importMcp, exact: true }).click()
        const importer = page.getByRole('dialog', { name: text.importMcp, exact: true })
        const jsonInput = importer.getByRole('textbox', { name: text.importMcp, exact: true })
        await page.getByRole('alert').waitFor({ state: 'hidden' })
        await jsonInput.fill('{invalid')
        await importer.getByRole('button', { name: 'Preview', exact: true }).click()
        await page.getByRole('alert').waitFor()
        expect(await page.getByRole('alert').count()).toBe(1)
        expect(await page.getByRole('alert').textContent()).toContain('Enter a valid MCP configuration in the selected format')
        expect(await importer.getByRole('alert').count()).toBe(0)
        expect(await jsonInput.inputValue()).toBe('{invalid')
        if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'json-import-failure.png'), fullPage: true, animations: 'disabled' })
        await jsonInput.fill(JSON.stringify({ mcpServers: {
          'Imported gateway': { url: mcp.url, headers: { Authorization: 'Bearer imported-fixture-token' } },
        } }))
        await importer.getByRole('button', { name: 'Preview', exact: true }).click()
        await importer.getByRole('button', { name: text.mcpImportReview, exact: true }).click()
        expect(await manager.getByRole('textbox', { name: text.url, exact: true }).inputValue()).toBe(mcp.url)
        expect((await scaffold.ctx.atlasResources.catalog()).servers).toHaveLength(2)
        await manager.getByRole('button', { name: text.mcpSaveCheck, exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).servers.length).toBe(3)
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).statuses.filter(status => status.check?.status === 'passed').length).toBe(3)
        expect(mcp.authorization).toContain('Bearer imported-fixture-token')
        expect(mcp.calls).toEqual([])
        await manager.getByRole('button', { name: text.back, exact: true }).click()

        await page.getByRole('button', { name: 'Settings', exact: true }).click()
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        await settings.getByRole('button', { name: 'General', exact: true }).click()
        await settings.getByRole('button', { name: 'Dark', exact: true }).click()
        await settings.getByRole('button', { name: 'Close', exact: true }).click()
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 960 })
          if (width < 768) {
            const drawer = page.locator('[data-sidebar-drawer]')
            await drawer.waitFor({ state: 'attached' })
            if (!await drawer.evaluate(element => element.hasAttribute('data-sidebar-collapsed'))) {
              await page.locator('[data-sidebar-mask]').click({ position: { x: width - 10, y: 480 } })
            }
            await page.locator('[data-sidebar-drawer][data-sidebar-collapsed]').waitFor({ state: 'attached' })
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, `service-list-dark-${width}.png`), fullPage: true, animations: 'disabled' })
          await manager.locator(`[data-mcp-server="${first.id}"]`).getByRole('button', { name: 'Documentation gateway', exact: true }).click()
          const clipped = await manager.locator('form input').evaluateAll(elements => elements.map((element) => {
            const rect = element.getBoundingClientRect()
            return { left: rect.left, right: rect.right, width: window.innerWidth }
          }).filter(rect => rect.left < 0 || rect.right > rect.width))
          expect(clipped).toEqual([])
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, `remote-editor-dark-${width}.png`), fullPage: true, animations: 'disabled' })
          await manager.getByRole('button', { name: text.back, exact: true }).click()
        }
        expect(console.pageErrors).toEqual([])
        expect(console.warnings).toEqual([])
      } finally { await browser.close() }
    } finally { await scaffold.close() }
  } finally {
    if (unavailable.listening) {
      unavailable.closeAllConnections()
      await new Promise<void>((resolve, reject) => {
        unavailable.close((error) => { if (error === undefined) resolve(); else reject(error) })
      })
    }
    await mcp.close()
  }
}, 90_000)
