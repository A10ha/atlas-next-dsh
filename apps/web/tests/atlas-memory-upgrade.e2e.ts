/** 真实 Web 组合中的精简详情、AI 方法与全局便签保存验收。 */
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { LlmAdapter, type GenerateOptions, type LlmModelInfo, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-atlas-memory'
import type {} from '@deepseek-ai/dsh-atlas-workbench'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage, openSettings } from './support.ts'

const overlay = fileURLToPath(new URL('./atlas-memory-collection.overlay.yml', import.meta.url))
const anchors = ['ui-atlas-remotes', 'ui-atlas-memory', 'ui-atlas-workbench'].map(name =>
  fileURLToPath(new URL(`../../../packages/client/${name}/package.json`, import.meta.url)))

class MethodProvider extends LlmAdapter {
  requests: GenerateOptions[] = []
  override listModels(provider: string): Promise<readonly LlmModelInfo[]> { return Promise.resolve([{ provider, id: 'method-test', name: 'Method test' }]) }
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }
  override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(request)
    const input = JSON.stringify(request.messages)
    const text = input.includes('ATLAS_METHOD_PREPARATION') ? JSON.stringify({ kind: 'json', title: 'Classify network errors',
      purpose: 'Classify network errors for a retry decision.', steps: ['Read the supplied error code.', 'Return label and retryable fields.'],
      boundaries: ['Only classify text; do not execute commands.'], task: 'Classify the error ETIMEDOUT. Return label and retryable fields.',
      expectedJson: '{"label":"network-timeout","retryable":true}' }) : '{"retryable":true,"label":"network-timeout"}'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 8 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

class LearningRuleProvider extends MethodProvider {
  invalidPreview = false
  override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    const input = request.messages.find(message => message.source?.kind === 'atlas-memory-learning')
    if (input === undefined) { yield* super.stream(request); return }
    this.requests.push(request)
    const serialized = input.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
    const parsed = JSON.parse(serialized.split('Authorized frozen input:\n')[1]!) as { sources: { ref: { id: string }; spans: string[] }[] }
    const source = parsed.sources[0]!
    const draft = serialized.includes('Prefer release decisions.')
    const text = this.invalidPreview ? '{"proposals":[{"title":"Missing evidence"}]}' : JSON.stringify({
      proposals: [{ change: 'create', kind: 'fact', factType: 'conclusion',
        title: draft ? 'Draft release decision' : 'Current release decision', text: source.spans[0],
        citations: [{ sourceId: source.ref.id, span: 0 }], reason: 'Release criteria.' }] })
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 8 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('compares and publishes learning rules and traces a typed relationship at narrow width', async () => {
  const scaffold = await launchWebScaffold({ profile: { packages: [
    { dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true },
  ] } })
  const provider = new LearningRuleProvider()
  const registration = scaffold.ctx.llm.registerAdapter(['rule-fixture'], provider)
  try {
    const memory = scaffold.ctx.atlasMemory
    const policy = memory.catalog().governance
    expect((await memory.learningSettings({ ifPolicyRevision: policy.policyRevision, value: { ...policy.learning,
      model: { kind: 'specific', provider: 'rule-fixture', model: 'method-test' } } })).ok).toBe(true)
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      const console = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('button', { name: 'Memory preferences', exact: true }).click()
      const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
      await settings.getByText('Learning rules', { exact: true }).click()
      await settings.getByRole('textbox', { name: 'Custom extraction rules' }).fill('Prefer release decisions.')
      await settings.getByText('Compare rules on a sample', { exact: true }).click()
      await settings.getByRole('textbox', { name: 'Sample text' }).fill('The release checklist requires a manifest review. For this week only, review at the spare desk.')
      await settings.getByRole('button', { name: 'Compare current rules and draft', exact: true }).click()
      await settings.getByText('One-off excerpts skipped before extraction: 1', { exact: true }).waitFor()
      await settings.getByText('Current release decision', { exact: false }).waitFor()
      await settings.getByText('Draft release decision', { exact: false }).waitFor()
      expect(provider.requests).toHaveLength(2)
      provider.invalidPreview = true
      await settings.getByRole('textbox', { name: 'Sample text' }).fill('The regular parts shelf is Green.')
      await settings.getByRole('button', { name: 'Compare current rules and draft', exact: true }).click()
      await settings.getByText('Candidates retained from explicit wording: 1', { exact: true }).waitFor()
      await settings.getByText('The regular parts shelf is Green · Fact', { exact: true }).waitFor()
      expect(memory.catalog().entries).toEqual([])
      expect(memory.catalog().governance.batches).toEqual([])
      await settings.getByRole('button', { name: 'Publish rules', exact: true }).click()
      await expect.poll(() => memory.learningGuidance()).toBe('Prefer release decisions.')
      await settings.getByText('Rules version 1', { exact: false }).first().waitFor()
      await page.setViewportSize({ width: 390, height: 844 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      await settings.getByRole('button', { name: 'Close', exact: true }).click()
      await page.setViewportSize({ width: 1280, height: 844 })
      const scope = { kind: 'personal' } as const
      const project = await memory.entity({ name: 'North project', aliases: [], scope })
      const report = await memory.entity({ name: 'Monthly report', aliases: [], scope })
      const quote = 'North project adopts the Monthly report.'
      const evidence = await memory.create({ kind: 'fact', scope, title: 'Reporting conclusion', text: quote,
        source: { label: 'Meeting', text: quote }, candidate: false })
      if (!project.ok || !report.ok || !evidence.ok) throw Error('关系验收记录未创建')
      expect((await memory.knowledgeLink({ action: 'save', scope, predicate: 'adopts', detail: 'Applies to monthly reporting.',
        from: { kind: 'entity', id: project.value.id, revision: project.value.revision ?? 1 },
        to: { kind: 'entity', id: report.value.id, revision: report.value.revision ?? 1 },
        evidence: { memoryId: evidence.value.id, revision: evidence.value.revision, quote } })).ok).toBe(true)
      await page.getByRole('button', { name: 'Entity graph', exact: true }).click()
      const links = page.getByRole('region', { name: 'Knowledge relationships', exact: true })
      await links.getByText('North project · adopts → Monthly report', { exact: true }).click()
      await links.getByText(quote, { exact: true }).waitFor()
      expect(console.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { registration(); await scaffold.close() }
})

it('keeps facts compact while source and revision edits remain reviewable and persisted', async () => {
  const scaffold = await launchWebScaffold({ extraOverlayPath: overlay, extraInstallAnchors: anchors })
  try {
    await scaffold.ctx.atlasMemory.create({ kind: 'fact', scope: { kind: 'personal' }, title: 'Compact fact', text: 'Use a short result.',
      source: { label: 'User request', text: 'Original request evidence which is available when requested.' }, candidate: false })
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      const console = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('list', { name: 'Memory and materials' }).getByRole('button', { name: /Compact fact/ }).click()
      const detail = page.getByRole('complementary', { name: 'Memory details', exact: true })
      await expect.poll(() => detail.getByText('Use a short result.', { exact: true }).count()).toBe(1)
      expect(await detail.locator('details').count()).toBe(0)
      expect(await detail.getByText('Original request evidence which is available when requested.', { exact: true }).count()).toBe(0)
      await detail.getByRole('button', { name: 'View source', exact: true }).click()
      await detail.getByText('Original request evidence which is available when requested.', { exact: true }).waitFor()
      await detail.getByRole('button', { name: 'Back', exact: true }).click()
      await detail.getByRole('button', { name: 'Edit', exact: true }).click()
      const editor = page.getByRole('form', { name: 'Edit memory', exact: true })
      await editor.getByRole('textbox', { name: 'Content', exact: true }).fill('Use the revised short result.')
      await editor.getByRole('button', { name: 'Save revision', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entries[0]?.text).toBe('Use the revised short result.')
      await page.reload()
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('list', { name: 'Memory and materials' }).getByRole('button', { name: /Compact fact/ }).click()
      await detail.getByText('Use the revised short result.', { exact: true }).waitFor()
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      }
      expect(console.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})

it('keeps a nonmodal note usable across pages and reads the saved material after reload', async () => {
  const scaffold = await launchWebScaffold({ profile: { packages: [
    { dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true },
  ] } })
  try {
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      const console = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('button', { name: 'Quick note', exact: true }).click()
      const note = page.getByRole('region', { name: 'Quick note', exact: true })
      const input = note.getByRole('textbox', { name: 'Content', exact: true })
      await input.fill('Global note first input')
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      expect(await input.innerText()).toBe('Global note first input')
      await input.fill('Global note final input')
      await expect.poll(() => scaffold.ctx.atlasWorkbench.catalog().notes[0]?.text).toBe('Global note final input')
      expect(scaffold.ctx.atlasWorkbench.catalog().notes).toHaveLength(1)
      const noteId = scaffold.ctx.atlasWorkbench.catalog().notes[0]!.id
      expect(await page.locator('[aria-modal="true"]').count()).toBe(0)
      const initial = await note.boundingBox()
      const handle = note.getByRole('button', { name: 'Move note with drag or arrow keys', exact: true })
      await handle.focus()
      await page.keyboard.press('ArrowLeft')
      expect((await note.boundingBox())!.x).toBeLessThan(initial!.x)
      await note.getByRole('button', { name: 'Minimize note', exact: true }).click()
      expect(await input.count()).toBe(0)
      await page.getByRole('button', { name: 'Practices', exact: true }).click()
      await note.getByRole('button', { name: 'Restore note', exact: true }).click()
      expect(await input.innerText()).toBe('Global note final input')
      await note.getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: 'Quick note', exact: true }).click()
      expect(await input.innerText()).toBe('Global note final input')
      await page.setViewportSize({ width: 390, height: 844 })
      const box = await note.boundingBox()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(390)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      await note.getByRole('button', { name: 'Close', exact: true }).click()
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
      const toggle = settings.getByRole('switch', { name: 'Enable global quick notes', exact: true })
      await toggle.click()
      await settings.getByRole('button', { name: 'Close', exact: true }).click()
      await expect.poll(() => page.getByRole('button', { name: 'Quick note', exact: true }).count()).toBe(0)
      await page.reload()
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      expect(await page.getByRole('button', { name: 'Quick note', exact: true }).count()).toBe(0)
      await page.getByRole('button', { name: 'Material', exact: true }).click()
      await page.getByRole('list', { name: 'Memory and materials' }).locator(`[data-note-id="${noteId}"]`).click()
      await page.getByRole('complementary', { name: 'Material details' }).getByRole('paragraph')
        .filter({ hasText: 'Global note final input' }).waitFor()
      expect(console.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})

it('prepares a method from one sentence, checks without the expected answer and requires explicit adoption', async () => {
  const scaffold = await launchWebScaffold({ extraOverlayPath: overlay, extraInstallAnchors: anchors })
  const provider = new MethodProvider()
  const registration = scaffold.ctx.llm.registerAdapter(['method-controlled'], provider)
  try {
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      const console = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('button', { name: 'New', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Teach a practice', exact: true }).click()
      await page.getByRole('button', { name: 'Advanced sample checks', exact: true }).click()
      await page.getByRole('textbox', { name: 'Describe the method', exact: true }).fill('Classify network errors and decide whether a retry is appropriate.')
      const model = page.getByRole('combobox', { name: 'Model', exact: true })
      await model.click()
      await page.getByRole('option', { name: /Method test/ }).click()
      await page.getByRole('button', { name: 'Prepare with AI', exact: true }).click()
      await page.getByText('Classify network errors for a retry decision.', { exact: true }).waitFor()
      expect(scaffold.ctx.atlasMemory.catalog().entries[0]?.status).toBe('candidate')
      await page.getByRole('button', { name: 'Run validation', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entries[0]?.validations.at(-1)?.status).toBe('passed')
      expect(scaffold.ctx.atlasMemory.catalog().entries[0]?.status).toBe('candidate')
      const probe = provider.requests.find(request => JSON.stringify(request.messages).includes('Independent task:'))
      expect(probe).toBeDefined()
      const input = probe!.messages.flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : [])).join('\n')
      expect(input).not.toContain('{"label":"network-timeout","retryable":true}')
      expect(probe!.tools ?? []).toEqual([])
      await page.getByRole('button', { name: 'Use in future', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entries[0]?.status).toBe('confirmed')
      await page.reload()
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('button', { name: 'Practices', exact: true }).click()
      await page.getByRole('list', { name: 'Memory and materials', exact: true }).getByRole('button', { name: /Classify network errors/ }).click()
      await page.getByRole('complementary', { name: 'Memory details' }).getByText('Confirmed', { exact: false }).waitFor()
      expect(provider.requests).toHaveLength(2)
      await openSettings(page, 'en')
      await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
      expect(console.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { registration(); await scaffold.close() }
})
