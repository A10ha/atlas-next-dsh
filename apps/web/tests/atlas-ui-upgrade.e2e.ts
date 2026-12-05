/** 正式 Atlas 配置下跨页面导航、窄屏详情和主题的验收。 */
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ChannelNodeId } from '@deepseek-ai/dsh-atlas-channels/types'
import { launchWebScaffold } from './scaffold.ts'

it('keeps the active destination and Bot actions available across desktop and compact navigation', async () => {
  const scaffold = await launchWebScaffold({
    profile: { packages: [{ dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }] },
  })
  try {
    const preset = (await scaffold.ctx.agentPresets.list())[0]!
    const result = await scaffold.ctx.atlasChannels.putNode({ ifRevision: null, node: {
      id: brandString<ChannelNodeId>('design-review'), name: '项目助手', platform: 'qq_official_webhook', enabled: false,
      autostart: false, desired: 'paused', transport: 'native', cwd: scaffold.workspaceCwd, agentPreset: preset.id,
      permissionPreset: scaffold.ctx.permissionPresets.defaultPreset, provider: 'offline', model: 'demo', persona: '', toolAllow: null,
      apiOrigin: 'http://127.0.0.1', tokenOrigin: 'http://127.0.0.1', appId: '', publicKey: '', receiveId: '', maxInflight: 1, revision: 0,
    } })
    expect(result.ok).toBe(true)
    await scaffold.ctx.atlasMemory.create({ kind: 'fact', scope: { kind: 'personal' }, title: '周报格式',
      text: '周报先写交付结果，再列待解决的问题。', source: { label: '会议记录', text: '每周使用同一格式。' }, candidate: false })
    await scaffold.ctx.settings.update('locale', { preference: 'zh' })
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' })
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      const capture = async (name: string) => {
        if (process.env.DSH_UI_REVIEW === 'revised') {
          await page.mouse.move(1, 1)
          await page.screenshot({ path: fileURLToPath(new URL(`../../../atlas/evidence/ui-upgrade/revised/${name}.png`, import.meta.url)), animations: 'disabled' })
        }
      }
      await page.goto(scaffold.authenticatedUrl)
      const indicator = page.locator('[data-atlas-dashboard] [data-feature="memory"]')
      await indicator.focus()
      await page.keyboard.press('Enter')
      await page.getByRole('dialog', { name: '记忆检索', exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await expect.poll(() => indicator.evaluate(el => document.activeElement === el)).toBe(true)
      await capture('workspace')
      await button('记忆库').click()
      await page.getByText('周报格式', { exact: true }).first().waitFor()
      expect(await page.locator('[data-layout][role=list]').getAttribute('data-layout')).toBe('list')
      await capture('memory')
      await button('随手记').click()
      const note = page.getByRole('region', { name: '随手记', exact: true })
      await note.getByRole('textbox', { name: '内容', exact: true }).fill('评审时先确认当前状态，再检查下一步操作是否容易找到。')
      await capture('note')
      await note.getByRole('button', { name: '关闭', exact: true }).click()
      const destination = button('记忆库')
      expect(await destination.getAttribute('aria-current')).toBe('page')
      const selectedFill = await destination.evaluate(el => getComputedStyle(el).backgroundColor)
      await button('自动化任务').hover()
      expect(await button('自动化任务').evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(selectedFill)
      await button('Agent 与工具').click()
      await page.getByRole('heading', { name: 'Agent 角色', exact: true }).waitFor()
      await capture('agents')
      await button('自动化任务').click()
      await page.getByRole('heading', { name: '自动化任务', exact: true }).waitFor()
      await capture('schedule')
      await button('设置').click()
      const settings = page.getByRole('dialog', { name: '设置', exact: true })
      await settings.getByRole('button', { name: '用量统计', exact: true }).click()
      await settings.getByRole('heading', { name: '用量统计', exact: true }).waitFor()
      await settings.locator('table').first().waitFor()
      await capture('usage')
      await settings.getByRole('button', { name: '备份与恢复', exact: true }).click()
      await settings.getByRole('heading', { name: '备份与恢复', exact: true }).waitFor()
      await capture('backup')
      await settings.getByRole('button', { name: '关闭', exact: true }).click()
      await button('Bot').click()
      const bot = page.locator('[data-bot-detail]')
      await bot.getByRole('heading', { name: '项目助手' }).waitFor()
      const add = button('添加 Bot')
      expect(await add.isVisible()).toBe(true)
      const start = bot.getByRole('button', { name: '启动', exact: true })
      expect(await start.isDisabled()).toBe(true)
      await bot.getByText('已停止', { exact: true }).waitFor()
      expect(await bot.getByRole('button', { name: '停止连接', exact: true }).count()).toBe(0)
      expect(await page.locator('[data-bot-id="design-review"]').isVisible()).toBe(false)
      const connection = bot.getByText('连接记录', { exact: true })
      await connection.click()
      expect(await bot.getByRole('listitem').allTextContents()).toEqual(['已配置', '连接未核实', '无接收记录', '无成功投递记录'])
      await connection.click()
      await capture('bot')
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.setViewportSize({ width: 390, height: 844 })
      const entry = page.locator('[data-bot-id="design-review"]')
      await entry.click()
      await bot.getByRole('heading', { name: '项目助手' }).waitFor()
      await expect.poll(() => page.locator('body').getAttribute('data-ds-dark-theme')).not.toBeNull()
      await capture('bot-compact-dark')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      expect(await start.isVisible()).toBe(true)
      await bot.getByRole('button', { name: '返回', exact: true }).click()
      expect(await entry.isVisible()).toBe(true)
      await add.click()
      await page.getByRole('button', { name: '微信', exact: true }).waitFor()
      await page.emulateMedia({ colorScheme: 'light' })
      await page.setViewportSize({ width: 1440, height: 900 })
      await capture('bot-platforms')
      await button('返回').click()
      const secondId = brandString<ChannelNodeId>('design-review-second')
      const existing = scaffold.ctx.atlasChannels.catalog().nodes[0]!
      expect((await scaffold.ctx.atlasChannels.putNode({ ifRevision: null, node: { ...existing, id: secondId, name: '客服助手' } })).ok).toBe(true)
      await page.locator('[data-bot-id="design-review-second"]').click()
      await page.getByRole('heading', { name: '客服助手', exact: true }).waitFor()
      await capture('bot-multiple')
      await button('记忆库').click()
      for (const [title, content] of [
        ['文档评审', '发布前由产品和工程各复核一次示例。'],
        ['项目命名', '导出的文件名包含项目简称和交付日期。'],
      ] as const) {
        expect((await scaffold.ctx.atlasMemory.create({ kind: 'fact', scope: { kind: 'personal' }, title, text: content,
          source: { label: '项目约定', text: content }, candidate: false })).ok).toBe(true)
      }
      await scaffold.ctx.atlasWorkbench.saveNote({ ifVersion: null, title: '会议摘录', text: '下次评审一起检查移动端的操作顺序。',
        color: 'neutral', pinned: false, assets: [] })
      const collection = page.getByRole('region', { name: '记忆与素材', exact: true })
      await collection.getByRole('button', { name: '全部', exact: true }).click()
      await collection.getByRole('button', { name: '刷新', exact: true }).click()
      await page.getByText('会议摘录', { exact: true }).waitFor()
      await capture('memory-populated')
      await page.setViewportSize({ width: 390, height: 844 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      await capture('memory-compact')
      await page.getByText('会议摘录', { exact: true }).click()
      await page.getByRole('heading', { name: '会议摘录', exact: true }).waitFor()
      expect(errors).toEqual([])
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})
