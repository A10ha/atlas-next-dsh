/** 原生完整聊天历史的中文筛选、分页、定位与 Bot 共用入口。 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { createMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@deepseek-ai/dsh-session'
import type { ChannelState, ChannelNode, ChannelNodeId, ChannelDeliveryId } from '@deepseek-ai/dsh-atlas-channels/types'
import type {} from '@deepseek-ai/dsh-atlas-channels'
import type {} from '@deepseek-ai/dsh-session-title'
import { compareOrRefreshGolden, launchWebScaffold, seedSession, watchConsole } from './scaffold.ts'
import { WEB_FIXTURE_TIME } from './support.ts'

const BOT = 'search-fixture-bot' as ChannelNodeId
const TARGET = '请把刚才那张原图再发给我一次'
const PREVIEW_PATH = '/Users/example/Documents/workspace/images/wild-boars-original.jpg'
const PREVIEW_HASH = '390537776d124aea921fd0584bb3be66d5350ce5db61bf365292c82f97d70ed1'
const PREVIEW_BODY = `## 回复\n\n**摘要优化**已完成，图片可以正常打开。\n- 路径：\`${PREVIEW_PATH}\`\n- SHA-256：\`${PREVIEW_HASH}\`\n查看[设计文件](notes/design.md)，![图片](./image.png)`

function fixture(bot: boolean, turns: number, image?: ImageAttachmentRef): string {
  const session = Session.create(SessionId('search-fixture'))
  for (let turn = 1; turn <= turns; turn++) {
    session.append('turn/start', { turn })
    const user = session.append('user/message', createUserMessage({
      source: bot ? { kind: 'atlas-channel', nodeId: BOT, deliveryId: `delivery-${turn}` as ChannelDeliveryId,
        sender: 'synthetic-user', conversation: 'synthetic-chat' } : { kind: 'user' },
      content: [{ type: 'text', text: turn === 1 ? TARGET : `分页验证消息第${turn}条` },
        ...(turn === 1 && image !== undefined ? [{ type: 'image' as const, attachment: image }] : [])],
    }), { surfaceOp: 'append' })
    if (turn === 1) session.append('session/title', { title: bot ? '微信搜索样例' : '普通搜索样例',
      messageSeqs: bot ? [] : [user.seq], source: { kind: bot ? 'user' : 'fallback' } })
    session.append('step/start', { turn, step: 1 })
    session.append('assistant/message', { turn, step: 1, stream: [], message: createMessage({
      role: 'assistant', source: { kind: 'model', provider: 'fixture', model: 'fixture' },
      content: [{ type: 'text', text: !bot && turn === turns ? PREVIEW_BODY : turn === 2 ? '[设计文件](notes/design.md)' : turn === 3 ? '参考 https://example.invalid/search' : `已收到第${turn}条消息` }],
    }) }, { surfaceOp: 'append' })
    session.append('step/end', { turn, step: 1 })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  return [JSON.stringify({ type: 'session', version: SESSION_FORMAT_VERSION, id: '{{sessionId}}', createdAt: 0,
    cwd: '{{cwd}}', isSeeded: false, delegationDepth: 0 }), ...session.snapshotEvents().map(event => JSON.stringify(event)), ''].join('\n')
}

it('搜索未加载中文历史，定位原生消息并让 Bot 复用同一搜索', async () => {
  const scaffold = await launchWebScaffold({ extraOverlayPath: fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)),
    profile: { packages: [{ dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }] } })
  try {
    await seedSession(scaffold, fixture(false, 220), 'ordinary-search-fixture', undefined, { createdAt: WEB_FIXTURE_TIME })
    const [image] = await scaffold.ctx.attachments.saveImages([{ data: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC', 'base64'), mediaType: 'image/png', name: '原图.png' }])
    const botId = await seedSession(scaffold, fixture(true, 3, image), 'bot-search-fixture', undefined, { createdAt: WEB_FIXTURE_TIME + 10000 })
    const node: ChannelNode = { id: BOT, name: '微信搜索样例', platform: 'weixin_oc', enabled: true, autostart: false,
      desired: 'stopped', transport: 'native', cwd: scaffold.workspaceCwd, provider: 'fixture', model: 'fixture',
      agentPreset: 'standard', permissionPreset: 'read-only', persona: '', toolAllow: null, apiOrigin: 'https://example.invalid',
      tokenOrigin: 'https://example.invalid', appId: '', publicKey: '', receiveId: '', maxInflight: 1, revision: 1 }
    const state: ChannelState = { nodes: [node], routes: [], cursors: {}, seen: [], bindings: [{ key: 'search-binding', sourceNodeId: BOT,
      targetNodeId: BOT, conversation: 'synthetic-chat', sessionId: botId, mode: 'bot' }],
    deliveries: Array.from({ length: 25 }, (_, index) => ({ id: `search-delivery-${index}` as ChannelDeliveryId, nodeId: BOT,
      incoming: { messageId: `fixture-${index}`, conversation: 'synthetic-chat', sender: 'synthetic-user', text: `样例${index}`,
        scene: 'private', target: 'synthetic-user', contextToken: '' }, bindingKey: 'search-binding', sessionId: botId,
      status: 'delivered', response: '已回复', receipt: '', error: '', createdAt: WEB_FIXTURE_TIME + index, updatedAt: WEB_FIXTURE_TIME + index,
    })) }
    await scaffold.ctx.atlasChannels.restoreBackup(JSON.stringify({ version: 1, state }))
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 1000 } })
      const console = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('button', { name: '记忆库', exact: true }).click()
      const memoryNavigation = page.getByRole('button', { name: '记忆库', exact: true })
      expect(await memoryNavigation.locator('[data-icon="dsw-icon-library-outline-regular"]').count()).toBe(1)
      expect(await page.getByText('DeepSeek Harness', { exact: true }).count()).toBeGreaterThan(0)
      expect(await page.getByText('DSH 本地构建', { exact: true }).count()).toBe(0)
      await page.locator('[data-empty-illustration="memory"]').waitFor()
      expect(await page.locator('[data-empty-illustration="schedule"]').count()).toBe(0)
      expect(await page.locator('[data-session-group="atlas-bots"]').count()).toBe(0)
      expect(await page.locator(`[data-row-key="session:${botId}"]`).count()).toBe(0)
      const polishEvidence = process.env.DSH_UI_POLISH_EVIDENCE === '1' ? fileURLToPath(new URL('../../../atlas/evidence/', import.meta.url)) : undefined
      if (polishEvidence) await mkdir(polishEvidence, { recursive: true })
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme })
        for (const width of [1440, 1049, 390]) {
          await page.setViewportSize({ width, height: width === 1049 ? 779 : 1000 })
          if (width < 768) {
            const drawer = page.locator('[data-sidebar-drawer]')
            await drawer.waitFor({ state: 'attached' })
            if (await drawer.getAttribute('data-sidebar-collapsed') === null) {
              await drawer.locator('[data-sidebar-mask]').click({ position: { x: width - 8, y: 300 } })
            }
            await page.locator('[data-sidebar-drawer][data-sidebar-collapsed]').waitFor({ state: 'attached' })
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
          if (polishEvidence) await page.screenshot({ path: join(polishEvidence, `ui-details-polish-20261103-${width}-${theme}.png`) })
        }
      }
      await page.setViewportSize({ width: 1440, height: 1000 })
      const expandSidebar = page.getByRole('button', { name: '展开侧边栏', exact: true })
      if (await expandSidebar.isVisible()) await expandSidebar.click()
      await page.getByRole('button', { name: '搜索会话', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '搜索聊天记录', exact: true })
      const query = dialog.getByRole('textbox', { name: '搜索聊天内容', exact: true })
      await query.fill('分页验证消息')
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(20)
      await dialog.getByRole('button', { name: '加载更多', exact: true }).click()
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(40)
      await query.fill('摘要优化')
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(1)
      const preview = await dialog.locator('[data-message-preview]').innerText()
      expect(preview).toContain('摘要优化已完成')
      expect(preview).toContain('wild-boars-original.jpg')
      expect(preview).not.toMatch(/\*|##|!\[|\]\(|\/Users|SHA-256|39053777/u)
      expect(Array.from(preview).length).toBeLessThanOrEqual(82)
      expect(await dialog.getByRole('listitem').getAttribute('aria-label')).not.toMatch(/\/Users|39053777/u)
      expect(await dialog.locator('mark').innerText()).toBe('摘要优化')
      expect(await dialog.locator('[data-message-kind]').allTextContents()).toEqual(['图片', '文件'])
      if (process.env.ATLAS_UI_REVIEW_DIR) {
        await page.screenshot({ path: join(process.env.ATLAS_UI_REVIEW_DIR, 'chat-history-search.png'), animations: 'disabled' })
      }
      const evidence = process.env.DSH_CHAT_SEARCH_EVIDENCE === '1' ? fileURLToPath(new URL('../../../atlas/evidence/', import.meta.url)) : undefined
      if (evidence) await mkdir(evidence, { recursive: true })
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme })
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 1000 })
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
          const rect = await dialog.boundingBox()
          expect(rect!.x).toBeGreaterThanOrEqual(0)
          expect(rect!.x + rect!.width).toBeLessThanOrEqual(width)
          if (width === 390) expect((await query.boundingBox())!.width).toBeGreaterThan(230)
          if (evidence) await page.screenshot({ path: join(evidence, `chat-history-search-preview-20261103-${width}-${theme}.png`) })
        }
      }
      await page.setViewportSize({ width: 1440, height: 1000 })
      await dialog.getByRole('listitem').click()
      await dialog.waitFor({ state: 'hidden' })
      await page.getByText(PREVIEW_PATH, { exact: true }).waitFor()
      await page.getByText(PREVIEW_HASH, { exact: true }).waitFor()
      if (evidence) await page.screenshot({ path: join(evidence, 'chat-history-search-preview-20261103-original-details.png') })
      await page.getByRole('button', { name: '搜索会话', exact: true }).click()
      await query.fill('原图')
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(2)
      expect((await dialog.locator('mark').allTextContents()).every(text => text === '原图')).toBe(true)
      expect(await dialog.locator('mark').count()).toBeGreaterThanOrEqual(2)
      const ordinary = dialog.getByRole('listitem').filter({ hasText: '普通搜索样例' })
      await ordinary.click()
      await dialog.waitFor({ state: 'hidden' })
      const target = page.locator('[data-chat-message-highlight]')
      await target.waitFor()
      expect(await target.innerText()).toContain(TARGET)
      await page.getByText(TARGET, { exact: true }).waitFor()
      if (evidence) await page.screenshot({ path: join(evidence, 'chat-history-search-preview-20261103-message-focus.png') })
      await page.getByRole('button', { name: '搜索聊天记录', exact: true }).click()
      await query.fill('原图')
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(1)
      await dialog.getByRole('button', { name: '关闭', exact: true }).click()
      await page.getByRole('button', { name: 'Bot', exact: true }).click()
      const panel = page.locator('[data-atlas-bots]')
      await panel.getByRole('tab', { name: '会话', exact: true }).click()
      await expect.poll(() => panel.locator('[data-delivery-id]').count()).toBe(20)
      await panel.getByRole('navigation', { name: '消息与投递分页', exact: true }).getByRole('button', { name: '下一页', exact: true }).click()
      await expect.poll(() => panel.locator('[data-delivery-id]').count()).toBe(5)
      if (evidence) await page.screenshot({ path: join(evidence, 'chat-history-search-preview-20261103-bot-pagination.png') })
      await panel.getByRole('button', { name: '搜索聊天记录', exact: true }).click()
      await query.fill('原图')
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(1)
      expect(await dialog.getByRole('listitem').innerText()).toContain('微信搜索样例')
      await dialog.getByRole('combobox', { name: '发送方', exact: true }).click()
      await page.getByRole('option', { name: '助手', exact: true }).click()
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(0)
      await dialog.getByRole('combobox', { name: '发送方', exact: true }).click()
      await page.getByRole('option', { name: '全部发送方', exact: true }).click()
      await query.fill('')
      await dialog.getByRole('combobox', { name: '消息类型', exact: true }).click()
      await page.getByRole('option', { name: '图片', exact: true }).click()
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(1)
      expect(await dialog.getByRole('listitem').innerText()).toContain('图片')
      await dialog.getByRole('combobox', { name: '消息类型', exact: true }).click()
      await page.getByRole('option', { name: '文件', exact: true }).click()
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(1)
      expect(await dialog.getByRole('listitem').innerText()).toContain('设计文件')
      await dialog.getByRole('combobox', { name: '消息类型', exact: true }).click()
      await page.getByRole('option', { name: '链接', exact: true }).click()
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(1)
      expect(await dialog.getByRole('listitem').innerText()).toContain('example.invalid')
      await dialog.getByRole('combobox', { name: '时间', exact: true }).click()
      await page.getByRole('option', { name: '自定义时间', exact: true }).click()
      await dialog.getByLabel('开始日期', { exact: true }).fill('2026-01-16')
      await dialog.getByLabel('结束日期', { exact: true }).fill('2026-01-17')
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(0)
      await dialog.getByLabel('开始日期', { exact: true }).fill('2026-01-15')
      await dialog.getByLabel('结束日期', { exact: true }).fill('2026-01-15')
      await expect.poll(() => dialog.locator('[data-message-seq]').count()).toBe(1)
      await compareOrRefreshGolden(fileURLToPath(new URL('./expected/chat-history-search/flow.expected.json', import.meta.url)), JSON.stringify({
        chineseSubstring: true, messagePagination: [20, 40], preciseOldMessageFocus: true, currentScope: true, botScope: true,
        compactPreview: preview, originalDetailsPreserved: true,
        memorySpecificEmpty: true, memoryRelationIcon: true, botHiddenFromWorkspaces: true, brandName: 'DeepSeek Harness',
        botPagination: [20, 5], imageFilter: true, senderFilter: true, fileFilter: true, linkFilter: true, dateFilter: true,
        historyTurns: 220, noHorizontalOverflow: true,
      }, null, 2), scaffold.mode)
      expect(console.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await scaffold.close() }
}, 120000)
