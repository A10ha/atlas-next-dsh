/** 在正式 Atlas 组合中验证答案收藏、富文本、窄屏与原生图片冷恢复。 @module */
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { boot, createRuntimeResolution, loadProfileDirectory, PluginPackages, readProfilePatches } from '@deepseek-ai/dsh-app-boot'
import { provideCmdline } from '@deepseek-ai/dsh-cmdline'
import { prepareRecovery } from '@deepseek-ai/dsh-atlas-recovery'
import type {} from '@deepseek-ai/dsh-atlas-workbench'
import type { NoteId } from '@deepseek-ai/dsh-atlas-workbench/types'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { MockAdapter, textResponse } from '../../../packages/core/agent-loop/tests/mock-adapter.ts'
import { compareOrRefreshGolden, launchWebScaffold, seedSession, selectedSessionFixture, watchConsole } from './scaffold.ts'
import { newEnglishPage, revealNavigationDrawer, saveFailureShot } from './support.ts'

const model = { provider: 'deepseek-messages', model: 'deepseek-v4-flash' }
const markdown = '## Review checklist\n\n**Keep the evidence.**\n\n- [x] Read the source\n- [ ] Verify the result\n\n| Check | Result |\n| --- | --- |\n| Source | Saved |\n\n```ts\nconst ready = true\n```'
class MaterialAdapter extends MockAdapter {
  override async listModels(provider: string) { return [{ provider, id: model.model, name: 'Fixture model' }] }
}

it('collects an answer with native images, retains edits and restores both metadata and bytes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'atlas-forge-materials-'))
  const evidence = process.env.ATLAS_FORGE_EVIDENCE
  if (evidence) await mkdir(evidence, { recursive: true })
  const scaffold = await launchWebScaffold({ harnessHome: home, homeDataLayout: true, deepSeekMissingCredential: true,
    extraOverlayPath: fileURLToPath(new URL('./atlas-recovery.overlay.yml', import.meta.url)),
    profile: { packages: [{ dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }] } })
  let restarted: Context | undefined
  let transaction: Awaited<ReturnType<typeof prepareRecovery>> = undefined
  try {
    const ctx = scaffold.ctx
    const image = await ctx.attachments.saveImage({ mediaType: 'image/png', name: 'review.png',
      data: await readFile(new URL('../../../packages/llm/llm-pi-ai/tests/fixtures/qr-code.png', import.meta.url)) })
    const chunks: StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'text' }, { type: 'text-delta', index: 0, text: markdown },
      { type: 'block-end', index: 0, block: { type: 'text', text: markdown } },
      { type: 'block-start', index: 1, blockType: 'image' }, { type: 'block-end', index: 1, block: { type: 'image', attachment: image } },
      { type: 'usage', usage: { inputTokens: 10, outputTokens: 40 } }, { type: 'finish', reason: { kind: 'stop' } },
    ]
    ctx.effect(() => ctx.llm.registerAdapter([model.provider], new MaterialAdapter([chunks, textResponse('Which result needs verification?')])))
    await ctx.agentDefaultModel.saveSelection(model)
    const seed = await selectedSessionFixture(fileURLToPath(new URL('../../../snapshots/web/deepseek-messages-chat/session.v4.jsonl', import.meta.url)))
    const cwd = await realpath(scaffold.workspaceCwd)
    await ctx.workspaceRegistry.create(cwd, 'Review project')
    const sessionId = await seedSession({ ...scaffold, workspaceCwd: cwd, persistenceRoot: join(home, 'sessions') },
      await readFile(seed, 'utf8'), 'atlas-forge-materials')
    expect(await ctx.sessionPersistence.stat(sessionId)).toMatchObject({ header: { id: sessionId } })
    expect((await ctx.sessionQuery.listSessions()).map(row => row.header.id)).toContain(sessionId)
    const event = (await ctx.sessionQuery.readSession(sessionId)).events.find(row => row.type === 'assistant/message')
    if (event?.type !== 'assistant/message') throw new Error('Recorded answer missing')
    const entry = await ctx.atlasWorkbench.captureAnswer(sessionId, event.data.message.id,
      'open-recorded-source' as NoteId, new AbortController().signal)
    const browser = await chromium.launch()
    const page = await newEnglishPage(browser)
    try {
      page.setDefaultTimeout(15000)
      const console = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('button', { name: 'Material', exact: true }).click()
      await page.getByRole('list', { name: 'Memory and materials' }).getByRole('button', { name: /MESSAGES_WEB_READY/ }).click()
      const sourceDetail = page.getByRole('complementary', { name: 'Material details', exact: true })
      await sourceDetail.locator('summary').filter({ hasText: 'Original answer' }).click()
      await sourceDetail.getByRole('button', { name: 'Open source conversation', exact: true }).click()
      await sourceDetail.waitFor({ state: 'hidden' })
      await page.getByText('MESSAGES_WEB_READY', { exact: true }).waitFor()
      await ctx.atlasWorkbench.deleteNote({ id: entry.id, ifVersion: entry.version })
      await page.getByRole('button', { name: 'Quick note', exact: true }).click()
      const quick = page.getByRole('region', { name: 'Quick note', exact: true })
      await quick.getByRole('textbox', { name: 'Content', exact: true }).and(page.locator(':focus')).waitFor()
      expect(await quick.locator('[data-material-content]').evaluate(element => getComputedStyle(element).outlineStyle)).toBe('none')
      await quick.getByRole('textbox', { name: 'Content', exact: true }).fill('Existing thought')
      await quick.getByRole('textbox', { name: 'Content', exact: true }).press('ControlOrMeta+Enter')
      await expect.poll(() => ctx.atlasWorkbench.catalog().notes.some(note => note.text === 'Existing thought')).toBe(true)
      await quick.getByRole('button', { name: 'Close', exact: true }).click()
      const composer = page.locator('[data-composer-input][contenteditable="true"]:visible')
      await composer.fill('Prepare a review checklist with a picture.')
      await composer.press('Enter')
      await page.getByRole('heading', { name: 'Review checklist', exact: true }).waitFor()
      await page.getByRole('heading', { name: 'Review checklist', exact: true }).hover()
      await page.getByRole('button', { name: 'Save as material', exact: true }).last().click()
      await quick.waitFor()
      const document = quick.getByRole('textbox', { name: 'Content', exact: true })
      await document.waitFor()
      await expect.poll(() => document.locator('img[src]').evaluateAll(nodes => nodes.every(node => (node as HTMLImageElement).naturalWidth > 0))).toBe(true)
      expect(await document.locator('img[src]').count()).toBe(1)
      expect(await document.locator('table').count()).toBe(1)
      expect(await document.locator('pre').innerText()).toContain('const ready = true')
      expect(await document.locator('input[type="checkbox"]').count()).toBe(2)
      const checkbox = await document.locator('input[type="checkbox"]').first().boundingBox()
      const task = await document.locator('li').filter({ hasText: 'Read the source' }).locator('p').first().boundingBox()
      expect(task!.x).toBeGreaterThan(checkbox!.x + checkbox!.width)
      expect(Math.abs(task!.y + task!.height / 2 - checkbox!.y - checkbox!.height / 2)).toBeLessThan(8)
      const original = ctx.atlasWorkbench.catalog().notes.find(note => note.source !== undefined)!
      await document.press('ControlOrMeta+End')
      await document.press('Enter')
      await page.keyboard.type('Reviewed in the material editor.')
      await document.press('ControlOrMeta+a')
      const pastedBytes = await readFile(new URL('../../../packages/llm/llm-deepseek/tests/fixtures/red.png', import.meta.url))
      await document.evaluate((element, bytes) => {
        const clipboard = new DataTransfer()
        clipboard.items.add(new File([new Uint8Array(bytes)], 'pasted-red.png', { type: 'image/png' }))
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }))
      }, [...pastedBytes])
      await expect.poll(() => document.locator('img[src]').count()).toBe(2)
      expect(await document.innerText()).toContain('Keep the evidence.')
      expect(await document.innerText()).toContain('Reviewed in the material editor.')
      await quick.getByText('Saved as material', { exact: true }).waitFor()
      expect(ctx.atlasWorkbench.catalog().notes.find(note => note.id === original.id)?.images).toHaveLength(2)
      await expect.poll(() => document.locator('img[src]').evaluateAll(nodes => nodes.every(node => (node as HTMLImageElement).naturalWidth > 0))).toBe(true)
      await page.setViewportSize({ width: 819, height: 959 })
      const noteBounds = await quick.boundingBox()
      expect(noteBounds!.width).toBeGreaterThanOrEqual(500)
      expect(noteBounds!.height).toBeGreaterThanOrEqual(450)
      if (evidence) await page.screenshot({ path: join(evidence, 'quick-note-image-light-819.png'), animations: 'disabled' })
      await quick.getByRole('button', { name: 'Expand', exact: true }).click()
      await expect.poll(async () => (await quick.boundingBox())!.width).toBeGreaterThan(noteBounds!.width)
      await quick.getByRole('button', { name: 'Restore size', exact: true }).click()
      for (const width of [819, 390]) {
        await page.setViewportSize({ width, height: 959 })
        await expect.poll(() => quick.evaluate((element) => {
          const bounds = element.getBoundingClientRect()
          return bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight
        })).toBe(true)
        expect(await page.evaluate(() => window.document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await quick.getByRole('button', { name: 'Insert', exact: true }).click()
        const insertion = page.getByRole('menu')
        const insertionBounds = await insertion.boundingBox()
        expect(insertionBounds!.x).toBeGreaterThanOrEqual(0)
        expect(insertionBounds!.x + insertionBounds!.width).toBeLessThanOrEqual(width)
        await page.keyboard.press('Escape')
      }
      await page.setViewportSize({ width: 1680, height: 1000 })
      await document.press('ControlOrMeta+Enter')
      await expect.poll(() => ctx.atlasWorkbench.catalog().notes.find(note => note.id === original.id)?.text).toContain('Reviewed in the material editor.')
      await quick.getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: 'Open saved material', exact: true }).last().click()
      expect(await document.innerText()).toContain('Reviewed in the material editor.')
      expect(ctx.atlasWorkbench.catalog().notes).toHaveLength(2)
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const quickSettings = page.getByRole('dialog', { name: 'Settings', exact: true })
      await quickSettings.getByRole('button', { name: 'Dark', exact: true }).click()
      await quickSettings.getByRole('button', { name: 'Close', exact: true }).click()
      for (const width of [819, 390]) {
        await page.setViewportSize({ width, height: 959 })
        expect(await document.locator('img[src]').count()).toBe(2)
        expect(await page.evaluate(() => window.document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        if (evidence) await page.screenshot({ path: join(evidence, `quick-note-image-dark-${width}.png`), animations: 'disabled' })
      }
      await page.setViewportSize({ width: 1680, height: 1000 })
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await quickSettings.getByRole('button', { name: 'Light', exact: true }).click()
      await quickSettings.getByRole('button', { name: 'Close', exact: true }).click()
      await quick.getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('button', { name: 'Material', exact: true }).click()
      const list = page.getByRole('list', { name: 'Memory and materials' })
      expect(await list.getAttribute('data-layout')).toBe('cards')
      const card = list.getByRole('button', { name: /Review checklist/ })
      await card.click()
      const detail = page.getByRole('complementary', { name: 'Material details', exact: true })
      await detail.getByRole('button', { name: 'Edit', exact: true }).click()
      const editor = page.getByRole('region', { name: 'Edit material', exact: true })
      await editor.locator('summary').filter({ hasText: 'Properties' }).click()
      await editor.getByRole('checkbox', { name: 'Pinned', exact: true }).check()
      await editor.getByRole('combobox', { name: 'Color', exact: true }).click()
      await page.getByRole('option', { name: 'Blue', exact: true }).click()
      const manualImageBytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
      await editor.getByRole('textbox', { name: 'Content', exact: true }).evaluate((element, bytes) => {
        const clipboard = new DataTransfer()
        clipboard.items.add(new File([new Uint8Array(bytes)], 'manual.gif', { type: 'image/gif' }))
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }))
      }, [...manualImageBytes])
      await expect.poll(() => editor.getByRole('textbox', { name: 'Content', exact: true }).locator('img[src]').count()).toBe(3)
      await expect.poll(() => editor.getByRole('status').count()).toBe(0)
      expect(ctx.atlasWorkbench.catalog().notes.find(note => note.id === original.id)?.images).toHaveLength(2)
      expect(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true)
      await page.getByRole('button', { name: 'Automation tasks', exact: true }).click()
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await editor.waitFor()
      await expect.poll(() => editor.getByRole('textbox', { name: 'Content', exact: true }).locator('img[src]').count()).toBe(3)
      await expect.poll(() => editor.locator('img[src]').evaluateAll(nodes => nodes.every(node => (node as HTMLImageElement).naturalWidth > 0))).toBe(true)
      expect(await page.getByRole('button', { name: 'New memory', exact: true }).count()).toBe(0)
      await editor.locator('summary').filter({ hasText: 'Properties' }).click()
      expect(await editor.getByRole('checkbox', { name: 'Pinned', exact: true }).isChecked()).toBe(true)
      await editor.getByRole('textbox', { name: 'Title', exact: true }).scrollIntoViewIfNeeded()
      if (evidence) await page.screenshot({ path: join(evidence, 'editor-light.png'), animations: 'disabled' })
      await editor.getByRole('button', { name: 'Save', exact: true }).click()
      await detail.locator('summary').filter({ hasText: 'Original answer' }).click()
      expect(await detail.innerText()).toContain('Keep the evidence.')
      await detail.getByRole('button', { name: 'Open source conversation', exact: true }).click()
      await detail.waitFor({ state: 'hidden' })
      await page.reload()
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('button', { name: 'Material', exact: true }).click()
      await card.waitFor()
      const saved = ctx.atlasWorkbench.catalog().notes.find(note => note.id === original.id)!
      expect(saved).toMatchObject({ source: original.source, pinned: true, color: 'blue' })
      expect(saved.images).toHaveLength(3)
      expect(saved.images).toContainEqual(image)
      const pastedImage = saved.images!.find(item => saved.text.includes(`![pasted-red.png](atlas-image:${item.attachmentId})`))!
      const manualImage = saved.images!.find(item => saved.text.includes(`![manual.gif](atlas-image:${item.attachmentId})`))!
      expect(saved.text).toContain(`atlas-image:${manualImage.attachmentId}`)
      expect(saved.text).toContain(`atlas-image:${pastedImage.attachmentId}`)
      expect(saved.text).not.toContain('blob:')
      expect(saved.text).toContain(`atlas-image:${image.attachmentId}`)
      expect(saved.text).not.toContain('data:image')
      expect(await card.innerText()).toContain('1 of 2 done')
      expect(await card.innerText()).toContain('Keep the evidence.')
      expect(await card.innerText()).not.toContain('**')
      await page.getByRole('combobox', { name: 'Color', exact: true }).click()
      await page.getByRole('option', { name: 'Blue', exact: true }).click()
      await expect.poll(() => list.getByRole('listitem').count()).toBe(1)
      await page.getByRole('combobox', { name: 'Color', exact: true }).click()
      await page.getByRole('option', { name: 'All colors', exact: true }).click()
      await expect.poll(() => list.getByRole('listitem').count()).toBe(2)
      await page.getByRole('button', { name: 'List', exact: true }).click()
      expect(await list.getAttribute('data-layout')).toBe('list')
      await page.getByRole('button', { name: 'Cards', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
      await settings.getByRole('button', { name: 'Dark', exact: true }).click()
      await settings.getByRole('button', { name: 'Close', exact: true }).click()
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await expect.poll(() => page.evaluate(() => window.document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        if (evidence) await page.screenshot({ path: join(evidence, `materials-dark-${width}.png`), animations: 'disabled' })
      }
      expect(console.pageErrors).toEqual([])
      await compareOrRefreshGolden(fileURLToPath(new URL('./expected/atlas-forge-materials.md', import.meta.url)),
        JSON.stringify({ notes: ctx.atlasWorkbench.catalog().notes.length, layout: await list.getAttribute('data-layout'),
          sourceRetained: saved.source?.text === original.source?.text, images: saved.images?.length,
          edited: saved.text.includes('Reviewed in the material editor.'), pinned: saved.pinned, color: saved.color,
          tasks: await card.getByText('1 of 2 done', { exact: true }).innerText(),
          markdown: saved.text.replaceAll(image.attachmentId, 'IMAGE').replaceAll(pastedImage.attachmentId, 'PASTED_IMAGE')
            .replaceAll(manualImage.attachmentId, 'MANUAL_IMAGE') }, null, 2), scaffold.mode)
      const chinese = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'zh-CN', hasTouch: true })
      await chinese.emulateMedia({ colorScheme: 'dark' })
      const chineseConsole = watchConsole(chinese)
      await chinese.goto(scaffold.authenticatedUrl)
      await revealNavigationDrawer(chinese, 'zh')
      await chinese.getByRole('button', { name: '记忆库', exact: true }).tap()
      await chinese.getByRole('button', { name: '素材', exact: true }).tap()
      await chinese.getByRole('list', { name: '记忆与素材', exact: true }).getByRole('button', { name: /Review checklist/ }).tap()
      await chinese.getByRole('complementary', { name: '素材详情', exact: true }).getByRole('button', { name: '编辑', exact: true }).tap()
      const chineseEditor = chinese.getByRole('region', { name: '编辑素材', exact: true })
      await expect.poll(() => chineseEditor.getByRole('textbox', { name: '内容', exact: true }).evaluate(node => getComputedStyle(node).fontSize)).toBe('16px')
      expect(await chinese.evaluate(() => window.document.documentElement.scrollWidth)).toBe(390)
      if (evidence) await chinese.screenshot({ path: join(evidence, 'editor-zh-dark-390.png'), animations: 'disabled' })
      expect(chineseConsole.pageErrors).toEqual([])
      await chinese.close()
    } catch (error) { await saveFailureShot(page, 'atlas-forge-materials'); throw error }
    finally { await browser.close() }
    const saved = ctx.atlasWorkbench.catalog().notes.find(note => note.source !== undefined)!
    const preview = await ctx.atlasWorkbench.imagePreview(saved.id, image.attachmentId, new AbortController().signal)
    const pastedImage = saved.images!.find(item => saved.text.includes(`![pasted-red.png](atlas-image:${item.attachmentId})`))!
    const pastedPreview = await ctx.atlasWorkbench.imagePreview(saved.id, pastedImage.attachmentId, new AbortController().signal)
    const manualImage = saved.images!.find(item => saved.text.includes(`![manual.gif](atlas-image:${item.attachmentId})`))!
    const manualPreview = await ctx.atlasWorkbench.imagePreview(saved.id, manualImage.attachmentId, new AbortController().signal)
    const backup = await ctx.atlasRecovery.createBackup()
    const record = ctx.atlasRecovery.status().records.find(row => row.id === backup.id)!
    const inspection = ctx.atlasRecovery.preview({ id: record.id })
    expect(inspection.categories.find(row => row.name === 'attachments')?.files).toBeGreaterThan(0)
    await ctx.atlasWorkbench.deleteNote({ id: saved.id, ifVersion: saved.version })
    await ctx.atlasRecovery.restore({ id: record.id, expectedDigest: inspection.digest })
    const profile = ctx.profileContext
    await ctx.fiber.dispose()
    await rm(join(home, 'attachments'), { recursive: true, force: true })
    transaction = await prepareRecovery({ home, profileDir: profile.dir, profileName: profile.name })
    expect(transaction).toBeDefined()
    const loaded = loadProfileDirectory('material recovery test', profile.dir, profile.installAnchor)
    const resolution = await createRuntimeResolution({ home, profile: loaded, installAnchor: profile.installAnchor })
    restarted = await boot('material recovery test', join(profile.dir, 'cordis.yml'), readProfilePatches('material recovery test', profile), async (root) => {
      root.provide('profileContext', profile)
      provideCmdline(root, { args: [], exit: (code) => { throw new Error(`Unexpected exit ${code}`) },
        ready: { onReady: (callback) => { callback(); return () => {} } } })
      await root.plugin(PluginPackages, { resolution })
    })
    expect(restarted.atlasWorkbench.catalog().notes.find(note => note.id === saved.id)).toEqual(saved)
    expect(await restarted.atlasWorkbench.imagePreview(saved.id, image.attachmentId, new AbortController().signal)).toBe(preview)
    expect(await restarted.atlasWorkbench.imagePreview(saved.id, pastedImage.attachmentId, new AbortController().signal))
      .toBe(pastedPreview)
    expect(await restarted.atlasWorkbench.imagePreview(saved.id, manualImage.attachmentId, new AbortController().signal))
      .toBe(manualPreview)
    await transaction!.commit(); transaction = undefined
  } finally {
    await restarted?.fiber.dispose()
    await transaction?.rollback()
    await scaffold.close()
    await rm(home, { recursive: true, force: true })
  }
}, 120000)
