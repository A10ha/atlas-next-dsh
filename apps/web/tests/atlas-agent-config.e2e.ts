/** 真实 Atlas 组合中的角色生成、资源配置与原生试用。 @module */
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type { LlmModelInfo, LlmProviderInfo } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-atlas-agents'
import type {} from '@deepseek-ai/dsh-schedule'
import { MockAdapter, textResponse } from '../../../packages/core/agent-loop/tests/mock-adapter.ts'
import { startHttpMcpFixture } from '../../../packages/mcp/mcp-client/tests/http-fixture.ts'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage, writeComposerDraft } from './support.ts'

class RoleAdapter extends MockAdapter {
  override providerInfo(provider: string): LlmProviderInfo { return { id: provider, name: 'Role fixture' } }
  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve([{ provider, id: 'role-test', name: 'Role test' }])
  }
}

it('creates a role with AI assistance, adds its Skill and MCP, then tries the real composed role', async () => {
  const evidence = process.env.ATLAS_AGENT_EVIDENCE === undefined
    ? undefined
    : await mkdtemp(join(tmpdir(), 'atlas-agent-acceptance-'))
  if (evidence !== undefined) console.info('Atlas WebUI evidence:', evidence)
  const mcp = await startHttpMcpFixture()
  try {
    const scaffold = await launchWebScaffold({ deepSeekMissingCredential: true,
      extraOverlayPath: fileURLToPath(new URL('./atlas-agent-config.overlay.yml', import.meta.url)), profile: { packages: [{
        dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true,
      }] } })
    try {
      expect(scaffold.ctx.get('atlasRoles'), '角色服务需要在真实组合中成功激活').toBeDefined()
      expect(scaffold.ctx.get('atlasResources'), '资源服务需要在真实组合中成功激活').toBeDefined()
      expect(scaffold.ctx.settings.describe().find(entry => entry.ns === 'ui-settings-general')).toMatchObject({
        value: { hiddenSections: ['agent-presets', 'extensions', 'plugins'] },
      })
      const generatedPrompt = 'Compare the evidence, cite the sources, and never change files.'
      const adapter = new RoleAdapter([
        textResponse(JSON.stringify({ name: 'AI evidence analyst', description: 'Read and compare available evidence', prompt: generatedPrompt,
          template: 'standard', capabilities: ['read', 'web', 'skills'], skills: { mode: 'all', names: [] },
          mcp: { mode: 'none', names: [] }, delegates: [] })),
        textResponse('The role is ready to review evidence.'),
      ])
      scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter(['role-fixture'], adapter))
      await scaffold.ctx.agentDefaultModel.saveSelection({ provider: 'role-fixture', model: 'role-test' })
      await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd, 'Role configuration project')
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        await page.setViewportSize({ width: 1280, height: 900 })
        const console = watchConsole(page)
        const clientErrors: string[] = []
        page.on('console', (message) => { if (message.type() === 'error' || /api-remotes|failed|typert/iu.test(message.text())) clientErrors.push(message.text()) })
        await page.goto(scaffold.authenticatedUrl)
        try { await page.locator('[data-composer-input]').first().waitFor() }
        catch (cause) { throw new Error(`客户端启动失败：${JSON.stringify([...console.pageErrors, ...clientErrors])}\n${await page.locator('body').ariaSnapshot()}`, { cause }) }
        await page.getByRole('button', { name: 'Settings', exact: true }).click()
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        await expect.poll(() => settings.getByRole('button', { name: /^(Agent roles|Agent presets|Built-in plugins|Tools and extensions|Extensions|Plugins)$/u }).count()).toBe(0)
        await settings.getByRole('button', { name: 'Close', exact: true }).click()
        await page.getByRole('navigation', { name: 'Global panels', exact: true })
          .getByRole('button', { name: 'Agents and tools', exact: true }).click()
        const panel = page.locator('[data-atlas-agents]')
        expect(await page.getByRole('navigation', { name: 'Global panels', exact: true }).getByRole('button', { name: 'Plugins', exact: true }).count()).toBe(0)
        const navigation = panel.getByRole('navigation', { name: 'Tools and services', exact: true })
        const tabs = [
          ['roles', 'Agent roles'], ['skills', 'Skills'], ['mcp', 'MCP services'], ['plugins', 'Tools and plugins'],
        ] as const
        const headers: { left: number; top: number; font: string }[] = []
        for (const [id, name] of tabs) {
          await navigation.getByRole('button', { name, exact: true }).click()
          const heading = panel.getByRole('heading', { level: 1 })
          await heading.waitFor()
          headers.push(await heading.evaluate((element) => {
            const rect = element.getBoundingClientRect()
            return { left: rect.left, top: rect.top, font: getComputedStyle(element).fontSize }
          }))
          expect(await navigation.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThan(headers.at(-1)!.top)
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, `tabs-${id}-light.png`), fullPage: true, animations: 'disabled' })
          if (name === 'MCP services') {
            expect(await panel.getByRole('button', { name: 'Local programs', exact: true }).count()).toBe(0)
            expect(await panel.getByRole('button', { name: 'Add service', exact: true }).count()).toBe(1)
          }
        }
        expect(new Set(headers.map(value => value.font))).toEqual(new Set(['20px']))
        expect(Math.max(...headers.map(value => value.top)) - Math.min(...headers.map(value => value.top))).toBeLessThanOrEqual(1)
        expect(Math.max(...headers.map(value => value.left)) - Math.min(...headers.map(value => value.left))).toBeLessThanOrEqual(1)
        await navigation.getByRole('button', { name: 'Agent roles', exact: true }).click()
        const aiAction = panel.getByRole('button', { name: 'Create with AI', exact: true })
        await aiAction.hover()
        const tooltip = page.getByRole('tooltip').filter({ hasText: 'Create with AI' })
        await tooltip.waitFor()
        const tip = await tooltip.boundingBox()
        expect(tip).not.toBeNull()
        expect(tip!.x).toBeGreaterThanOrEqual(0)
        expect(tip!.x + tip!.width).toBeLessThanOrEqual(1280)
        await page.mouse.move(0, 0)
        await panel.getByRole('button', { name: 'Create role', exact: true }).click()
        await panel.getByRole('textbox', { name: 'Name', exact: true }).fill('Evidence researcher')
        await panel.getByRole('textbox', { name: 'Purpose', exact: true }).fill('Review sources without modifying files')
        await panel.getByRole('textbox', { name: 'Role instructions', exact: true }).fill('Keep my role name while improving these instructions.')
        await panel.getByRole('button', { name: 'Assist with AI', exact: true }).click()
        await panel.getByRole('textbox', { name: 'Describe your role', exact: true }).fill('Compare evidence, cite sources, and never change files.')
        await panel.getByRole('button', { name: 'Generate draft', exact: true }).click()
        await panel.getByRole('heading', { name: 'Review the generated draft', exact: true }).waitFor()
        expect(await page.getByRole('alert').filter({ hasText: /^Saved$/u }).count()).toBe(0)
        expect(await panel.getByRole('textbox', { name: 'Name', exact: true }).inputValue()).toBe('Evidence researcher')
        await panel.getByRole('button', { name: 'Apply instructions only', exact: true }).click()
        expect(await panel.getByRole('textbox', { name: 'Role instructions', exact: true }).inputValue()).toBe(generatedPrompt)
        expect(await panel.getByRole('textbox', { name: 'Name', exact: true }).inputValue()).toBe('Evidence researcher')
        expect(await panel.getByRole('heading', { name: 'Describe your role', exact: true }).count()).toBe(0)

        await panel.getByRole('button', { name: 'Manage Skills', exact: true }).click()
        await panel.getByRole('button', { name: 'Create Skill', exact: true }).click()
        await panel.getByRole('textbox', { name: 'Skill name', exact: true }).fill('evidence-review')
        await panel.getByRole('textbox', { name: 'Description', exact: true }).fill('Compare citations and distinguish evidence from assumptions.')
        await panel.getByRole('textbox', { name: 'SKILL.md', exact: true }).fill('Read the supplied sources and cite each factual conclusion.\n')
        await panel.getByRole('button', { name: 'Save', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).skills.some(skill => skill.name === 'evidence-review' && skill.managed)).toBe(true)
        await navigation.getByRole('button', { name: 'Agent roles', exact: true }).click()
        expect(await panel.getByRole('textbox', { name: 'Name', exact: true }).inputValue()).toBe('Evidence researcher')
        expect(await panel.getByRole('textbox', { name: 'Role instructions', exact: true }).inputValue()).toBe(generatedPrompt)
        await panel.getByRole('button', { name: 'Tools and plugins', exact: true }).click()
        const plugins = panel.locator('[data-plugin-panel]')
        await plugins.getByRole('button', { name: 'Add plugin', exact: true }).waitFor()
        await plugins.getByRole('button', { name: 'View Shell', exact: true }).click()
        await plugins.locator('[data-plugin-config]').waitFor()
        for (const width of [1280, 390]) {
          await page.setViewportSize({ width, height: 900 })
          if (width < 768) {
            const frame = page.locator('[data-sidebar-drawer]')
            await frame.waitFor({ state: 'attached' })
            if (!await frame.evaluate(element => element.hasAttribute('data-sidebar-collapsed'))) {
              await page.locator('[data-sidebar-mask]').click({ position: { x: width - 10, y: 450 } })
            }
            await page.locator('[data-sidebar-drawer][data-sidebar-collapsed]').waitFor({ state: 'attached' })
          }
          await plugins.locator('[data-plugin-config]').waitFor()
          const clippedInputs = await plugins.locator('[data-plugin-config] input').evaluateAll(elements => elements
            .map((element) => {
              const rect = element.getBoundingClientRect()
              return { left: rect.left, right: rect.right, width: window.innerWidth }
            })
            .filter(rect => rect.left < 0 || rect.right > rect.width))
          expect(clippedInputs).toEqual([])
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, `unified-tools-${width}.png`), fullPage: true, animations: 'disabled' })
        }
        await page.setViewportSize({ width: 1280, height: 900 })
        await panel.getByRole('button', { name: 'Agent roles', exact: true }).click()
        expect(await panel.getByRole('textbox', { name: 'Name', exact: true }).inputValue()).toBe('Evidence researcher')
        await panel.getByRole('combobox', { name: 'Skills', exact: true }).click()
        await page.getByRole('option', { name: 'Selected only', exact: true }).click()
        await panel.getByRole('checkbox', { name: 'evidence-review', exact: true }).check()

        await panel.getByRole('button', { name: 'Manage MCP', exact: true }).click()
        await panel.getByRole('button', { name: 'Add service', exact: true }).click()
        await panel.getByRole('textbox', { name: 'Name', exact: true }).fill('Local evidence MCP')
        await panel.getByRole('textbox', { name: 'Server URL', exact: true }).fill(mcp.url)
        await panel.getByRole('button', { name: 'Save', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).servers.length).toBe(1)
        expect(mcp.calls).toEqual([])
        await panel.getByRole('button', { name: 'Test connection', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).statuses[0]?.status).toBe('connected')
        const tested = (await scaffold.ctx.atlasResources.catalog()).statuses[0]
        const discovered = tested?.tools[0]?.name
        if (discovered === undefined) {
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'failure-mcp.png'), fullPage: true })
          throw new Error(`MCP 握手后没有发现工具：${JSON.stringify(tested)}\n${await panel.ariaSnapshot()}`)
        }
        expect(discovered).toMatch(/^mcp__.+__ping$/u)
        await panel.getByText(discovered, { exact: true }).waitFor()
        expect(mcp.calls).toEqual([])
        await panel.getByRole('button', { name: 'Add header', exact: true }).click()
        await panel.getByRole('textbox', { name: 'Headers Key 1', exact: true }).fill('X-Draft-Header')
        await panel.getByRole('textbox', { name: 'Headers Value 1', exact: true }).fill('keep this unsaved value')
        await navigation.getByRole('button', { name: 'Agent roles', exact: true }).click()
        await panel.getByRole('button', { name: 'Manage MCP', exact: true }).click()
        expect(await panel.getByRole('textbox', { name: 'Headers Value 1', exact: true }).inputValue()).toBe('keep this unsaved value')
        expect((await scaffold.ctx.atlasResources.catalog()).servers[0]?.headers).toEqual({})
        await panel.getByRole('button', { name: 'Delete', exact: true }).click()
        await page.getByRole('dialog', { name: 'Delete this service?', exact: true })
          .getByRole('button', { name: 'Cancel', exact: true }).click()
        expect((await scaffold.ctx.atlasResources.catalog()).servers).toHaveLength(1)
        await navigation.getByRole('button', { name: 'Agent roles', exact: true }).click()
        await panel.getByRole('combobox', { name: 'MCP services', exact: true }).click()
        await page.getByRole('option', { name: 'Selected only', exact: true }).click()
        await panel.getByRole('checkbox', { name: 'Local evidence MCP', exact: true }).check()
        await panel.getByRole('button', { name: 'Check configuration', exact: true }).click()
        await panel.getByRole('status').filter({ hasText: 'Configuration is ready' }).waitFor()
        await panel.getByRole('textbox', { name: 'Purpose', exact: true }).fill('Review evidence and sources without modifying files')
        expect(await panel.getByRole('status').count()).toBe(0)
        await panel.getByRole('button', { name: 'Check configuration', exact: true }).click()
        await panel.getByRole('status').filter({ hasText: 'Configuration is ready' }).waitFor()
        await panel.getByRole('button', { name: 'Save', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasRoles.catalog()).roles.some(role => role.name === 'Evidence researcher' && role.revision === 1)).toBe(true)
        const saved = (await scaffold.ctx.atlasRoles.catalog()).roles.find(role => role.name === 'Evidence researcher')
        if (saved === undefined) throw new Error('角色保存后未出现在原生目录')
        expect(saved.skills).toEqual({ mode: 'selected', names: ['evidence-review'] })
        expect(saved.mcp.names).toHaveLength(1)
        expect(saved.prompt).toBe(generatedPrompt)
        await expect.poll(() => panel.getByRole('button', { name: 'Save', exact: true }).isEnabled()).toBe(true)
        if (evidence !== undefined) {
          await page.getByRole('alert').filter({ hasText: /^Saved$/u }).waitFor({ state: 'hidden' })
          await page.screenshot({ path: join(evidence, 'light-editor.png'), fullPage: true, animations: 'disabled' })
        }
        const goldenPath = fileURLToPath(new URL('./expected/atlas-agent-config/role.expected.md', import.meta.url))
        if (scaffold.mode === 'refresh') await mkdir(dirname(goldenPath), { recursive: true })
        await compareOrRefreshGolden(goldenPath,
          await captureStableAria(page, '[data-atlas-agents]', scaffold.workspaceCwd), scaffold.mode)

        await panel.getByRole('button', { name: 'Delete', exact: true }).click()
        await page.getByRole('dialog', { name: 'Delete this role?', exact: true }).getByRole('button', { name: 'Cancel', exact: true }).click()
        await panel.getByRole('button', { name: 'Back', exact: true }).click()
        await panel.getByRole('searchbox', { name: 'Search roles by name or purpose', exact: true }).fill('no-such-role')
        await panel.getByText('No matching items', { exact: true }).waitFor()
        await panel.getByRole('button', { name: 'Clear filters', exact: true }).click()
        const roleRow = panel.locator('article').filter({ hasText: 'Evidence researcher' })
        await roleRow.getByRole('button', { name: 'More Evidence researcher', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Set as default', exact: true }).click()
        await expect.poll(() => scaffold.ctx.agentPresets.defaultId).toBe(saved.id)
        const project = page.getByRole('treeitem').filter({ hasText: 'Role configuration project' }).first()
        await project.hover()
        await project.getByRole('button', { name: 'New session in Role configuration project', exact: true }).click()
        const picker = page.getByTitle('Choose the agent preset for your new task', { exact: true })
        await picker.waitFor()
        await expect.poll(() => picker.innerText()).toContain('Evidence researcher')
        await picker.click()
        await page.getByRole('menuitem', { name: /Evidence researcher/ }).waitFor()
        await page.keyboard.press('Escape')

        await page.getByRole('button', { name: 'Settings', exact: true }).click()
        await expect.poll(() => settings.getByRole('button', { name: /^(Agent roles|Agent presets|Built-in plugins|Tools and extensions|Extensions|Plugins)$/u }).count()).toBe(0)
        await settings.getByRole('button', { name: 'Close', exact: true }).click()
        await page.getByRole('navigation', { name: 'Global panels', exact: true })
          .getByRole('button', { name: 'Agents and tools', exact: true }).click()
        await panel.locator('article').filter({ hasText: 'Evidence researcher' }).getByRole('button', { name: 'Try role', exact: true }).click()
        await page.locator('[data-composer-input]').first().waitFor()
        const settled = scaffold.whenTurnSettled()
        await writeComposerDraft(page, page.locator('[data-composer-input]').first(), 'Review the evidence using this role.')
        await page.locator('[data-composer-input]').first().press('Enter')
        await settled
        await page.getByText('The role is ready to review evidence.', { exact: true }).waitFor()
        expect(adapter.requests).toHaveLength(2)
        expect(adapter.requests[0]?.tools ?? []).toEqual([])
        expect(JSON.stringify(adapter.requests[1]?.messages)).toContain(generatedPrompt)
        const trialTools = adapter.requests[1]?.tools?.map(tool => tool.name) ?? []
        const trialResources = await scaffold.ctx.atlasResources.catalog()
        const forbidden = new Set(['write', 'edit', 'apply_patch', 'bash', 'pwsh', 'subagent', 'subagent_fork',
          'list_subagent_models', 'workflow', 'send_message', 'interrupt_agent', 'list_agents',
          'schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit'])
        expect(trialTools.filter(name => forbidden.has(name))).toEqual([])
        try { await page.getByRole('button', { name: 'Return to role editor', exact: true }).click() }
        catch (cause) {
          const agents = scaffold.ctx.agents.list().map(agent => ({
            id: agent.id, preset: scaffold.ctx.agentPresets.composedPreset(agent.ctx),
          }))
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'failure-return.png'), fullPage: true })
          throw new Error(`原生试用缺少返回入口：${JSON.stringify(agents)}\n${await page.locator('body').ariaSnapshot()}`, { cause })
        }
        await panel.waitFor()
        expect(await panel.getByRole('textbox', { name: 'Name', exact: true }).inputValue()).toBe('Evidence researcher')
        await panel.getByRole('button', { name: 'Back', exact: true }).click()

        await page.getByRole('button', { name: 'Automation tasks', exact: true }).click()
        const manager = page.getByTestId('task-manager-page')
        await manager.getByRole('button', { name: 'Choose a creation method', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Create manually', exact: true }).click()
        const taskDialog = page.getByRole('dialog', { name: 'Create manually', exact: true })
        await taskDialog.getByRole('textbox', { name: 'Automation task name', exact: true }).fill('Evidence role automation')
        await taskDialog.getByRole('textbox', { name: 'Automation task instruction', exact: true }).fill('Review newly supplied evidence.')
        await taskDialog.getByRole('button', { name: /^Agent role /u }).click()
        if (process.env.ATLAS_UI_REVIEW_DIR) {
          await page.getByRole('menuitem', { name: 'Evidence researcher', exact: true }).waitFor()
          await page.screenshot({ path: join(process.env.ATLAS_UI_REVIEW_DIR, 'automation-create.png'), animations: 'disabled' })
        }
        await page.getByRole('menuitem', { name: 'Evidence researcher', exact: true }).click()
        await taskDialog.getByRole('button', { name: 'Create', exact: true }).click()
        const taskDetail = manager.getByRole('complementary', { name: 'Task details', exact: true })
        await taskDetail.getByRole('heading', { name: 'Evidence role automation', exact: true }).waitFor()
        const savedNativeScheduleCatalog = await scaffold.ctx.schedule.catalog()
        const nativeTask = savedNativeScheduleCatalog.find(task => task.title === 'Evidence role automation')
        if (nativeTask === undefined || nativeTask.target.kind !== 'new_once') throw new Error('原生自动化任务未保存新会话目标')
        expect(nativeTask.target.create.agentPreset).toBe(saved.id)
        await taskDetail.getByRole('button', { name: 'Edit', exact: true }).click()
        expect(await taskDetail.getByRole('button', { name: /^Agent role /u }).innerText()).toContain('Evidence researcher')
        if (evidence !== undefined) {
          await taskDetail.getByRole('button', { name: /^Agent role /u }).scrollIntoViewIfNeeded()
          await page.screenshot({ path: join(evidence, 'automation-role.png'), fullPage: true, animations: 'disabled' })
        }
        await taskDetail.getByRole('button', { name: 'Cancel', exact: true }).click()
        expect(adapter.requests).toHaveLength(2)
        await page.getByRole('navigation', { name: 'Global panels', exact: true })
          .getByRole('button', { name: 'Agents and tools', exact: true }).click()
        await panel.waitFor()

        await panel.locator('article').filter({ hasText: 'Evidence researcher' })
          .getByRole('button', { name: 'More Evidence researcher', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click()
        expect(await panel.getByRole('textbox', { name: 'Name', exact: true }).inputValue()).toBe('Evidence researcher · Copy')
        await panel.getByRole('switch', { name: 'Offer this role in conversation pickers', exact: true }).click()
        expect(await panel.getByRole('button', { name: 'Save and try', exact: true }).isDisabled()).toBe(true)
        await panel.getByRole('button', { name: 'Save', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasRoles.catalog()).roles.some(role => role.name === 'Evidence researcher · Copy' && !role.enabled)).toBe(true)
        await panel.getByRole('button', { name: 'Back', exact: true }).click()
        await panel.getByRole('combobox', { name: 'Role status', exact: true }).click()
        await page.getByRole('option', { name: 'Disabled', exact: true }).click()
        const copyRow = panel.locator('article').filter({ hasText: 'Evidence researcher · Copy' })
        expect(await copyRow.getByRole('button', { name: 'Try role', exact: true }).isDisabled()).toBe(true)
        await copyRow.getByRole('button', { name: /Evidence researcher · Copy Disabled/u }).click()
        await panel.getByRole('button', { name: 'Delete', exact: true }).click()
        await page.getByRole('dialog', { name: 'Delete this role?', exact: true }).getByRole('button', { name: 'Delete', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasRoles.catalog()).roles.some(role => role.name === 'Evidence researcher · Copy')).toBe(false)

        await page.getByRole('button', { name: 'Settings', exact: true }).click()
        await settings.getByRole('button', { name: 'General', exact: true }).click()
        await settings.getByRole('button', { name: 'Dark', exact: true }).click()
        await settings.getByRole('button', { name: 'Close', exact: true }).click()
        if (evidence !== undefined) await page.getByRole('alert').filter({ hasText: /^Saved$/u }).waitFor({ state: 'hidden' })
        await panel.locator('article').filter({ hasText: 'Evidence researcher' }).getByRole('button', { name: /^Evidence researcher/u }).click()
        expect(await panel.getByRole('switch', { name: 'Offer this role in conversation pickers', exact: true }).isDisabled()).toBe(true)
        for (const width of [1440, 1280, 1024, 390]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
          if (width < 768) {
            const frame = page.locator('[data-sidebar-drawer]')
            if (!await frame.evaluate(element => element.hasAttribute('data-sidebar-collapsed'))) {
              await page.locator('[data-sidebar-mask]').click({ position: { x: width - 10, y: 450 } })
            }
            await page.locator('[data-sidebar-drawer][data-sidebar-collapsed]').waitFor({ state: 'attached' })
          }
          await panel.locator('[data-config-body]').evaluate((element) => { element.scrollTop = 0 })
          expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
          const saveRect = await panel.getByRole('button', { name: 'Save', exact: true }).boundingBox()
          expect(saveRect).not.toBeNull()
          expect(saveRect!.y).toBeGreaterThanOrEqual(0)
          expect(saveRect!.y + saveRect!.height).toBeLessThanOrEqual(width === 390 ? 844 : 900)
          expect(await panel.getByRole('textbox', { name: 'Name', exact: true }).inputValue()).toBe('Evidence researcher')
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, `dark-editor-${width}.png`), fullPage: true, animations: 'disabled' })
        }
        await page.setViewportSize({ width: 1280, height: 900 })
        await panel.getByRole('button', { name: 'Back', exact: true }).click()
        for (const width of [1280, 390]) {
          await page.setViewportSize({ width, height: 900 })
          if (width < 768) {
            const frame = page.locator('[data-sidebar-drawer]')
            await frame.waitFor({ state: 'attached' })
            if (!await frame.evaluate(element => element.hasAttribute('data-sidebar-collapsed'))) {
              await page.locator('[data-sidebar-mask]').click({ position: { x: width - 10, y: 450 } })
            }
            await page.locator('[data-sidebar-drawer][data-sidebar-collapsed]').waitFor({ state: 'attached' })
            await page.getByRole('dialog', { name: 'Navigation', exact: true }).waitFor({ state: 'hidden' })
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
          await panel.getByRole('button', { name: 'Create role', exact: true }).scrollIntoViewIfNeeded()
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, `dark-list-${width}.png`), fullPage: true, animations: 'disabled' })
          for (const [id, name] of tabs) {
            await navigation.getByRole('button', { name, exact: true }).click()
            await panel.getByRole('heading', { level: 1 }).waitFor()
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
            if (evidence !== undefined) await page.screenshot({ path: join(evidence, `tabs-${id}-dark-${width}.png`), fullPage: true, animations: 'disabled' })
          }
          await navigation.getByRole('button', { name: 'Agent roles', exact: true }).click()

        }
        expect(trialTools, JSON.stringify({ trialTools, statuses: trialResources.statuses })).toContain(discovered)
        expect(console.pageErrors).toEqual([])
        expect(console.warnings).toEqual([])
      } finally { await browser.close() }
    } finally { await scaffold.close() }
  } finally { await mcp.close() }
})
