/** 正式组合中教学、候选采纳与修订不要求 JSON 检查。 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-atlas-memory'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage, writeComposerDraft } from './support.ts'

const longPractice = '整理反馈时，先核对原文和来源编号，再按对象归组，最后回查遗漏；不得补充原文没有的原因。'.repeat(28)
class PracticeProvider extends LlmAdapter {
  override async listModels(provider: string) { return [{ provider, id: 'practice', name: 'Practice fixture' }] }
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    const text = request.messages.some(message => message.source?.kind === 'atlas-memory-task' && message.source.task === 'feedback')
      ? JSON.stringify({ items: [], methodQuote: longPractice, methodTitle: '按来源核对反馈', methodEntities: [] }) : longPractice
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('remembers explicit teaching, reviews candidates and edits adopted practices in desktop and narrow layouts', async () => {
  const sc = await launchWebScaffold({ deepSeekMissingCredential: true, profile: { hmr: false, packages: [
    { dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true },
  ] } })
  const shots = process.env.ATLAS_MEMORY_UI_EVIDENCE
  if (shots) mkdirSync(shots, { recursive: true })
  try {
    const memory = sc.ctx.atlasMemory
    await sc.ctx.workspaceRegistry.create(sc.workspaceCwd, '做法验收项目')
    const pending = await memory.create({ kind: 'method', title: '核对反馈来源', text: '**适用**：整理用户反馈。\n\n1. 先归组反馈。\n2. 合并时保留来源。\n3. 最后回查原文。',
      source: { text: '处理反馈时先按对象归组，合并同类问题需保留来源，完成后逐项回查原文。', label: '待审核的原文' },
      scope: { kind: 'personal' }, candidate: true })
    if (!pending.ok) throw new Error('无法准备候选')
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN', hasTouch: true })
      const errors = watchConsole(page)
      const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, name), animations: 'disabled' }) }
      await page.goto(sc.authenticatedUrl)
      await page.getByRole('button', { name: '记忆库', exact: true }).click()
      await page.getByRole('button', { name: '做法', exact: true }).click()
      const list = page.getByRole('list', { name: '记忆与素材', exact: true })
      expect(await list.getByRole('listitem').count()).toBe(0)
      await page.getByRole('button', { name: '新增', exact: true }).click()
      await page.getByRole('menuitem', { name: '教一个做法', exact: true }).click()
      const editor = page.getByRole('region', { name: '教一个做法', exact: true })
      const content = editor.getByRole('textbox', { name: '何时使用、怎么做', exact: true })
      const save = editor.getByRole('button', { name: /^记住这个做法/ })
      await content.fill('评审材料时，先列风险，再逐项核对原文，最后列出未解决问题。')
      expect(await save.isDisabled()).toBe(true)
      expect(await editor.getByRole('combobox', { name: '模型', exact: true }).count()).toBe(0)
      expect(await editor.getByRole('textbox', { name: '预期 JSON 结果', exact: true }).count()).toBe(0)
      await editor.getByRole('combobox', { name: '适用范围', exact: true }).click()
      await page.getByRole('option', { name: '项目', exact: true }).click()
      await editor.getByRole('combobox', { name: '项目', exact: true }).click()
      await page.getByRole('option', { name: '做法验收项目', exact: true }).click()
      await shot('teaching-1280.png')
      await save.click()
      await expect.poll(() => memory.catalog().entries.find(entry => entry.title.startsWith('评审材料'))?.status).toBe('confirmed')
      const taught = memory.catalog().entries.find(entry => entry.title.startsWith('评审材料'))!
      expect(taught).toMatchObject({ methodAdoption: { revision: 1, origin: 'teaching' }, validations: [],
        scope: { kind: 'project', key: sc.workspaceCwd } })
      await list.locator(`[data-memory-id="${taught.id}"]`).click()
      const detail = page.getByRole('complementary', { name: '记忆详情', exact: true })
      await detail.getByText('未做执行验证', { exact: true }).waitFor()
      await detail.getByRole('button', { name: '编辑', exact: true }).click()
      const revise = page.getByRole('region', { name: '做法', exact: true })
      await revise.getByRole('textbox', { name: '何时使用、怎么做', exact: true }).fill('评审材料时，先逐项核对原文，再列风险和未解决问题。')
      await revise.getByRole('button', { name: /^保存并沿用/ }).click()
      await expect.poll(() => memory.catalog().entries.find(entry => entry.id === taught.id)?.revision).toBe(2)
      expect(memory.catalog().entries.find(entry => entry.id === taught.id)).toMatchObject({ status: 'confirmed',
        methodAdoption: { revision: 2, origin: 'review' }, validations: [], history: [{ methodAdoption: { revision: 1 } }] })
      await detail.getByRole('button', { name: '关闭', exact: true }).click()
      await page.getByRole('button', { name: /^待审核/ }).click()
      const queue = page.getByRole('region', { name: '待审核清单', exact: true })
      await queue.locator(`[data-memory-id="${pending.value.id}"]`).click()
      expect(await detail.getByRole('listitem').count()).toBe(3)
      expect(await detail.locator('strong').innerText()).toBe('适用')
      await detail.getByRole('button', { name: '查看原文', exact: true }).click()
      await detail.getByText(pending.value.source.text, { exact: true }).waitFor()
      await detail.getByRole('button', { name: '返回', exact: true }).click()
      await shot('candidate-1280.png')
      await detail.getByRole('button', { name: '以后沿用', exact: true }).click()
      await expect.poll(() => memory.catalog().entries.find(entry => entry.id === pending.value.id)?.status).toBe('confirmed')
      expect(memory.catalog().entries.find(entry => entry.id === pending.value.id)?.validations).toEqual([])
      await queue.getByText('暂无待审核内容', { exact: true }).waitFor()
      await page.getByRole('button', { name: '内容库', exact: true }).click()
      await page.getByRole('searchbox').fill(pending.value.title)
      expect(await list.locator(`[data-memory-id="${pending.value.id}"]`).count()).toBe(1)
      await page.getByRole('button', { name: '做法', exact: true }).click()
      await list.locator(`[data-memory-id="${pending.value.id}"]`).click()
      await shot('library-practice-1280.png')
      await detail.getByRole('button', { name: '高级样例检查', exact: true }).click()
      const checks = page.getByRole('region', { name: '做法', exact: true })
      await checks.getByRole('combobox', { name: '模型', exact: true }).waitFor()
      await checks.getByRole('button', { name: '返回', exact: true }).click()
      await detail.getByRole('button', { name: '停用', exact: true }).click()
      await expect.poll(() => memory.catalog().entries.find(entry => entry.id === pending.value.id)?.enabled).toBe(false)
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.setViewportSize({ width: 390, height: 844 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      await shot('detail-dark-390.png')
      await page.keyboard.press('Escape')
      await page.reload()
      expect(memory.catalog().entries.find(entry => entry.id === taught.id)?.methodAdoption?.revision).toBe(2)
      expect(errors.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await sc.close() }
})

it('keeps long practice review and reference dialogs inside the viewport with reachable actions', async () => {
  const sc = await launchWebScaffold({ deepSeekMissingCredential: true, profile: { hmr: false, packages: [
    { dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true },
  ] } })
  const unregister = sc.ctx.llm.registerAdapter(['practice-test'], new PracticeProvider())
  const model = { provider: 'practice-test', model: 'practice' }
  try {
    await sc.ctx.agentDefaultModel.saveSelection(model)
    const policy = sc.ctx.atlasMemory.catalog().governance
    expect((await sc.ctx.atlasMemory.learningSettings({ ifPolicyRevision: policy.policyRevision,
      value: { ...sc.ctx.atlasMemory.learningPolicy(), model: { kind: 'specific', ...model } } })).ok).toBe(true)
    await sc.ctx.workspaceRegistry.create(sc.workspaceCwd, 'Practice workspace')
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      const errors = watchConsole(page)
      await page.setViewportSize({ width: 1280, height: 720 })
      await page.goto(sc.authenticatedUrl)
      const workspace = page.getByRole('treeitem').filter({ hasText: 'Practice workspace' }).first()
      await workspace.hover()
      await workspace.getByRole('button', { name: 'New session in Practice workspace', exact: true }).click()
      const composer = page.locator('[data-composer-input]').first()
      await writeComposerDraft(page, composer, 'Explain a reusable practice for organizing feedback.')
      await composer.press('Enter')
      await page.getByRole('button', { name: 'Learn from this answer', exact: true }).click()
      await expect.poll(() => sc.ctx.atlasMemory.catalog().answerFeedback?.[0]?.state, { timeout: 15000 }).toBe('ready')
      expect(sc.ctx.atlasMemory.catalog().entries[0]?.text).toBe(longPractice)
      await page.getByRole('button', { name: 'Memory status', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Memory status', exact: true })
      const fits = async () => dialog.evaluate((node) => {
        const box = node.getBoundingClientRect()
        return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth
      })
      expect(await fits()).toBe(true)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.emulateMedia({ colorScheme: 'dark' })
      expect(await fits()).toBe(true)
      await dialog.getByRole('button', { name: 'Use in future', exact: true }).click()
      await expect.poll(() => sc.ctx.atlasMemory.catalog().entries[0]?.status).toBe('confirmed')
      expect(sc.ctx.atlasMemory.catalog().entries[0]?.validations).toEqual([])
      await expect.poll(() => page.getByRole('button', { name: 'Memory status', exact: true }).getAttribute('aria-busy')).toBe('false')
      if (process.env.ATLAS_MEMORY_UI_EVIDENCE) await page.screenshot({ path: join(process.env.ATLAS_MEMORY_UI_EVIDENCE, 'long-practice-dark-390.png'), animations: 'disabled' })
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await writeComposerDraft(page, composer, '整理反馈时要怎样核对来源并回查遗漏？')
      await composer.press('Enter')
      await page.getByRole('button', { name: 'Memory shared with this turn: 1', exact: true }).click()
      const references = page.getByRole('dialog', { name: 'Memory shared with this turn: 1', exact: true })
      expect(await references.evaluate((node) => {
        const r = node.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight
      })).toBe(true)
      await references.getByRole('button', { name: 'Not for this question', exact: true }).click()
      await references.waitFor({ state: 'hidden' })
      expect(errors.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { unregister(); await sc.close() }
})
