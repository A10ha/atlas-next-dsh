/** 在隔离的正式组合中验证说明与入口精简、键盘关闭和窄屏布局。 @module */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-atlas-memory'
import { compareOrRefreshGolden, launchWebScaffold, watchConsole } from './scaffold.ts'
import { revealNavigationDrawer } from './support.ts'

it('keeps collections and settings concise while retaining one route per action', async () => {
  const evidence = process.env.ATLAS_FORGE_EVIDENCE
  if (evidence) await mkdir(evidence, { recursive: true })
  const scaffold = await launchWebScaffold({ deepSeekMissingCredential: true,
    profile: { packages: [{ dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }] } })
  try {
    for (const title of ['工作节奏', '界面层级', '资料整理', '阅读摘录', '项目计划', '来源核对', '复盘习惯', '方法积累']) {
      expect((await scaffold.ctx.atlasMemory.create({ kind: 'fact', title, text: `${title}保留正文与必要的来源信息。`,
        source: { label: '界面验收', text: '仅用于界面验收的合成资料。' }, scope: { kind: 'personal' }, candidate: false })).ok).toBe(true)
    }
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 846, height: 959 }, locale: 'zh-CN', hasTouch: true })
      await page.emulateMedia({ colorScheme: 'light' })
      const console = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await revealNavigationDrawer(page, 'zh')
      await page.getByRole('button', { name: '记忆库', exact: true }).click()
      const list = page.getByRole('list', { name: '记忆与素材', exact: true })
      await expect.poll(() => list.getByRole('listitem').count()).toBe(8)
      expect(await list.getByText('有效记忆', { exact: true }).count()).toBe(0)
      expect(await list.getByText('记忆', { exact: true }).count()).toBe(0)
      const memories = (await list.getByRole('listitem').allTextContents()).sort()
      expect(await page.getByRole('button', { name: '新建会话', exact: true }).count()).toBe(1)
      const sidebar = page.getByRole('button', { name: '收起侧边栏', exact: true })
      if (await sidebar.isVisible()) await sidebar.click()
      if (evidence) await page.screenshot({ path: join(evidence, 'memory-zh-light-846.png'), animations: 'disabled' })
      await page.getByRole('button', { name: '更多操作', exact: true }).tap()
      const menu = page.getByRole('menu')
      await menu.waitFor()
      const collectionActions = await menu.getByRole('menuitem').allTextContents()
      expect(await menu.getByRole('menuitem', { name: /卡片|列表/ }).count()).toBe(0)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: '实体图谱', exact: true }).tap()
      const entities = page.getByRole('region', { name: '实体与关系', exact: true })
      await expect.poll(() => entities.getByRole('button', { name: '刷新', exact: true }).count()).toBe(1)
      if (evidence) await page.screenshot({ path: join(evidence, 'entities-zh-light-846.png'), animations: 'disabled' })
      await page.getByRole('button', { name: 'Agent 与工具', exact: true }).tap()
      await page.getByRole('button', { name: '工具与插件', exact: true }).tap()
      const plugins = page.locator('[data-plugin-panel]')
      const addPlugin = plugins.getByRole('button', { name: '添加插件', exact: true })
      await addPlugin.tap()
      await menu.waitFor()
      const pluginActions = await menu.getByRole('menuitem').allTextContents()
      expect(await plugins.getByRole('button', { name: '选择添加插件方式', exact: true }).count()).toBe(0)
      expect(await menu.getByRole('menuitem', { name: /^安装第三方插件/ }).count()).toBe(1)
      if (evidence) await page.screenshot({ path: join(evidence, 'plugins-zh-light-846.png'), animations: 'disabled' })
      await page.keyboard.press('Escape')
      await page.setViewportSize({ width: 390, height: 844 })
      await page.emulateMedia({ colorScheme: 'dark' })
      await expect.poll(() => page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(true)
      await addPlugin.tap()
      await menu.waitFor()
      const menuBounds = await menu.boundingBox()
      expect(menuBounds).not.toBeNull()
      expect(menuBounds!.x >= 0 && menuBounds!.x + menuBounds!.width <= 390).toBe(true)
      if (evidence) await page.screenshot({ path: join(evidence, 'plugins-zh-dark-390.png'), animations: 'disabled' })
      await page.keyboard.press('Escape')
      expect(await addPlugin.evaluate(element => element === document.activeElement)).toBe(true)
      await page.setViewportSize({ width: 846, height: 959 })
      await page.emulateMedia({ colorScheme: 'light' })
      await page.getByRole('button', { name: '设置', exact: true }).click()
      const settings = page.getByRole('dialog', { name: '设置', exact: true })
      const descriptions = ['选择希望看到多少工具调用细节', '仅影响会话内容的字号', '查看和编辑当前可用的快捷键和输入操作']
      for (const description of descriptions) expect(await settings.getByText(description, { exact: true }).count()).toBe(0)
      await settings.getByRole('button', { name: '工作步骤展示', exact: true }).tap()
      const tooltip = page.getByRole('tooltip')
      await tooltip.waitFor()
      const explanation = await tooltip.innerText()
      expect(explanation).toContain(descriptions[0])
      await page.keyboard.press('Escape')
      await expect.poll(() => tooltip.count()).toBe(0)
      expect(await settings.isVisible()).toBe(true)
      if (evidence) await page.screenshot({ path: join(evidence, 'general-zh-light-846.png'), animations: 'disabled' })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.emulateMedia({ colorScheme: 'dark' })
      await expect.poll(() => page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      if (evidence) await page.screenshot({ path: join(evidence, 'general-zh-dark-390.png'), animations: 'disabled' })
      expect(await settings.locator('button').evaluateAll(buttons => buttons.filter(button => !button.closest('nav')).flatMap((button) => {
        const rect = button.getBoundingClientRect()
        return rect.width === 0 || rect.left >= 0 && rect.right <= innerWidth + 1 ? []
          : [{ label: button.getAttribute('aria-label') ?? button.textContent, left: rect.left, right: rect.right }]
      }))).toEqual([])
      await settings.getByRole('button', { name: '备份与恢复', exact: true }).tap()
      const recovery = settings.getByRole('region', { name: '备份与恢复', exact: true })
      await recovery.getByRole('textbox', { name: '备份目录', exact: true }).waitFor()
      expect(await recovery.getByText('保存当前应用的使用状态，需要时回到某个备份时点', { exact: true }).count()).toBe(0)
      await recovery.getByRole('button', { name: /更换目录不会移动已有备份/ }).tap()
      await tooltip.waitFor()
      const directoryHelp = await tooltip.innerText()
      expect(directoryHelp).toContain('绝对路径')
      await page.keyboard.press('Escape')
      await expect.poll(() => tooltip.count()).toBe(0)
      expect(await settings.isVisible()).toBe(true)
      if (evidence) await page.screenshot({ path: join(evidence, 'recovery-zh-dark-390.png'), animations: 'disabled' })
      expect(console.pageErrors).toEqual([])
      await compareOrRefreshGolden(fileURLToPath(new URL('./expected/atlas-copy-density.json', import.meta.url)),
        JSON.stringify({ memories, collectionActions, pluginActions, explanation, directoryHelp }, null, 2), scaffold.mode)
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})
