/** 正式 Atlas 扩展组合的隔离 WebUI 验收，模型与公共索引使用受控夹具。 @module */
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { FiberState } from '@deepseek-ai/cordis'
import type { LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-atlas-agents'
import type {} from '@deepseek-ai/dsh-atlas-agents/purge'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-plugin-market'
import type {} from '@deepseek-ai/dsh-permission-presets'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { MockAdapter, textResponse, toolCallResponse } from '../../../packages/core/agent-loop/tests/mock-adapter.ts'
import { communityPluginFixtures, communityPlugins } from './atlas-plugin-fixtures.ts'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, SCAFFOLD_DEFAULTS_BUNDLE, watchConsole } from './scaffold.ts'
import { expandTurnProcesses, revealNavigationDrawer, writeComposerDraft, ZH_BROWSER_LOCALE } from './support.ts'

const evidence = fileURLToPath(new URL('../../../atlas/evidence/plugin-integration-20261111/', import.meta.url))
const browserExecutable = [
  '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].find(path => existsSync(path))

class BrowserAdapter extends MockAdapter {
  override providerInfo(provider: string): LlmProviderInfo { return { id: provider, name: 'Atlas controlled browser' } }
  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve([{ provider, id: 'browser-vision', name: 'Browser vision fixture' }])
  }
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { ...await super.resolveModel(provider, model), inputModalities: ['text', 'image'] }
  }
}

async function screenshot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(evidence, `${name}.png`), fullPage: true, animations: 'disabled' })
}

async function golden(page: Page, selector: string, name: string, scaffold: Awaited<ReturnType<typeof launchWebScaffold>>): Promise<void> {
  const path = fileURLToPath(new URL(`./expected/atlas-extensions/${name}.expected.md`, import.meta.url))
  if (scaffold.mode === 'refresh') await mkdir(dirname(path), { recursive: true })
  await compareOrRefreshGolden(path, await captureStableAria(page, selector, scaffold.workspaceCwd), scaffold.mode)
}

async function openRoles(page: Page): Promise<void> {
  await revealNavigationDrawer(page, 'zh')
  await page.getByRole('navigation', { name: '全局面板', exact: true }).getByRole('button', { name: 'Agent 与工具', exact: true }).click()
  await page.locator('[data-atlas-agents]').waitFor()
  await page.locator('[data-atlas-agents]').getByRole('button', { name: 'Agent 角色', exact: true }).click()
}

it('loads profile-installed external bundles and exercises explicit browser and Purge modes through the real Atlas WebUI', async () => {
  if (browserExecutable === undefined) throw new Error('原生浏览器验收需要已安装 Chromium；不能将缺少截图验证记作通过')
  await mkdir(evidence, { recursive: true })
  const temporary = await realpath(await mkdtemp(join(tmpdir(), 'atlas-extension-web-')))
  const requests: string[] = []
  const server = createServer((request, response) => {
    requests.push(request.url ?? '/')
    if (request.url === '/catalog.json') {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ format: 1, title: { zh: '隔离验收目录', en: 'Controlled acceptance catalog' }, plugins: [] }))
      return
    }
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end('<!doctype html><html lang="zh"><meta charset="utf-8"><title>Atlas 浏览器验收</title><style>body{font:24px system-ui;padding:64px;background:#edf4ff;color:#163466}article{padding:32px;border:3px solid #5478c6;border-radius:20px;background:white}</style><article><h1>Atlas 原生浏览器截图</h1><p>这是本地静态页面，没有账号、Cookie 或远程模型调用。</p><p>页面标记：atlas-browser-acceptance</p></article></html>')
  })
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('验收服务器没有可用地址')
    const origin = `http://127.0.0.1:${address.port}`
    const overlay = join(temporary, 'extensions.overlay.yml')
    await writeFile(overlay, JSON.stringify([
      { id: 'atlas-browser', config: { headless: true, executablePath: browserExecutable, toolCallTimeoutMs: 20000 } },
      { id: 'atlas-agents', config: { managedSkillDirectory: join(temporary, 'skills'), discovery: { scanHome: temporary } } },
      { id: 'plugin-market', config: { indexes: [`${origin}/catalog.json`] } },
    ]))
    const scaffold = await launchWebScaffold({ deepSeekMissingCredential: true,
      extraOverlayPath: [fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)), overlay],
      profile: { bundles: ['@deepseek-ai/dsh-atlas-app'], packages: await communityPluginFixtures() } })
    try {
      expect(scaffold.ctx.profileContext.startedBundles.filter(name => name !== SCAFFOLD_DEFAULTS_BUNDLE))
        .toEqual([...PROFILE_TEMPLATES.atlas!.bundles, ...communityPlugins])
      const mounted = [...scaffold.ctx.loader.entries()].filter(entry => entry.options.name === 'dsh-context')
      expect(mounted).toHaveLength(1)
      expect(mounted[0]?.fiber?.state).toBe(FiberState.ACTIVE)
      const catalog = await scaffold.ctx.atlasRoles.catalog(scaffold.workspaceCwd)
      expect(catalog.builtInRoleIds).toEqual(expect.arrayContaining(['browser', 'purge']))
      const skillEvidence: { name: string; provider: string; bytes: number; reference: string }[] = []
      for (const provider of ['answer-me-with-html', 'huashu-nuwa', 'huashu-design']) {
        const found = (await scaffold.ctx.skills.list({ cwd: scaffold.workspaceCwd })).find(skill => skill.provider === provider)
        if (found === undefined || found.path === undefined) throw new Error(`外部 Skill 没有发现：${provider}`)
        const definition = await scaffold.ctx.skills.get(found.name, { cwd: scaffold.workspaceCwd })
        expect(definition?.content.length).toBeGreaterThan(500)
        expect(catalog.resources.skills.find(skill => skill.name === found.name && skill.path === found.path))
          .toMatchObject({ effective: true, managed: false })
        const referenceDirectory = join(dirname(found.path), 'references')
        const references = await readdir(referenceDirectory, { recursive: true })
        const reference = references.find(name => name.endsWith('.md'))
        if (reference === undefined) throw new Error(`Skill 缺少配套参考文件：${provider}`)
        expect((await readFile(join(referenceDirectory, reference), 'utf8')).length).toBeGreaterThan(0)
        expect(await scaffold.ctx.atlasResources.readSkill(found.path, scaffold.workspaceCwd)).toContain(definition!.content.trim())
        skillEvidence.push({ name: found.name, provider, bytes: definition!.content.length, reference })
      }
      const adapter = new BrowserAdapter([
        toolCallResponse('browser-navigation', 'mcp__playwright-mcp__browser_navigate', { url: `${origin}/page` }),
        toolCallResponse('browser-screenshot', 'mcp__playwright-mcp__browser_take_screenshot', { type: 'png' }),
        (request) => {
          const result = request.messages.findLast(message => message.role === 'tool' && message.toolCallId === 'browser-screenshot')
          const text = result?.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('') ?? ''
          const path = text.match(/\[Screenshot of viewport\]\(([^)]+)\)/u)?.[1]
          if (path === undefined) throw new Error('原生工具未返回截图文件路径')
          return textResponse(`已核对本地页面与原生浏览器截图。\n\n![原生浏览器截图](<${path}>)`)
        },
      ])
      scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter(['atlas-extension-fixture'], adapter))
      await scaffold.ctx.agentDefaultModel.saveSelection({ provider: 'atlas-extension-fixture', model: 'browser-vision' })
      await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd, '扩展验收项目')
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, timezoneId: 'Asia/Shanghai', viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
        const consoleState = watchConsole(page), errors: string[] = []
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
        await page.goto(scaffold.authenticatedUrl)
        try { await page.locator('[data-composer-input]').first().waitFor() }
        catch (cause) { throw new Error(`正式扩展组合客户端未启动：${JSON.stringify([...consoleState.pageErrors, ...errors])}`, { cause }) }
        await openRoles(page)
        const panel = page.locator('[data-atlas-agents]')
        await panel.getByRole('button', { name: 'Skills', exact: true }).click()
        for (const name of ['answer-me-with-html', 'huashu-nuwa', 'huashu-design']) {
          await panel.getByText(name, { exact: true }).waitFor()
        }
        await screenshot(page, 'installed-skills-zh-light-desktop')
        await panel.getByRole('button', { name: 'Agent 角色', exact: true }).click()
        await panel.getByRole('searchbox').fill('Purge')
        const purge = panel.locator('article').filter({ hasText: 'Purge 工作模式' })
        await purge.locator('button').first().click()
        await panel.getByText('这是内置工作模式，请在会话中选择使用', { exact: true }).waitFor()
        expect(await panel.getByRole('textbox', { name: '名称', exact: true }).isDisabled()).toBe(true)
        expect(await panel.getByRole('button', { name: '保存', exact: true }).count()).toBe(0)
        await golden(page, '[data-atlas-agents]', 'purge-readonly', scaffold)
        await screenshot(page, 'purge-readonly-zh-light-desktop')
        await panel.getByRole('button', { name: '试用角色', exact: true }).click()
        await expect.poll(() => scaffold.ctx.agents.list().find(agent => scaffold.ctx.agentPresets.composedPreset(agent.ctx) === 'purge')).not.toBeUndefined()
        const active = scaffold.ctx.agents.list().find(agent => scaffold.ctx.agentPresets.composedPreset(agent.ctx) === 'purge')!
        await expect.poll(() => scaffold.ctx.permissionPresets.current(active.session)).toBe('danger-full-access')
        await page.locator('[aria-label*="完全权限"]').first().waitFor()
        const composer = page.locator('[data-composer-input]').first()
        await writeComposerDraft(page, composer, '/purge off'); await composer.press('Enter')
        try {
          await expect.poll(() => scaffold.ctx.permissionPresets.current(active.session), { timeout: 10000 }).not.toBe('danger-full-access')
        } catch (error) {
          await writeFile(join(evidence, 'failure-purge-command.json'), JSON.stringify({
            permission: scaffold.ctx.permissionPresets.current(active.session), modelCalls: adapter.requests.length,
            events: active.session.snapshotEvents(), aria: await page.locator('body').ariaSnapshot(),
          }, null, 2) + '\n')
          await screenshot(page, 'failure-purge-command')
          throw error
        }
        await page.locator('[aria-label*="完全权限"]').first().waitFor({ state: 'hidden' })
        expect(scaffold.ctx.sessionProjections.snapshot(active.session).values.atlasPurge).toEqual({ active: false })
        expect(active.session.snapshotEvents().findLast(event => event.type === 'command/done'))
          .toMatchObject({ data: { kind: 'success', text: 'Purge 已关闭；使用原有权限与提示词。' } })
        await screenshot(page, 'purge-off-zh-light-desktop')
        await writeComposerDraft(page, composer, '/purge on'); await composer.press('Enter')
        await expect.poll(() => scaffold.ctx.permissionPresets.current(active.session), { timeout: 10000 }).toBe('danger-full-access')
        await page.locator('[aria-label*="完全权限"]').first().waitFor()
        expect(scaffold.ctx.sessionProjections.snapshot(active.session).values.atlasPurge).toEqual({ active: true })
        expect(active.session.snapshotEvents().findLast(event => event.type === 'command/done')).toMatchObject({ data: { kind: 'success' } })
        expect(adapter.requests).toHaveLength(0)
        await screenshot(page, 'purge-active-zh-light-desktop')
        await writeComposerDraft(page, composer, '/purge off'); await composer.press('Enter')
        await expect.poll(() => scaffold.ctx.permissionPresets.current(active.session)).not.toBe('danger-full-access')
        await openRoles(page)
        await panel.getByRole('button', { name: '返回', exact: true }).click()
        await panel.getByRole('searchbox').fill('浏览器')
        await panel.locator('article').filter({ hasText: '浏览器助理' }).getByRole('button', { name: '试用角色', exact: true }).click()
        const settled = scaffold.whenTurnSettled()
        await writeComposerDraft(page, composer, '访问本地验收页面，核对截图。'); await composer.press('Enter')
        const sessionId = await settled
        await page.getByText('已核对本地页面与原生浏览器截图。', { exact: true }).waitFor()
        expect(adapter.requests).toHaveLength(3)
        expect(adapter.requests[0]?.tools?.some(tool => tool.name === 'mcp__playwright-mcp__browser_take_screenshot')).toBe(true)
        const agent = scaffold.ctx.agents.get(sessionId)
        if (agent === undefined) throw new Error('浏览器会话没有活动 Agent')
        const navigation = agent.session.snapshotEvents().find(event => event.type === 'tool/result'
          && event.data.message.toolCallId === 'browser-navigation')
        expect(navigation).toMatchObject({ data: { message: { isError: false } } })
        expect(JSON.stringify(navigation)).toContain('Page Title: Atlas 浏览器验收')
        const result = agent.session.snapshotEvents().find(event => event.type === 'tool/result'
          && event.data.message.toolCallId === 'browser-screenshot')
        if (result?.type !== 'tool/result') throw new Error('截图工具没有持久化结果')
        const storedImage = result.data.message.content.find(block => block.type === 'image')
        if (storedImage?.type !== 'image') throw new Error('原生截图没有保存为会话图片附件')
        const binary = await scaffold.ctx.attachments.readImage(storedImage.attachment)
        expect(binary.data.byteLength).toBeGreaterThan(100)
        await writeFile(join(evidence, 'native-browser-page.png'), binary.data)
        await expandTurnProcesses(page)
        const image = page.getByRole('img', { name: '原生浏览器截图', exact: true })
        try { await image.waitFor() }
        catch (error) {
          await screenshot(page, 'failure-browser-preview')
          await writeFile(join(evidence, 'failure-browser-preview.aria.txt'), await page.locator('body').ariaSnapshot())
          throw error
        }
        await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(100)
        await image.click()
        const preview = page.getByRole('dialog', { name: '图片预览', exact: true })
        await preview.waitFor()
        await golden(page, '[role="dialog"]', 'browser-preview', scaffold)
        await screenshot(page, 'browser-screenshot-preview-zh-light-desktop')
        await preview.getByRole('button', { name: '关闭图片预览', exact: true }).click()
        await page.getByRole('tab', { name: '上下文', exact: true }).click()
        await page.getByText('当前上下文', { exact: true }).waitFor()
        await screenshot(page, 'context-session-zh-light-desktop')
        await page.getByRole('tab', { name: '对话', exact: true }).click()
        await openRoles(page)
        await panel.getByRole('button', { name: '工具与插件', exact: true }).click()
        await page.getByRole('tab', { name: '发现', exact: true }).click()
        await page.getByText('隔离验收目录', { exact: true }).waitFor()
        await page.getByRole('button', { name: '切换插件索引，当前为 隔离验收目录', exact: true }).click()
        expect(await scaffold.ctx.pluginMarket.search(`${origin}/catalog.json`, { sort: { kind: 'index' }, offset: 0, limit: 10 }))
          .toMatchObject({ total: 0, entries: [], title: { zh: '隔离验收目录', en: 'Controlled acceptance catalog' } })
        expect(requests).toContain('/catalog.json')
        await page.getByRole('menuitem', { name: '管理索引源…', exact: true }).click()
        const sources = page.getByRole('dialog', { name: '索引源', exact: true })
        await sources.waitFor()
        expect(await sources.textContent()).toContain(`${origin}/catalog.json`)
        await screenshot(page, 'market-sources-zh-light-desktop')
        await sources.getByRole('button', { name: '关闭', exact: true }).click()
        for (const theme of ['dark', 'light'] as const) {
          await page.emulateMedia({ colorScheme: theme })
          await page.waitForFunction(dark => document.body.hasAttribute('data-ds-dark-theme') === dark, theme === 'dark')
          await page.setViewportSize({ width: 390, height: 844 })
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
          await screenshot(page, `extensions-market-zh-${theme}-390`)
        }
        expect(consoleState.pageErrors).toEqual([])
        expect(errors).toEqual([])
        await writeFile(join(evidence, 'checks-browser.json'), JSON.stringify({
          observedAt: new Date().toISOString(), snapshotMode: scaffold.mode,
          command: `rtk proxy env DSH_SNAPSHOT=${scaffold.mode} pnpm --config.verifyDepsBeforeRun=false exec vitest run --config vitest.web.config.ts apps/web/tests/atlas-extensions.e2e.ts -t 'loads the shipped'`,
          bundles: PROFILE_TEMPLATES.atlas!.bundles, skills: skillEvidence,
          context: { host: true, client: true, sessionEntry: true },
          purge: { readOnly: true, trial: true, nativePermissions: true, onOff: true },
          browser: { nativeNavigate: true, nativeScreenshot: true, persistedImage: true,
            preview: 'native Markdown image and original-image dialog', screencast: false,
            width: storedImage.attachment.width, height: storedImage.attachment.height, bytes: binary.data.byteLength },
          market: { controlledIndex: true, configuredSources: true, installedNewPlugins: false },
          model: { controlled: true, calls: adapter.requests.length, paidCalls: 0 }, requests,
          pageErrors: consoleState.pageErrors, consoleErrors: errors,
        }, null, 2) + '\n')
      } finally { await browser.close() }
    } finally { await scaffold.close() }
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => { server.close((error) => { if (error === undefined) resolve(); else reject(error) }) })
    await rm(temporary, { recursive: true, force: true })
  }
})

it.skipIf(process.env.ATLAS_CLI_ACCEPTANCE_LOG === undefined)('opens the isolated CLI atlas profile without a model call', async () => {
  const text = await readFile(process.env.ATLAS_CLI_ACCEPTANCE_LOG!, 'utf8')
  const authenticated = text.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+/u)?.[0]
  if (authenticated === undefined) throw new Error('临时 CLI 启动日志中没有可用访问地址')
  await mkdir(evidence, { recursive: true })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
    const tripwire = watchConsole(page), errors: string[] = []
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await page.goto(authenticated)
    await page.locator('[data-composer-input]').first().waitFor()
    await openRoles(page)
    const panel = page.locator('[data-atlas-agents]')
    await panel.getByRole('searchbox').fill('Purge')
    await panel.locator('article').filter({ hasText: 'Purge 工作模式' }).locator('button').first().click()
    await panel.getByText('这是内置工作模式，请在会话中选择使用', { exact: true }).waitFor()
    expect(await panel.getByRole('textbox', { name: '名称', exact: true }).isDisabled()).toBe(true)
    await screenshot(page, 'cli-atlas-purge-readonly-zh-light-desktop')
    await panel.getByRole('button', { name: 'Skills', exact: true }).click()
    await panel.getByRole('searchbox', { name: '搜索 Skills', exact: true }).fill('huashu')
    await panel.getByText('huashu-design', { exact: true }).waitFor()
    await panel.getByText('huashu-nuwa', { exact: true }).waitFor()
    await screenshot(page, 'cli-atlas-huashu-skills-zh-light-desktop')
    await panel.getByRole('searchbox', { name: '搜索 Skills', exact: true }).fill('answer-me-with-html')
    await panel.getByText('answer-me-with-html', { exact: true }).waitFor()
    await screenshot(page, 'cli-atlas-html-skill-zh-light-desktop')
    expect(tripwire.pageErrors).toEqual([])
    expect(errors).toEqual([])
    await writeFile(join(evidence, 'checks-cli-browser.json'), JSON.stringify({
      observedAt: new Date().toISOString(), launch: 'dsh --profile atlas', isolatedHome: true,
      isolationNote: 'DSH_HOME does not isolate native default Skill roots; screenshots filter to the installed external packages.',
      roles: true, sourceModesReadOnly: true, installedSkillsVisible: true, paidModelCalls: 0,
      pageErrors: tripwire.pageErrors, consoleErrors: errors,
    }, null, 2) + '\n')
  } finally { await browser.close() }
})
