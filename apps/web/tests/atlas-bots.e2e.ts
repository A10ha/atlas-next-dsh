/** 真实 Atlas Web 组合与隔离微信协议验证扫码、会话、暂停和投递状态。 */
import { createServer } from 'node:http'
import { createCipheriv, createDecipheriv } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import type { LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-atlas-channels'
import { MockAdapter, textResponse, toolCallResponse } from '../../../packages/core/agent-loop/tests/mock-adapter.ts'
import { compareOrRefreshGolden, launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage } from './support.ts'
import { communityPluginFixtures } from './atlas-plugin-fixtures.ts'

class BotAdapter extends MockAdapter {
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { ...await super.resolveModel(provider, model), inputModalities: ['text', 'image'] }
  }
  override providerInfo(provider: string): LlmProviderInfo { return { id: provider, name: 'Bot fixture' } }
  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve([{ provider, id: 'bot-test', name: 'Bot test', inputModalities: ['text', 'image'] }])
  }
}

async function resizeBotPage(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 })
  const drawer = page.locator('[data-sidebar-drawer]')
  if (width < 768) {
    await drawer.waitFor()
    if (await drawer.getAttribute('data-sidebar-collapsed') === null) {
      await page.locator('[data-sidebar-mask]').click({ position: { x: width - 10, y: 450 } })
    }
    await expect.poll(() => drawer.getAttribute('data-sidebar-collapsed')).not.toBeNull()
    await expect.poll(async () => {
      const bounds = await page.locator('[data-slot="sidebar"]').locator('..').boundingBox()
      return bounds === null ? 0 : bounds.x + bounds.width
    }).toBeLessThanOrEqual(0)
  } else await drawer.waitFor({ state: 'detached' })
}

it('connects a Weixin Bot from the browser and follows real delivery and manual-control changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-bot-web-'))
  const firstDirectory = join(root, 'first-project')
  const secondDirectory = join(root, 'second-project')
  await mkdir(firstDirectory)
  await mkdir(secondDirectory)
  const firstFile = join(firstDirectory, 'note.txt')
  const secondFile = join(secondDirectory, 'note.txt')
  await writeFile(firstFile, 'First global project evidence')
  await writeFile(secondFile, 'Second global project evidence')
  const updates: Record<string, unknown>[] = []
  const replies: unknown[] = []
  const qrRequests: Record<string, unknown>[] = []
  const protocolErrors: unknown[] = []
  const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC', 'base64')
  const imageKey = Buffer.alloc(16, 7)
  const cipher = createCipheriv('aes-128-ecb', imageKey, null)
  const imageCiphertext = Buffer.concat([cipher.update(imageBytes), cipher.final()])
  let uploadKey = ''
  let uploadedCiphertext = Buffer.alloc(0)
  let confirmation = false
  let uncertain = false
  let polls = 0
  const server = createServer((request, response) => { void (async () => {
    const chunks: Uint8Array[] = []
    for await (const chunk of request) {
      if (typeof chunk === 'string') chunks.push(Buffer.from(chunk))
      else if (chunk instanceof Uint8Array) chunks.push(chunk)
      else throw new Error('隔离平台收到不支持的请求字节')
    }
    const url = new URL(request.url ?? '/', 'http://localhost')
    const bytes = Buffer.concat(chunks)
    const body: unknown = chunks.length === 0 || url.pathname === '/c2c/upload' ? {} : JSON.parse(bytes.toString('utf8'))
    response.setHeader('content-type', 'application/json')
    if (url.pathname === '/c2c/download') {
      response.setHeader('content-type', 'application/octet-stream')
      response.end(imageCiphertext)
    } else if (url.pathname === '/ilink/bot/getuploadurl') {
      if (typeof body !== 'object' || body === null || !('aeskey' in body) || typeof body.aeskey !== 'string') throw new Error('图片上传缺少 AES 密钥')
      uploadKey = body.aeskey
      response.end(JSON.stringify({ ret: 0, upload_param: 'web-upload-param' }))
    } else if (url.pathname === '/c2c/upload') {
      uploadedCiphertext = bytes
      response.setHeader('x-encrypted-param', 'web-final-image-param')
      response.end()
    } else if (url.pathname === '/ilink/bot/get_bot_qrcode') {
      qrRequests.push({ method: request.method, body })
      response.end(JSON.stringify({ qrcode: 'synthetic-qr', qrcode_img_content: 'https://example.invalid/synthetic-weixin-auth' }))
    } else if (url.pathname === '/ilink/bot/get_qrcode_status') {
      response.end(JSON.stringify(confirmation ? { status: 'confirmed', bot_token: 'synthetic-web-bot-token', ilink_bot_id: 'synthetic-bot', baseurl: origin } : { status: 'wait' }))
    } else if (url.pathname === '/ilink/bot/getupdates') {
      polls++
      response.end(JSON.stringify({ ret: 0, msgs: updates.splice(0), get_updates_buf: String(polls) }))
    } else if (url.pathname === '/ilink/bot/getconfig') {
      response.end(JSON.stringify({ ret: 0 }))
    } else if (url.pathname === '/ilink/bot/sendmessage') {
      replies.push(body)
      if (uncertain) request.socket.destroy()
      else response.end('{}')
    } else { response.writeHead(404); response.end() }
  })().catch((error: unknown) => { protocolErrors.push(error); response.writeHead(500); response.end() }) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('隔离微信服务未监听 TCP')
  const origin = `http://127.0.0.1:${address.port}`
  const overlay = join(root, 'bot.overlay.yml')
  await writeFile(overlay, JSON.stringify([{ id: 'atlas-channels', config: {
    pathPrefix: '/atlas/channels', maxBodyBytes: 1048576, replayWindowMs: 300000, requestTimeoutMs: 3000,
    retryMinMs: 25, retryMaxMs: 100, heartbeatMs: 1000, maxHistory: 100,
    authorizationTimeoutMs: 30000, authorizationPollIntervalMs: 25, approvalTimeoutMs: 30000,
    mediaCdnOrigin: origin, mediaMaxBytes: 8388608,
  } }]))
  const incoming = (id: string, text: string): void => { updates.push({
    message_id: id, from_user_id: 'synthetic-user', message_type: 1, context_token: 'synthetic-context',
    item_list: [{ type: 1, text_item: { text } }],
  }) }
  try {
    const contextPlugin = (await communityPluginFixtures()).filter(plugin => basename(plugin.dir) === 'dsh-context')
    const scaffold = await launchWebScaffold({ extraOverlayPath: [fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url)), overlay], profile: { packages: [{
      dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true,
    }, ...contextPlugin] } })
    try {
      const [replyImage] = await scaffold.ctx.attachments.saveImages([{ data: imageBytes, mediaType: 'image/png', name: 'reply.png' }])
      if (replyImage === undefined) throw new Error('图片 fixture 未保存原生附件')
      const imageResponse: StreamChunk[] = [
        ...textResponse('Image reply from the native Session').filter(chunk => chunk.type !== 'finish'),
        { type: 'block-start', index: 1, blockType: 'image' },
        { type: 'block-end', index: 1, block: { type: 'image', attachment: replyImage } },
        { type: 'finish', reason: { kind: 'stop' } },
      ]
      const adapter = new BotAdapter([textResponse('Bot reply from the native Session'), textResponse('Second Bot reply'), imageResponse,
        toolCallResponse('global-read-first', 'read', { file_path: firstFile }),
        toolCallResponse('global-read-second', 'read', { file_path: secondFile }),
        toolCallResponse('global-write-denied', 'write', { file_path: secondFile, content: 'Unexpected modification' }),
        textResponse('Global reading verified'),
      ])
      scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter(['bot-fixture'], adapter))
      await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd, 'Bot review project')
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        const console = watchConsole(page)
        await page.goto(scaffold.authenticatedUrl)
        await page.getByRole('button', { name: 'Bot', exact: true }).click()
        const panel = page.locator('[data-atlas-bots]')
        await panel.getByRole('button', { name: 'Weixin', exact: true }).click()
        await panel.getByRole('textbox', { name: 'Name', exact: true }).fill('微信助理')
        await panel.getByRole('combobox', { name: 'Workspace', exact: true }).click()
        await page.getByRole('option', { name: 'Bot review project', exact: true }).click()
        await panel.getByRole('combobox', { name: 'Model', exact: true }).click()
        await page.getByRole('option', { name: /Bot test/ }).click()
        await panel.getByRole('combobox', { name: 'Agent preset', exact: true }).click()
        await page.getByRole('option', { name: '通用助理', exact: true }).click()
        const presetId = await panel.getByRole('combobox', { name: 'Agent preset', exact: true }).getAttribute('value')
        await panel.getByRole('combobox', { name: 'Permissions', exact: true }).click()
        await page.getByRole('option', { name: /workspace/i }).first().click()
        await panel.getByText('Advanced', { exact: true }).click()
        await panel.getByRole('textbox', { name: 'Platform API origin', exact: true }).fill(origin)
        await panel.getByRole('button', { name: 'Save Bot', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasChannels.catalog().nodes.length).toBe(1)
        const node = scaffold.ctx.atlasChannels.catalog().nodes[0]!
        expect(node.desired).toBe('stopped')
        expect(node.agentPreset).toBe(presetId)
        await panel.getByRole('tab', { name: 'Configuration', exact: true }).click()
        await panel.getByText('Bot review project', { exact: true }).waitFor()
        expect(await panel.getByRole('button', { name: 'Configuration', exact: true }).count()).toBe(1)
        await panel.getByRole('button', { name: 'Configuration', exact: true }).click()
        expect(await panel.getByRole('combobox', { name: 'Workspace', exact: true }).innerText()).toBe('Bot review project')
        expect(await panel.getByRole('combobox', { name: 'Model', exact: true }).innerText()).toContain('Bot test')
        const enabledSwitch = panel.getByRole('switch', { name: 'Enabled', exact: true })
        expect(await enabledSwitch.getAttribute('aria-checked')).toBe('true')
        expect(await panel.getByRole('switch').count()).toBe(1)
        await panel.getByRole('button', { name: 'Cancel', exact: true }).click()
        await panel.getByRole('button', { name: 'Scan to connect', exact: true }).click()
        await panel.getByRole('img', { name: 'Scan with Weixin', exact: true }).waitFor()
        expect(qrRequests[0]).toEqual({ method: 'POST', body: { local_token_list: [] } })
        expect(await panel.getByRole('img', { name: 'Scan with Weixin', exact: true }).getAttribute('src')).toMatch(/^data:image\/png;base64,/)
        if (process.env.DSH_ATLAS_BOT_EVIDENCE === '1') await page.screenshot({ path: fileURLToPath(new URL('../../../atlas/evidence/bot-ui-refinement-20261103-weixin-qr.png', import.meta.url)) })
        await panel.getByRole('button', { name: 'Cancel authorization', exact: true }).click()
        await panel.getByText('Authorization cancelled', { exact: true }).waitFor()
        confirmation = true
        await panel.getByRole('button', { name: 'Scan to connect', exact: true }).click()
        await expect.poll(() => {
          const catalog = scaffold.ctx.atlasChannels.catalog()
          const authorization = catalog.authorizations.find(item => item.nodeId === node.id)
          return { hasToken: catalog.credentialPresence[node.id]?.bot_token, status: authorization?.status, error: authorization?.error }
        }).toMatchObject({ hasToken: true, status: 'confirmed' })
        await panel.getByText('Authorized', { exact: true }).waitFor()
        expect(JSON.stringify(scaffold.ctx.atlasChannels.catalog())).not.toContain('synthetic-web-bot-token')
        await panel.getByRole('button', { name: 'Start', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasChannels.catalog().statuses[0]?.connected).toBe(true)
        await panel.getByRole('tab', { name: 'Overview', exact: true }).click()
        incoming('web-message-1', 'First request from isolated Weixin')
        // 等待真实界面投递反馈，覆盖原生角色首次装配及回执落库。
        await panel.getByRole('button', { name: /^Delivered\s*·?\s*1$/ }).first().waitFor()
        expect(scaffold.ctx.atlasChannels.catalog().deliveries[0]?.status).toBe('delivered')
        expect(replies).toHaveLength(1)
        await panel.getByText('Connection record', { exact: true }).click()
        const connectionSteps = await panel.getByRole('list', { name: 'Connection', exact: true })
          .getByRole('listitem').allTextContents()
        const sessionId = scaffold.ctx.atlasChannels.catalog().bindings[0]!.sessionId
        expect(await page.locator('[data-session-group="atlas-bots"]').count()).toBe(0)
        expect(await page.locator(`[data-row-key="session:${sessionId}"]`).count()).toBe(0)
        await panel.getByRole('tab', { name: 'Conversations', exact: true }).click()
        const botConversation = panel.locator('[data-binding-key]').first()
        expect(await panel.getByRole('navigation', { name: 'Conversations pagination', exact: true }).count()).toBe(0)
        await botConversation.getByRole('button', { name: 'Conversation actions · synthetic-user', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Take over', exact: true }).waitFor()
        await page.keyboard.press('Escape')
        await botConversation.getByRole('button', { name: 'Open conversation · synthetic-user', exact: true }).click()
        await page.getByText('First request from isolated Weixin', { exact: true }).waitFor()
        if (process.env.DSH_ATLAS_BOT_EVIDENCE === '1') await page.screenshot({ path: fileURLToPath(new URL('../../../atlas/evidence/bot-ui-refinement-20261103-conversation.png', import.meta.url)) })
        await page.getByRole('button', { name: 'Context Insights', exact: true }).click()
        const contextGroup = page.getByRole('button', { name: /^Bot 会话\s*1$/u })
        await contextGroup.waitFor()
        await contextGroup.click()
        await page.locator('.lc-ov-grid').getByText('Bot · 微信助理', { exact: true }).waitFor()
        await page.getByRole('button', { name: 'Bot', exact: true }).click()
        await panel.getByRole('tab', { name: 'Overview', exact: true }).click()
        await panel.getByText('Bot review project', { exact: true }).waitFor()
        await panel.getByRole('button', { name: /^Delivered\s*·?\s*1$/ }).first().waitFor()
        await panel.getByRole('button', { name: 'Pause replies', exact: true }).click()
        incoming('web-message-paused', 'Retain for manual handling')
        await expect.poll(() => scaffold.ctx.atlasChannels.catalog().deliveries.find(item => item.incoming.messageId === 'web-message-paused')?.error).toBe('reply-paused')
        const pausedStatus = await panel.locator('[data-bot-detail] [data-state="paused"]').innerText()
        expect(replies).toHaveLength(1)
        expect(adapter.requests).toHaveLength(1)
        await panel.getByRole('button', { name: 'Resume replies', exact: true }).click()
        uncertain = true
        incoming('web-message-unknown', 'Second request with an interrupted platform receipt')
        await panel.getByRole('button', { name: /^Unknown\s*·?\s*1$/ }).first().waitFor()
        expect(scaffold.ctx.atlasChannels.catalog().deliveries.find(item => item.incoming.messageId === 'web-message-unknown')?.status).toBe('unknown')
        await panel.getByRole('button', { name: /^Unknown\s*·?\s*1$/ }).first().click()
        await panel.getByText('Outcome unknown', { exact: true }).waitFor()
        uncertain = false
        updates.push({ message_id: 'web-message-image', from_user_id: 'synthetic-user', message_type: 1, context_token: 'synthetic-image-context',
          item_list: [{ type: 2, image_item: { aeskey: imageKey.toString('hex'), media: { encrypt_query_param: 'web-download-param' } } }],
        })
        await expect.poll(() => {
          const delivery = scaffold.ctx.atlasChannels.catalog().deliveries.find(item => item.incoming.messageId === 'web-message-image')
          return { status: delivery?.status, error: delivery?.error }
        }, { timeout: 15000 }).toEqual({ status: 'delivered', error: '' })
        const imageDelivery = scaffold.ctx.atlasChannels.catalog().deliveries.find(item => item.incoming.messageId === 'web-message-image')!
        expect(imageDelivery).toMatchObject({ status: 'delivered', error: '' })
        expect(imageDelivery.incoming.images).toHaveLength(1)
        expect(imageDelivery.replyParts?.map(part => part.status)).toEqual(['delivered', 'delivered'])
        expect(adapter.requests.at(-1)?.messages.at(-1)?.content.some(block => block.type === 'image')).toBe(true)
        const decipher = createDecipheriv('aes-128-ecb', Buffer.from(uploadKey, 'hex'), null)
        const stored = await scaffold.ctx.attachments.readImage(replyImage)
        expect(Buffer.concat([decipher.update(uploadedCiphertext), decipher.final()])).toEqual(Buffer.from(stored.data))
        await panel.getByRole('button', { name: 'All records', exact: true }).click()
        const imageRecord = panel.locator(`[data-delivery-id="${imageDelivery.id}"]`)
        expect(await panel.getByText('Image reply from the native Session', { exact: true }).count()).toBe(0)
        await imageRecord.getByText('Details', { exact: true }).click()
        await imageRecord.getByRole('button', { name: 'Received image 1', exact: true }).click()
        const preview = page.getByRole('dialog')
        await preview.waitFor()
        await expect.poll(() => preview.getByRole('img').evaluate(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)).toBe(true)
        await page.keyboard.press('Escape')
        await preview.waitFor({ state: 'hidden' })
        await panel.getByText('Reply receipts', { exact: true }).click()
        await panel.getByRole('button', { name: 'Reply image 2', exact: true }).click()
        await preview.getByRole('img').waitFor()
        await page.keyboard.press('Escape')
        await expect.poll(() => panel.locator('img').evaluateAll(images => images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0))).toBe(true)
        const summary = { title: await panel.getByRole('heading', { name: 'Bot', exact: true }).innerText(),
          connectionSteps, states: scaffold.ctx.atlasChannels.catalog().deliveries.map(item => item.status), replies: replies.length,
          nativeRequests: adapter.requests.length, retainedPausedInput: true, pausedStatus, imageParts: imageDelivery.replyParts?.length,
          botSessionGroup: true, directUserMessage: true, compactDeliveries: true,
          officialIcons: await panel.locator('img').evaluateAll(images => images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)) }
        await compareOrRefreshGolden(fileURLToPath(new URL('./expected/atlas-bots/flow.expected.json', import.meta.url)), JSON.stringify(summary, null, 2), scaffold.mode)
        const evidence = process.env.DSH_ATLAS_BOT_EVIDENCE === '1' ? fileURLToPath(new URL('../../../atlas/evidence/', import.meta.url)) : undefined
        if (evidence !== undefined) await mkdir(evidence, { recursive: true })
        await panel.getByRole('tab', { name: 'Overview', exact: true }).click()
        for (const theme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme: theme })
          for (const width of [1440, 1024, 390]) {
            await resizeBotPage(page, width)
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
            const bounds = await panel.boundingBox()
            expect(bounds!.x).toBeGreaterThanOrEqual(0)
            expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width)
            if (evidence !== undefined) await page.screenshot({ path: join(evidence, `bot-ui-refinement-20261103-${width}-${theme}.png`), fullPage: true })
          }
        }
        const chinese = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
        await chinese.goto(scaffold.authenticatedUrl)
        await chinese.getByRole('button', { name: 'Bot', exact: true }).click()
        const chinesePanel = chinese.locator('[data-atlas-bots]')
        await chinesePanel.getByRole('tab', { name: '概览', exact: true }).click()
        for (const theme of ['light', 'dark'] as const) {
          await chinese.emulateMedia({ colorScheme: theme })
          for (const width of [1440, 390]) {
            await resizeBotPage(chinese, width)
            if (width < 768 && !await chinesePanel.getByRole('tab', { name: '概览', exact: true }).isVisible()) {
              await chinesePanel.locator(`[data-bot-id="${node.id}"]`).click()
            }
            expect(await chinese.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
            await chinesePanel.getByRole('tab', { name: '概览', exact: true }).waitFor()
            if (evidence !== undefined) await chinese.screenshot({ path: join(evidence, `bot-ui-refinement-20261103-${width}-zh-${theme}.png`), fullPage: true })
          }
        }
        await resizeBotPage(chinese, 1440)
        if (process.env.ATLAS_UI_REVIEW_DIR) {
          await chinesePanel.getByRole('tab', { name: '会话', exact: true }).click()
          await chinese.emulateMedia({ colorScheme: 'light' })
          await chinesePanel.locator('[data-binding-key]').first().waitFor()
          await chinese.screenshot({ path: join(process.env.ATLAS_UI_REVIEW_DIR, 'bot-conversations.png'), animations: 'disabled' })
        }
        await chinesePanel.getByRole('tab', { name: '配置', exact: true }).click()
        await chinesePanel.getByRole('button', { name: '配置', exact: true }).click()
        expect(await chinesePanel.getByRole('combobox', { name: '智能体预设', exact: true }).innerText()).toBe('通用助理')
        expect(await chinesePanel.getByRole('combobox', { name: '权限', exact: true }).innerText()).toBe('工作区内修改')
        for (const theme of ['light', 'dark'] as const) {
          await chinese.emulateMedia({ colorScheme: theme })
          for (const width of [1440, 390]) {
            await resizeBotPage(chinese, width)
            expect(await chinese.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
            if (evidence !== undefined) await chinese.screenshot({ path: join(evidence, `bot-ui-refinement-20261103-form-${width}-${theme}.png`), fullPage: true })
          }
        }
        await chinesePanel.getByRole('button', { name: '取消', exact: true }).click()
        await chinese.close()
        await page.setViewportSize({ width: 1440, height: 900 })
        await panel.getByRole('tab', { name: 'Configuration', exact: true }).click()
        await panel.getByRole('button', { name: 'Configuration', exact: true }).click()
        await panel.getByRole('combobox', { name: 'Workspace', exact: true }).click()
        await page.getByRole('option', { name: 'Global workspace (read-only)', exact: true }).click()
        expect(await panel.getByRole('combobox', { name: 'Permissions', exact: true }).isDisabled()).toBe(true)
        const globalEvidence = process.env.DSH_ATLAS_BOT_GLOBAL_EVIDENCE === '1'
          ? fileURLToPath(new URL('../../../atlas/evidence/bot-global-workspace-20261110/', import.meta.url)) : undefined
        if (globalEvidence !== undefined) await mkdir(globalEvidence, { recursive: true })
        for (const theme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme: theme })
          for (const width of [1440, 390]) {
            await resizeBotPage(page, width)
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
            if (globalEvidence !== undefined) await page.screenshot({ path: join(globalEvidence, `global-${width}-${theme}.png`), fullPage: true })
          }
        }
        await panel.getByRole('button', { name: 'Save Bot', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasChannels.catalog().nodes[0]?.globalWorkspace).toBe(true)
        expect(scaffold.ctx.atlasChannels.catalog().nodes[0]).toMatchObject({ cwd: homedir(), permissionPreset: 'read-only' })
        await panel.getByText('Global workspace (read-only)', { exact: true }).waitFor()
        incoming('web-message-global', 'Read the two specified project files')
        await expect.poll(() => scaffold.ctx.atlasChannels.catalog().deliveries.find(item => item.incoming.messageId === 'web-message-global')?.status, { timeout: 15000 }).toBe('delivered')
        const globalSessionId = scaffold.ctx.atlasChannels.catalog().bindings[0]!.sessionId
        expect(globalSessionId).not.toBe(sessionId)
        expect(scaffold.ctx.agents.get(globalSessionId)?.session.header.cwd).toBe(homedir())
        const globalRequest = JSON.stringify(adapter.requests.at(-1))
        expect(globalRequest).toContain('global read-only workspace')
        expect(globalRequest).toContain('First global project evidence')
        expect(globalRequest).toContain('Second global project evidence')
        expect(globalRequest).toContain('read-only mode')
        expect(await readFile(firstFile, 'utf8')).toBe('First global project evidence')
        expect(await readFile(secondFile, 'utf8')).toBe('Second global project evidence')
        await panel.getByRole('button', { name: 'Configuration', exact: true }).click()
        expect(await panel.getByRole('combobox', { name: 'Workspace', exact: true }).innerText()).toBe('Global workspace (read-only)')
        await panel.getByRole('button', { name: 'Cancel', exact: true }).click()
        await panel.getByRole('button', { name: 'Stop connection', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasChannels.catalog().statuses[0]?.state).toBe('stopped')
        await panel.locator('[data-bot-detail]').getByText('Stopped', { exact: true }).waitFor()
        await panel.getByRole('button', { name: 'Start', exact: true }).waitFor()
        expect(await panel.getByRole('button', { name: 'Stop connection', exact: true }).count()).toBe(0)
        expect(replies).toHaveLength(5)
        expect(protocolErrors).toEqual([])
        expect(console.pageErrors).toEqual([])
      } finally { await browser.close() }
    } finally { await scaffold.close() }
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    await rm(root, { recursive: true, force: true })
  }
}, 120000)
