/** 配置档安装的社区插件及其原生设置导航回归。 @module */
import { mkdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import { communityPluginFixtures, communityPlugins } from './atlas-plugin-fixtures.ts'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, seedSession, selectedSessionFixture, watchConsole } from './scaffold.ts'
import { revealNavigationDrawer, ZH_BROWSER_LOCALE } from './support.ts'

it('lists profile-installed community bundles and opens dsh-context settings', async () => {
  const scaffold = await launchWebScaffold({
    deepSeekMissingCredential: true,
    extraOverlayPath: fileURLToPath(new URL('./atlas-agent-config.overlay.yml', import.meta.url)),
    profile: {
      bundles: ['@deepseek-ai/dsh-atlas-app'],
      packages: await communityPluginFixtures(),
    },
  })
  try {
    const fixture = await selectedSessionFixture(fileURLToPath(new URL('../../../snapshots/web/deepseek-messages-chat/session.v4.jsonl', import.meta.url)))
    const sessionId = await seedSession(scaffold, await readFile(fixture, 'utf8'), 'atlas-desktop-plugin-settings')
    const bundles = await scaffold.ctx.pluginManager.listBundles()
    for (const name of communityPlugins) {
      expect(bundles.find(bundle => bundle.name === name)).toMatchObject({ enabled: true, installed: true, availability: 'profile', removable: true })
    }
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1280, height: 900 }, colorScheme: 'light' })
      const consoleState = watchConsole(page)
      await page.addInitScript((id) => { localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: id })) }, sessionId)
      await page.goto(scaffold.authenticatedUrl)
      await page.locator('[data-composer-input]').first().waitFor()
      const navigation = page.getByRole('navigation', { name: '全局面板', exact: true })
      await navigation.getByRole('button', { name: '上下文洞察', exact: true }).click()
      await page.getByRole('button', { name: '插件设置', exact: true }).click()
      const panel = page.locator('[data-plugin-panel]')
      const detail = panel.locator('[data-plugin-detail="dsh-context"]')
      await detail.getByText('入口与可见性', { exact: true }).waitFor()
      expect(await page.getByRole('dialog', { name: '设置', exact: true }).count()).toBe(0)
      const expected = fileURLToPath(new URL('./expected/atlas-plugin-settings/', import.meta.url))
      if (scaffold.mode === 'refresh') await mkdir(expected, { recursive: true })
      await compareOrRefreshGolden(`${expected}context.expected.md`, await captureStableAria(page, '[data-plugin-detail="dsh-context"] [data-plugin-config]', scaffold.workspaceCwd), scaffold.mode)
      await panel.getByRole('button', { name: '返回插件', exact: true }).click()
      for (const name of communityPlugins) await panel.locator(`[data-plugin-package="${name}"]`).waitFor()
      const cards = await Promise.all(communityPlugins.map(name => captureStableAria(page, `[data-plugin-package="${name}"]`, scaffold.workspaceCwd)))
      await compareOrRefreshGolden(`${expected}community.expected.md`, cards.join('\n\n'), scaffold.mode)
      expect(await panel.locator('[data-plugin-package="@deepseek-ai/dsh-atlas-app"]').count()).toBe(0)
      const agents = page.locator('[data-atlas-agents]')
      await agents.waitFor()
      expect(await panel.getAttribute('data-embedded')).toBe('true')
      for (const width of [1280, 960, 768, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await page.emulateMedia({ colorScheme: width < 960 ? 'dark' : 'light' })
        if (width === 390) {
          await revealNavigationDrawer(page, 'zh')
          await page.locator('[data-sidebar-mask]').click({ position: { x: width - 10, y: 450 } })
        }
        await expect.poll(() => agents.evaluate((element) => {
          const body = element.querySelector<HTMLElement>('[data-plugin-body]')!
          const add = element.querySelector<HTMLButtonElement>('[data-plugin-toolbar] button[aria-haspopup="menu"]')!
          const pageRight = element.getBoundingClientRect().right
          const bodyRight = body.getBoundingClientRect().right
          const addRight = add.getBoundingClientRect().right
          return Math.abs(pageRight - bodyRight) <= 1 && bodyRight - addRight >= 19
        }), { message: `插件滚动区域和操作按钮在 ${width}px 下留有边距` }).toBe(true)
        await panel.locator('[data-plugin-body]').evaluate((element) => { element.scrollTop = 240 })
        await expect.poll(() => panel.getByRole('button', { name: '添加插件', exact: true }).evaluate((element) => {
          const rect = element.getBoundingClientRect()
          return document.elementFromPoint(rect.right - 2, rect.top + rect.height / 2)?.closest('button') === element
        })).toBe(true)
        await panel.locator('[data-plugin-body]').evaluate((element) => { element.scrollTop = 0 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        if (process.env.ATLAS_PLUGIN_SETTINGS_EVIDENCE !== undefined) {
          await mkdir(process.env.ATLAS_PLUGIN_SETTINGS_EVIDENCE, { recursive: true })
          await page.screenshot({ path: `${process.env.ATLAS_PLUGIN_SETTINGS_EVIDENCE}/plugins-${width}.png`, fullPage: true, animations: 'disabled' })
        }
      }
      await page.setViewportSize({ width: 1280, height: 900 })
      expect(await navigation.getByRole('button', { name: '更多', exact: true }).count()).toBe(0)
      await compareOrRefreshGolden(`${expected}header.expected.md`, await captureStableAria(page, '[data-plugin-bar]', scaffold.workspaceCwd), scaffold.mode)
      await panel.locator('[data-plugin-package="dsh-context"]').getByRole('button').first().press('Enter')
      await detail.getByText('视图默认值', { exact: true }).waitFor()
      for (const [width, scheme] of [[1280, 'light'], [390, 'dark']] as const) {
        await page.setViewportSize({ width, height: 900 })
        await page.emulateMedia({ colorScheme: scheme })
        if (width === 390) {
          await revealNavigationDrawer(page, 'zh')
          await page.locator('[data-sidebar-mask]').click({ position: { x: width - 10, y: 450 } })
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await detail.getByText('入口与可见性', { exact: true }).waitFor()
        if (process.env.ATLAS_PLUGIN_SETTINGS_EVIDENCE !== undefined) {
          const directory = process.env.ATLAS_PLUGIN_SETTINGS_EVIDENCE
          await mkdir(directory, { recursive: true })
          await page.screenshot({ path: `${directory}/context-${width}-${scheme}.png`, fullPage: true, animations: 'disabled' })
        }
      }
      expect(consoleState.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})
