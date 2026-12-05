/** 使用真实 Web 组合和可延迟的模型验证回答学习与撤销。 */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage, writeComposerDraft } from './support.ts'
import type {} from '@deepseek-ai/dsh-atlas-learning'

const fact = 'The permanent receiving dock at Hazel Wharf is Bay Seven.'
class FeedbackProvider extends LlmAdapter {
  started = Promise.withResolvers<undefined>()
  release = Promise.withResolvers<undefined>()
  settled = Promise.withResolvers<undefined>()
  comparisonStarted = Promise.withResolvers<undefined>()
  comparisonRelease = Promise.withResolvers<undefined>()
  comparisonFinished = Promise.withResolvers<undefined>()
  comparisonRestarted = Promise.withResolvers<undefined>()
  comparisonResume = Promise.withResolvers<undefined>()
  comparisons = 0
  reviews = 0
  response = fact
  approve = true
  override async listModels(provider: string) { return [{ provider, id: 'memory', name: 'Answer learning fixture' }] }
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model }
  }
  override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    let text = this.response
    if (request.messages.some(message => message.source?.kind === 'atlas-memory-task' && message.source.task === 'feedback')) {
      const review = request.messages.some(message => message.content.some(part => part.type === 'text' && part.text.includes('ATLAS_ANSWER_REVIEW')))
      if (review && ++this.reviews === 1) {
        this.started.resolve(undefined)
        await this.release.promise
        this.settled.resolve(undefined)
      }
      text = review ? JSON.stringify({ approved: this.approve ? [{ index: 0, kind: 'fact' }] : [] }) : '{"items":[{"index":0,"kind":"fact"}]}'
      if (request.messages.some(message => message.content.some(part => part.type === 'text' && part.text.startsWith('ATLAS_SCHEDULE_REVIEW')))) {
        if (++this.comparisons === 2) {
          this.comparisonStarted.resolve(undefined)
          await this.comparisonRelease.promise
          this.comparisonFinished.resolve(undefined)
        } else if (this.comparisons === 3) {
          this.comparisonRestarted.resolve(undefined)
          await this.comparisonResume.promise
        }
        text = JSON.stringify({ pairs: [{ index: 0, decision: 'disjoint' }] })
      }
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 8 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('withdraws an in-flight like before late output and restores the latest mark after reload', async () => {
  const sc = await launchWebScaffold({ deepSeekMissingCredential: true, profile: { packages: [
    { dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }] } })
  const provider = new FeedbackProvider()
  const unregister = sc.ctx.llm.registerAdapter(['answer-test'], provider)
  const model = { provider: 'answer-test', model: 'memory' }
  const memory = sc.ctx.atlasMemory
  let id = ''
  try {
    const saved = await memory.learningSettings({ ifPolicyRevision: memory.catalog().governance.policyRevision,
      value: { ...memory.learningPolicy(), model: { kind: 'specific', ...model } } })
    expect(saved.ok).toBe(true)
    await sc.ctx.agentDefaultModel.saveSelection(model)
    await sc.ctx.workspaceRegistry.create(sc.workspaceCwd, 'Feedback workspace')
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      const errors = watchConsole(page)
      const open = async () => {
        const action = page.getByRole('button', { name: /^(Learn from this answer|Undo learning mark)$/ }).first()
        if (await action.isVisible()) return
        await page.locator(`[data-row-key="session:${id}"]`).click()
        await action.waitFor()
      }
      await page.goto(sc.authenticatedUrl)
      const workspace = page.getByRole('treeitem').filter({ hasText: 'Feedback workspace' }).first()
      await workspace.hover()
      await workspace.getByRole('button', { name: 'New session in Feedback workspace', exact: true }).click()
      const composer = page.locator('[data-composer-input]').first()
      await composer.waitFor()
      await writeComposerDraft(page, composer, fact)
      await composer.press('Enter')
      const up = page.getByRole('button', { name: 'Learn from this answer', exact: true })
      const down = page.getByRole('button', { name: 'Exclude this answer from learning', exact: true })
      const undo = page.getByRole('button', { name: 'Undo learning mark', exact: true })
      const statusButton = page.getByRole('button', { name: 'Memory status', exact: true })
      const dialog = page.getByRole('dialog', { name: 'Memory status', exact: true })
      await up.click()
      await statusButton.first().click()
      await dialog.getByText('Preparing candidates…', { exact: true }).waitFor()
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      await provider.started.promise
      id = memory.catalog().answerFeedback![0]!.sessionId
      await writeComposerDraft(page, page.locator('[data-composer-input]').first(), 'Work continues')
      await down.click()
      await expect.poll(() => memory.catalog().answerFeedback?.[0]?.rating).toBe('negative')
      provider.release.resolve(undefined)
      await provider.settled.promise
      await page.reload()
      await open()
      await expect.poll(() => undo.getAttribute('aria-pressed')).toBe('true')
      expect(memory.catalog().entries).toHaveLength(0)
      const mark = memory.catalog().answerFeedback![0]!
      const native = await sc.ctx.messageFeedback.list({ sessionId: mark.sessionId })
      expect(native.ok && native.value.items).toMatchObject([{ messageId: mark.messageId, rating: 'negative', version: mark.version }])
      await up.click()
      await statusButton.first().click()
      expect({ title: await dialog.getByRole('heading').first().innerText(), excerpt: await dialog.locator('blockquote').innerText(),
        adopted: await dialog.getByText('Automatically adopted').innerText(), active: await undo.getAttribute('aria-pressed') }).toMatchInlineSnapshot(`
        {
          "active": "true",
          "adopted": "Automatically adopted",
          "excerpt": "The permanent receiving dock at Hazel Wharf is Bay Seven.",
          "title": "Memory status",
        }
      `)
      await page.setViewportSize({ width: 390, height: 844 })
      expect(await dialog.evaluate(node => node.getBoundingClientRect().width)).toBeLessThanOrEqual(390)
      if (process.env.ATLAS_ANSWER_EVIDENCE) await page.screenshot({ path: process.env.ATLAS_ANSWER_EVIDENCE, animations: 'disabled' })
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      await page.setViewportSize({ width: 1280, height: 900 })
      expect(memory.catalog().entries.map(entry => entry.status)).toEqual(['confirmed'])
      await statusButton.first().click()
      await dialog.getByText('Auto-adopted 1 · This project', { exact: true }).waitFor()
      expect(await dialog.innerText()).toContain('This project')
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      const before = memory.catalog().answerFeedback?.[0]
      expect(before?.entries).toHaveLength(1)
      await undo.click()
      await expect.poll(() => memory.catalog().entries[0]?.status).toBe('withdrawn')
      expect(memory.catalog().answerFeedback).toEqual([])
      await page.reload()
      await open()
      await up.waitFor()
      expect(await up.getAttribute('aria-pressed')).toBe('false')
      const manualText = 'The Tideglass binder uses violet tabs.'
      const manual = await memory.create({ kind: 'fact', title: 'Tideglass binder', text: manualText,
        scope: { kind: 'personal' }, source: { label: 'Reference', text: manualText }, candidate: false })
      const dividerText = 'The Tideglass binder uses a reinforced blue divider for the monthly time sheets.'
      const dividerSource = 'Keep the reinforced blue divider at the front of the Tideglass binder. File each signed time sheet behind it, then use a violet tab to label the month.'
      const divider = await memory.create({ kind: 'fact', title: 'Tideglass divider', text: dividerText, candidate: false,
        scope: { kind: 'project', key: sc.workspaceCwd }, source: { label: 'Filing notes', text: dividerSource } })
      if (!manual.ok || !divider.ok) throw Error('预置记忆失败')
      const savedManual = memory.catalog().entries.find(entry => entry.id === manual.value.id)
      const input = page.locator('[data-composer-input]').first()
      await writeComposerDraft(page, input, 'Tideglass binder tabs and divider')
      await input.press('Enter')
      await expect.poll(() => up.count()).toBe(2)
      const refs = page.getByRole('button', { name: 'Memory shared with this turn: 2' })
      await refs.click()
      const evidence = page.getByRole('dialog', { name: 'Memory shared with this turn: 2' })
      const binderRow = evidence.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Tideglass binder', exact: true }) })
      const dividerRow = evidence.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Tideglass divider', exact: true }) })
      const sourceToggle = binderRow.getByRole('button', { name: 'View source', exact: true })
      expect(await sourceToggle.getAttribute('aria-expanded')).toBe('false')
      expect(await binderRow.locator('blockquote').isVisible()).toBe(false)
      expect({ binder: await binderRow.getByText('Across my chats', { exact: true }).innerText(),
        divider: await dividerRow.getByText('This project', { exact: true }).innerText(),
        hint: await evidence.getByText('Recall feedback only applies to this question in this chat.', { exact: true }).count(),
        summaries: [await binderRow.locator('p').first().innerText(), await dividerRow.locator('p').first().innerText()] }).toMatchInlineSnapshot(`
          {
            "binder": "Across my chats",
            "divider": "This project",
            "hint": 1,
            "summaries": [
              "The Tideglass binder uses violet tabs.",
              "The Tideglass binder uses a reinforced blue divider for the monthly time sheets.",
            ],
          }
        `)
      await sourceToggle.press('Enter')
      expect(await sourceToggle.getAttribute('aria-expanded')).toBe('true')
      expect(await binderRow.locator('blockquote').innerText()).toBe(manualText)
      if (process.env.ATLAS_REFERENCES_EVIDENCE) await page.screenshot({ path: process.env.ATLAS_REFERENCES_EVIDENCE, animations: 'disabled' })
      await sourceToggle.press('Space')
      expect(await binderRow.locator('blockquote').isVisible()).toBe(false)
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.setViewportSize({ width: 360, height: 380 })
      expect(await evidence.evaluate(node =>
        node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().bottom <= innerHeight)).toBe(true)
      if (process.env.ATLAS_REFERENCES_DARK_EVIDENCE) {
        await page.screenshot({ path: process.env.ATLAS_REFERENCES_DARK_EVIDENCE, animations: 'disabled' })
      }
      await dividerRow.getByRole('button', { name: 'View source', exact: true }).click()
      expect(await dividerRow.locator('blockquote').innerText()).toBe(dividerSource)
      const closeReference = evidence.getByRole('button', { name: 'Close', exact: true })
      const closeBeforeScroll = await closeReference.boundingBox()
      expect(await evidence.getByRole('list').evaluate((list) => {
        const body = list.parentElement
        if (!body) return false
        body.scrollTop = body.scrollHeight
        return body.scrollTop > 0
      })).toBe(true)
      expect(await closeReference.boundingBox()).toEqual(closeBeforeScroll)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.emulateMedia({ colorScheme: 'light' })
      if (process.env.ATLAS_UI_REVIEW_DIR) {
        await binderRow.getByRole('button', { name: 'Edit memory', exact: true }).click()
        const correction = evidence.getByRole('form', { name: 'Edit memory', exact: true })
        await correction.waitFor()
        await page.screenshot({ path: join(process.env.ATLAS_UI_REVIEW_DIR, 'memory-reference-edit.png'), animations: 'disabled' })
        await correction.getByRole('button', { name: 'Cancel', exact: true }).click()
        await refs.click()
      }
      await binderRow.getByRole('button', { name: 'Incorrect recall' }).click()
      await evidence.waitFor({ state: 'hidden' })
      expect(memory.catalog().answerFeedback?.[0]?.wrongRecall?.id).toBe(manual.value.id)
      const turnActions = refs.locator('xpath=ancestor::*[@data-turn-tail][1]')
      await turnActions.getByRole('button', { name: 'Undo learning mark' }).click()
      await expect.poll(() => memory.catalog().answerFeedback).toEqual([])
      await turnActions.getByRole('button', { name: 'Exclude this answer from learning' }).click()
      await expect.poll(() => memory.catalog().answerFeedback?.[0]?.recalled?.map(row => row.id).sort())
        .toEqual([manual.value.id, divider.value.id].sort())
      await statusButton.last().click()
      const reasons = dialog
      if (process.env.ATLAS_RECALL_EVIDENCE) {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.screenshot({ path: process.env.ATLAS_RECALL_EVIDENCE, animations: 'disabled' })
        await page.setViewportSize({ width: 1280, height: 900 })
      }
      await reasons.getByRole('button', { name: manualText, exact: true }).click()
      await reasons.waitFor({ state: 'hidden' })
      await statusButton.last().click()
      await reasons.getByText('Incorrect recall', { exact: true }).first().waitFor()
      await page.reload()
      await open()
      await statusButton.last().click()
      expect(await reasons.getByRole('button', { name: manualText }).getAttribute('aria-pressed')).toBe('true')
      await reasons.getByRole('button', { name: 'Poor answer', exact: true }).click()
      await reasons.waitFor({ state: 'hidden' })
      await statusButton.last().click()
      await expect.poll(() => reasons.getByRole('button', { name: 'Poor answer', exact: true }).getAttribute('aria-pressed')).toBe('true')
      await reasons.getByRole('button', { name: 'Close', exact: true }).click()
      await expect.poll(() => memory.catalog().answerFeedback?.[0]?.wrongRecall).toBeUndefined()
      await undo.click()
      await expect.poll(() => memory.catalog().answerFeedback).toEqual([])
      expect(memory.catalog().entries.find(entry => entry.id === manual.value.id)).toEqual(savedManual)
      await refs.click()
      await binderRow.getByRole('button', { name: 'Edit memory', exact: true }).click()
      const correctionForm = evidence.getByRole('form', { name: 'Edit memory', exact: true })
      const revised = 'The Tideglass binder uses teal tabs.'
      await correctionForm.getByRole('textbox', { name: 'Content', exact: true }).fill(revised)
      await correctionForm.getByRole('button', { name: 'Save revision', exact: true }).click()
      await expect.poll(() => memory.catalog().entries.find(entry => entry.id === manual.value.id)?.text).toBe(revised)
      expect(memory.catalog().entries.find(entry => entry.id === manual.value.id)?.source).toEqual(savedManual?.source)
      await evidence.waitFor({ state: 'hidden' })
      for (const temporary of [true, false]) expect((await memory.temporarySession({ sessionId: mark.sessionId, temporary,
        ifPolicyRevision: memory.catalog().governance.policyRevision })).ok).toBe(true)
      await writeComposerDraft(page, input, 'Keep my unfinished question')
      const calls = provider.reviews
      await up.first().click()
      await statusButton.first().click()
      await dialog.getByText('Source restricted · answer not learned', { exact: true }).waitFor()
      expect(await dialog.getByRole('button', { name: 'Retry', exact: true }).count()).toBe(0)
      if (process.env.ATLAS_PROTECTED_EVIDENCE) await page.screenshot({ path: process.env.ATLAS_PROTECTED_EVIDENCE, animations: 'disabled' })
      await dialog.getByRole('button', { name: 'Write a memory' }).click()
      const note = dialog
      const field = note.getByRole('textbox', { name: 'What should this chat remember?' })
      expect(await field.inputValue()).toBe('')
      const text = 'Use indigo labels for my meeting notes.'
      await field.fill(text)
      await note.getByRole('button', { name: 'Save', exact: true }).click()
      await note.getByText('Saved to this chat.').waitFor()
      await note.getByRole('button', { name: 'Close' }).click()
      const compactStatus = statusButton.first()
      expect(await compactStatus.evaluate(node => node.getBoundingClientRect().height)).toBeLessThanOrEqual(40)
      expect(await page.getByText('Source restricted · answer not learned', { exact: true }).count()).toBe(0)
      expect(await page.getByRole('button', { name: 'Write a memory', exact: true }).count()).toBe(0)
      if (process.env.ATLAS_FOOTER_EVIDENCE) await page.screenshot({ path: process.env.ATLAS_FOOTER_EVIDENCE, animations: 'disabled' })
      expect(await input.innerText()).toContain('Keep my unfinished question')
      await undo.click()
      await expect.poll(() => memory.catalog().answerFeedback).toEqual([])
      expect(memory.catalog().entries.find(entry => entry.text === text)).toMatchObject({ status: 'confirmed',
        scope: { kind: 'session', key: mark.sessionId }, source: { label: 'Added by you', text } })
      expect(provider.reviews).toBe(calls)
      provider.response = 'A brass bell marks the packing bench in Rowan Hall.'
      provider.approve = false
      await writeComposerDraft(page, input, provider.response)
      await input.press('Enter')
      const lastTurn = page.getByRole('button', { name: 'Learn from this answer', exact: true }).last()
      await expect.poll(() => page.getByText(provider.response, { exact: true }).count()).toBeGreaterThanOrEqual(2)
      await lastTurn.click()
      await statusButton.last().click()
      await dialog.getByText(/^Pending 1/).waitFor()
      const confirm = dialog.getByRole('button', { name: 'Confirm memory', exact: true })
      await confirm.waitFor()
      expect(await dialog.locator('blockquote').innerText()).toBe(provider.response)
      await dialog.getByRole('button', { name: 'Ask the model to review again', exact: true }).waitFor()
      const reviewCount = provider.reviews
      if (process.env.ATLAS_CONFIRM_EVIDENCE) await page.screenshot({ path: process.env.ATLAS_CONFIRM_EVIDENCE, animations: 'disabled' })
      await confirm.click()
      await dialog.getByText('Confirmed', { exact: true }).waitFor()
      expect(await confirm.count()).toBe(0)
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: 'Exclude this answer from learning', exact: true }).last().click()
      await statusButton.last().click()
      await dialog.getByRole('button', { name: 'Poor answer', exact: true }).waitFor()
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: 'Undo learning mark', exact: true }).last().click()
      await expect.poll(() => memory.catalog().answerFeedback).toEqual([])
      await page.reload()
      expect(memory.catalog().entries.find(entry => entry.text === provider.response)?.status).toBe('confirmed')
      expect(provider.reviews).toBe(reviewCount)
      await open()
      provider.response = 'The spare clipboard at Seal Bridge is pear wood.'
      await writeComposerDraft(page, input, provider.response)
      await input.press('Enter')
      await expect.poll(() => page.getByText(provider.response, { exact: true }).count()).toBeGreaterThanOrEqual(2)
      await page.getByRole('button', { name: 'Learn from this answer', exact: true }).last().click()
      await statusButton.last().click()
      await dialog.getByText(/^Pending 1/).waitFor()
      await confirm.waitFor()
      const pending = memory.catalog().entries.find(entry => entry.text === provider.response)!
      const correction = 'The spare clipboard at Seal Bridge is cherry wood.'
      expect((await memory.edit({ id: pending.id, ifVersion: pending.version, action: 'revise',
        text: correction, source: { text: correction, label: 'Corrected by owner' } })).ok).toBe(true)
      await confirm.waitFor({ state: 'detached' })
      expect(await dialog.locator('blockquote').innerText()).toBe(provider.response)
      expect(await memory.edit({ id: pending.id, ifVersion: pending.version, action: 'confirm' })).toMatchObject({ ok: false, code: 'conflict' })
      expect(memory.catalog().entries.find(entry => entry.id === pending.id)).toMatchObject({ status: 'candidate', text: correction })
      expect(errors.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { provider.release.resolve(undefined); unregister(); await sc.close() }
})

it('keeps the early-shift rule after switching or undoing learning for the late shift', async () => {
  const sc = await launchWebScaffold({ deepSeekMissingCredential: true, profile: { packages: [
    { dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }] } })
  const provider = new FeedbackProvider()
  provider.release.resolve(undefined)
  provider.response = 'At Briar Press the late shift collects keys at the south counter.'
  const remove = sc.ctx.llm.registerAdapter(['shift-test'], provider)
  const model = { provider: 'shift-test', model: 'memory' }
  const memory = sc.ctx.atlasMemory
  try {
    expect((await memory.learningSettings({ ifPolicyRevision: memory.catalog().governance.policyRevision,
      value: { ...memory.learningPolicy(), model: { kind: 'specific', ...model } } })).ok).toBe(true)
    await sc.ctx.agentDefaultModel.saveSelection(model)
    await sc.ctx.workspaceRegistry.create(sc.workspaceCwd, 'Shift schedule')
    const original = 'At Briar Press the early shift collects keys at the north counter.'
    const prior = await memory.create({ kind: 'fact', title: original, text: original, scope: { kind: 'project', key: sc.workspaceCwd },
      source: { label: 'Owner', text: original }, candidate: false })
    if (!prior.ok) throw Error('无法准备早班安排')
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      await page.goto(sc.authenticatedUrl)
      const workspace = page.getByRole('treeitem').filter({ hasText: 'Shift schedule' }).first()
      await workspace.hover()
      await workspace.getByRole('button', { name: 'New session in Shift schedule', exact: true }).click()
      const composer = page.locator('[data-composer-input]').first()
      await writeComposerDraft(page, composer, provider.response)
      await composer.press('Enter')
      const up = page.getByRole('button', { name: 'Learn from this answer', exact: true })
      const down = page.getByRole('button', { name: 'Exclude this answer from learning', exact: true })
      await up.click()
      await provider.comparisonStarted.promise
      const statusButton = page.getByRole('button', { name: 'Memory status', exact: true })
      const evidence = page.getByRole('dialog', { name: 'Memory status', exact: true })
      const mark = memory.catalog().answerFeedback!.find(row => row.rating === 'positive')!
      await down.click()
      await statusButton.click()
      await evidence.getByRole('button', { name: 'Poor answer', exact: true }).waitFor()
      await evidence.getByRole('button', { name: 'Close', exact: true }).click()
      provider.comparisonRelease.resolve(undefined)
      await provider.comparisonFinished.promise
      expect(memory.catalog().answerFeedback?.[0]?.rating).toBe('negative')
      expect(memory.catalog().entries.some(entry => entry.text === provider.response)).toBe(false)
      await up.click()
      await provider.comparisonRestarted.promise
      expect(memory.catalog().answerFeedback?.[0]).toMatchObject({ rating: 'positive', state: 'working', entries: [] })
      expect(memory.catalog().entries.map(entry => entry.id)).toEqual([prior.value.id])
      provider.comparisonResume.resolve(undefined)
      await statusButton.click()
      await evidence.getByText(/^Auto-adopted 1/).waitFor()
      expect(await evidence.locator('blockquote').innerText()).toBe(provider.response)
      if (process.env.ATLAS_SHIFT_EVIDENCE) await page.screenshot({ path: process.env.ATLAS_SHIFT_EVIDENCE, animations: 'disabled' })
      await evidence.getByRole('button', { name: 'Close', exact: true }).click()
      const records = () => memory.catalog().entries
      expect(records().filter(r => r.text === provider.response && r.status === 'confirmed')).toHaveLength(1)
      expect(memory.catalog().answerFeedback?.[0]?.version).not.toBe(mark.version)
      await page.getByRole('button', { name: 'Undo learning mark', exact: true }).click()
      await expect.poll(() => records().filter(r => r.text === provider.response && r.status === 'confirmed')).toHaveLength(0)
      await page.reload()
      if (!await up.isVisible()) await page.locator(`[data-row-key="session:${mark.sessionId}"]`).click()
      await up.waitFor()
      expect(await up.getAttribute('aria-pressed')).toBe('false')
      expect(records().find(r => r.id === prior.value.id)).toMatchObject({ status: 'confirmed', text: original, version: prior.value.version })
      expect(memory.catalog().answerFeedback).toEqual([])
    } finally { await browser.close() }
  } finally { provider.comparisonRelease.resolve(undefined); provider.comparisonResume.resolve(undefined); remove(); await sc.close() }
})
