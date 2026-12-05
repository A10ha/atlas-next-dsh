/** 设置中的按需说明与顶部状态栏保持可达，侧栏不再提供指引入口。 */
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage, revealNavigationDrawer } from './support.ts'

const artifacts = fileURLToPath(new URL('../../../.artifacts/atlas-usage-guide/', import.meta.url))
async function openGuide(page: Page, language: 'en' | 'zh' = 'en') {
  const settings = page.getByRole('dialog', { name: language === 'en' ? 'Settings' : '设置', exact: true })
  if (!await settings.isVisible()) {
    await revealNavigationDrawer(page, language)
    await page.getByRole('button', { name: language === 'en' ? 'Settings' : '设置', exact: true }).click()
  }
  await settings.getByRole('button', { name: language === 'en' ? 'Usage guide' : '使用指引', exact: true }).click()
  return settings.getByRole('region', { name: language === 'en' ? 'Usage guide' : '使用指引', exact: true })
}

it('keeps configuration guidance in Settings with no sidebar entry across mobile themes', async () => {
  const scaffold = await launchWebScaffold({ profile: { packages: [{
    dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true,
  }] } })
  try {
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser), console = watchConsole(page), errors: string[] = []
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
      await page.goto(scaffold.authenticatedUrl)
      const bar = page.getByRole('region', { name: 'Feature status', exact: true })
      await bar.waitFor()
      expect(await bar.getByRole('button').count()).toBe(7)
      expect(await page.getByRole('button', { name: 'Usage guide', exact: true }).count()).toBe(0)
      const guide = await openGuide(page)
      expect(await guide.locator('details').count()).toBe(11)
      const disclosure = guide.locator('summary').first()
      await disclosure.focus()
      await page.keyboard.press('Home')
      const ring = await disclosure.evaluate((element) => {
        const style = getComputedStyle(element)
        return { style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor }
      })
      expect(ring.style).toBe('solid'); expect(ring.width).toBe('2px')
      expect(ring.color).not.toBe('rgba(0, 0, 0, 0)')
      await mkdir(artifacts, { recursive: true })
      await page.screenshot({ path: `${artifacts}/guide-settings-en-desktop.png` })
      const destinations = [
        { topic: 'Conversations and file tasks', kind: 'models' },
        { topic: 'Memory, materials and entities', kind: 'memory' },
        { topic: 'Background memory learning', kind: 'preferences' },
        { topic: 'Roles, Skills, MCP and plugins', kind: 'roles' },
        { topic: 'Messaging Bots', kind: 'bots' },
        { topic: 'Scheduled work', kind: 'schedule' },
        { topic: 'Usage, pricing and account balances', kind: 'usage' },
        { topic: 'Backup and recovery', kind: 'backup' },
      ] as const
      for (const destination of destinations) {
        const guide = await openGuide(page)
        const topic = guide.locator('details').filter({ has: page.getByText(destination.topic, { exact: true }) })
        if (await topic.getAttribute('open') === null) await topic.locator('summary').click()
        await topic.getByRole('button', { name: `Open page for ${destination.topic}`, exact: true }).click()
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        switch (destination.kind) {
          case 'models': await settings.getByRole('region', { name: 'Memory embeddings', exact: true }).waitFor(); break
          case 'memory': await page.getByRole('heading', { name: 'Memory library', exact: true }).waitFor(); break
          case 'preferences': await settings.getByRole('region', { name: 'Memory preferences', exact: true }).waitFor(); break
          case 'roles': await page.getByRole('heading', { name: 'Agent roles', exact: true }).waitFor(); break
          case 'bots': await page.getByRole('heading', { name: 'Bot', exact: true }).waitFor(); break
          case 'schedule': await page.getByRole('heading', { name: 'Automation tasks', exact: true }).waitFor(); break
          case 'usage': await settings.getByRole('heading', { name: 'Usage statistics', exact: true }).waitFor(); break
          case 'backup': await settings.getByRole('heading', { name: 'Backup and restore', exact: true }).waitFor(); break
          default: assertNever(destination)
        }
      }
      await scaffold.ctx.settings.update('locale', { preference: 'zh' })
      await page.getByRole('dialog', { name: '设置', exact: true }).waitFor()
      const chinese = await openGuide(page, 'zh')
      await chinese.getByText('各功能需要哪些配置', { exact: true }).waitFor()
      for (const [theme, appearance] of [['dark', '深色'], ['light', '浅色']] as const) {
        const settings = page.getByRole('dialog', { name: '设置', exact: true })
        await settings.getByRole('button', { name: '通用设置', exact: true }).click()
        await settings.getByRole('button', { name: appearance, exact: true }).click()
        await settings.getByRole('button', { name: '使用指引', exact: true }).click()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.locator('[data-sidebar-drawer][data-sidebar-collapsed]').waitFor()
        await page.evaluate(async () => { await Promise.all(document.getAnimations().map(animation => animation.finished)) })
        const topic = chinese.locator('details').filter({ has: page.getByText('记忆语义检索', { exact: true }) })
        if (await topic.getAttribute('open') === null) await topic.locator('summary').click()
        await topic.scrollIntoViewIfNeeded()
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
        const bounds = await topic.boundingBox(); if (bounds === null) throw Error('设置指引未显示')
        expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(390)
        await page.screenshot({ path: `${artifacts}/guide-settings-${theme}-390.png` })
        await settings.getByRole('button', { name: '关闭', exact: true }).click()
        expect(await page.getByRole('button', { name: '使用指引', exact: true }).count()).toBe(0)
        expect(await page.getByRole('region', { name: '功能状态', exact: true }).getByRole('button').count()).toBe(7)
        await page.setViewportSize({ width: 1680, height: 1000 })
        await openGuide(page, 'zh')
      }
      expect(console.pageErrors).toEqual([]); expect(errors).toEqual([])
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})
