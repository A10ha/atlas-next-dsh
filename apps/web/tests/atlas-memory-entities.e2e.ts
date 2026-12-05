/** 真实 Web 组合中的类型化实体、版本化引用与单次学习审核验收。 */
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { LlmAdapter, type GenerateOptions, type LlmModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-atlas-memory'
import type {} from '@deepseek-ai/dsh-atlas-learning'
import type { AtlasLearningBatchId, AtlasMemoryMaterialId, AtlasMemoryProposalId, MemoryResult } from '@deepseek-ai/dsh-atlas-memory/types'
import { compareOrRefreshGolden, launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage, openSettings } from './support.ts'

const overlay = fileURLToPath(new URL('./atlas-memory-entities.overlay.yml', import.meta.url))
const anchors = [
  ...['ui-atlas-remotes', 'ui-atlas-memory', 'ui-atlas-workbench'].map(name => fileURLToPath(new URL(`../../../packages/client/${name}/package.json`, import.meta.url))),
  ...['atlas-decision', 'atlas-learning'].map(name => fileURLToPath(new URL(`../../../packages/atlas/${name}/package.json`, import.meta.url))),
]
const personal = { kind: 'personal' as const }
function value<T>(result: MemoryResult<T>): T {
  if (!result.ok) throw new Error(`受控夹具失败：${result.code}`)
  return result.value
}
function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => { if (message.type() === 'error') errors.push(`${message.text()} (${message.location().url})`) })
  return errors
}
async function filterEntities(page: Page, query: string): Promise<void> {
  const toolbar = page.getByRole('form', { name: 'Entity search and filters', exact: true })
  await toolbar.getByRole('searchbox', { name: 'Search entities and relations', exact: true }).fill(query)
  await toolbar.getByRole('button', { name: 'Apply scope', exact: true }).click()
}

it('filters the graph and entity list from one stable searchable scope menu', async () => {
  const sc = await launchWebScaffold({ deepSeekMissingCredential: true, profile: { hmr: false, packages: [
    { dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true },
  ] } })
  try {
    const project = '跨区域设计项目与交付文档'
    await sc.ctx.workspaceRegistry.create(sc.workspaceCwd, project)
    await sc.ctx.settings.update('locale', { preference: 'zh' })
    const scope = { kind: 'project' as const, key: sc.workspaceCwd }
    const memory = sc.ctx.atlasMemory
    const departure = value(await memory.entity({ name: '发车点', aliases: [], type: 'concept', scope }))
    const itinerary = value(await memory.entity({ name: '出行规划', aliases: [], type: 'project', scope }))
    const station = value(await memory.entity({ name: '车站地图', aliases: [], type: 'resource', scope }))
    const times = value(await memory.entity({ name: '班次表', aliases: [], type: 'resource', scope }))
    const text = '出行规划同步维护发车点、车站地图和班次表。'
    const fact = value(await memory.create({ scope, kind: 'fact', title: '出行资料', text,
      source: { label: '出行说明', text }, candidate: false, entities: [departure.id, itinerary.id, station.id, times.id] }))
    for (const entity of [departure, station, times]) {
      value(await memory.relate({ from: itinerary.id, to: entity.id, label: '包含', memoryId: fact.id }))
    }
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })
      const errors = watchConsole(page)
      await page.goto(sc.authenticatedUrl)
      await page.getByRole('button', { name: '记忆库', exact: true }).click()
      await page.getByRole('button', { name: '实体图谱', exact: true }).click()
      const toolbar = page.getByRole('form', { name: '实体搜索与筛选' })
      const trigger = toolbar.getByRole('button', { name: /^适用范围 · / })
      const positions = () => toolbar.evaluate((bar) => {
        const bounds = bar.getBoundingClientRect()
        return [...bar.querySelectorAll('button, input')].filter(node => node.getClientRects().length > 0).map((node) => {
          const rect = node.getBoundingClientRect()
          return [rect.x - bounds.x, rect.y - bounds.y, rect.width, rect.height].map(Math.round)
        })
      })
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light', reducedMotion: 'reduce' })
        if (width === 390) await page.waitForFunction(() => {
          const sidebar = document.querySelector('[data-sidebar-drawer][data-sidebar-collapsed] > [inert]')
          return sidebar !== null && getComputedStyle(sidebar).visibility === 'hidden'
        })
        await page.getByText('尚无实体。', { exact: true }).waitFor()
        const initial = await positions()
        await trigger.click()
        await page.getByRole('menuitem', { name: '项目', exact: true }).click()
        await page.getByRole('searchbox', { name: '搜索项目名称或路径' }).press('Escape')
        expect(await trigger.evaluate(node => document.activeElement === node)).toBe(true)
        await trigger.click()
        await page.getByRole('heading', { name: '记忆库', exact: true }).click()
        expect(await page.getByRole('menu', { name: '适用范围' }).count()).toBe(0)
        await trigger.press('ArrowDown')
        await page.getByRole('menuitem', { name: '项目', exact: true }).press('ArrowRight')
        const search = page.getByRole('searchbox', { name: '搜索项目名称或路径' })
        await search.fill('找不到这个项目')
        await page.getByRole('status').filter({ hasText: '没有匹配项' }).waitFor()
        expect(await positions()).toEqual(initial)
        await search.fill('交付')
        const option = page.getByRole('menuitem', { name: new RegExp(project) })
        await option.waitFor()
        const popup = await page.getByRole('menu', { name: '项目', exact: true }).boundingBox()
        expect(popup!.x).toBeGreaterThanOrEqual(0)
        expect(popup!.x + popup!.width).toBeLessThanOrEqual(width)
        const evidence = process.env.ATLAS_MEMORY_UI_EVIDENCE
        if (evidence) await page.screenshot({ path: `${evidence}/graph-scope-${width}.png`, animations: 'disabled' })
        await search.press('ArrowDown')
        expect(await option.evaluate(node => node === document.activeElement)).toBe(true)
        await option.press('Enter')
        await page.getByText('4 个实体 · 3 条关系', { exact: true }).waitFor()
        expect(await trigger.innerText()).toBe(project)
        if (evidence) await page.screenshot({ path: `${evidence}/graph-scope-applied-${width}.png`, animations: 'disabled' })
        expect(await positions()).toEqual(initial)
        const advanced = toolbar.getByRole('button', { name: '筛选', exact: true })
        const timeTrigger = toolbar.getByRole('button', { name: '时间', exact: true })
        const canvas = page.locator('[data-entity-canvas]')
        const bounds = await canvas.boundingBox()
        expect(bounds).not.toBeNull()
        expect(await page.getByRole('switch', { name: '包含待确认候选' }).count()).toBe(0)
        await advanced.click()
        const filters = page.getByRole('dialog', { name: '筛选', exact: true })
        await filters.getByRole('switch', { name: '包含待确认候选' }).waitFor()
        expect(await filters.getByLabel('查看时点').count()).toBe(0)
        expect(await positions()).toEqual(initial)
        expect(await canvas.boundingBox()).toEqual(bounds)
        if (evidence) await page.screenshot({ path: `${evidence}/graph-filters-${width}.png`, animations: 'disabled' })
        await timeTrigger.click()
        const time = page.getByRole('dialog', { name: '时间选项', exact: true })
        await time.getByLabel('查看时点').waitFor()
        expect(await filters.count()).toBe(0)
        expect(await canvas.boundingBox()).toEqual(bounds)
        expect(await time.evaluate(panel => panel.scrollWidth <= panel.clientWidth)).toBe(true)
        if (evidence) await page.screenshot({ path: `${evidence}/graph-time-${width}.png`, animations: 'disabled' })
        await page.keyboard.press('Escape')
        expect(await timeTrigger.evaluate(node => node === document.activeElement)).toBe(true)
        await toolbar.getByRole('button', { name: '实体列表', exact: true }).click()
        await page.getByRole('list', { name: '实体列表' }).getByRole('button', { name: /发车点/ }).waitFor()
        await trigger.click()
        await page.getByRole('menuitem', { name: '会话', exact: true }).click()
        await page.getByRole('button', { name: '返回', exact: true }).click()
        await page.getByRole('menuitem', { name: '个人', exact: true }).click()
        await page.getByText('没有符合当前筛选的实体', { exact: true }).waitFor()
        await toolbar.getByRole('button', { name: '实体图', exact: true }).click()
      }
      expect(errors.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await sc.close() }
})

it('reviews a dated standard replacement and reads earlier graph evidence by date', async () => {
  const sc = await launchWebScaffold({ deepSeekMissingCredential: true, profile: { hmr: false, packages: [
    { dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true },
  ] } })
  try {
    const memory = sc.ctx.atlasMemory
    const item = value(await memory.entity({ name: 'Atlas standard', aliases: [], scope: personal }))
    const retired = value(await memory.entity({ name: 'Edition A', aliases: [], scope: personal }))
    const active = value(await memory.entity({ name: 'Edition B', aliases: [], scope: personal }))
    const priorText = 'Atlas standard uses Edition A for reviews.'
    const statement = 'Atlas standard uses Edition B for reviews starting 2025-06-01.'
    const prior = value(await memory.create({ scope: personal, kind: 'fact', title: 'Atlas standard edition', text: priorText,
      source: { label: 'Earlier published standard', text: priorText }, candidate: false, entities: [item.id, retired.id] }))
    value(await memory.relate({ from: item.id, to: retired.id, label: 'Uses edition', memoryId: prior.id }))
    const initial = memory.catalog().governance
    const policy = value(await memory.learningSettings({ ifPolicyRevision: initial.policyRevision, value: {
      ...initial.learning, mode: 'review', materials: true, paused: false,
    } }))
    await expect.poll(() => Date.now()).toBeGreaterThan(policy.materialsSince!)
    const material = await sc.ctx.atlasWorkbench.saveNote({ ifVersion: null, title: 'Published standard update',
      text: statement, color: 'neutral', pinned: false, assets: [] })
    await sc.ctx.atlasLearning.cancel()
    const batch = value(await memory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: policy.policyRevision,
      materials: [{ id: String(material.id) as AtlasMemoryMaterialId, ifVersion: String(material.version) }] }))
    const sourceId = batch.sources[0]!.ref.id
    const id = randomUUID() as AtlasMemoryProposalId
    value(await memory.submitProposals({ batchId: batch.batch.id, proposals: [{ id, change: 'create', kind: 'fact',
      title: 'Atlas standard edition', text: 'Atlas standard uses Edition B for reviews.',
      claim: { subject: 'Atlas standard', property: 'Uses edition', value: 'Edition B', multiple: false },
      scope: personal, effectiveDate: '2025-06-01', citations: [{ sourceId, quote: statement }], reason: 'Published replacement',
      entitySuggestions: [item, active].map(entity => ({ key: entity.id, name: entity.name, type: 'unclassified', aliases: [],
        description: '', sourceId, quote: statement })) }] }))
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      await page.goto(sc.authenticatedUrl)
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('button', { name: /^Pending review/ }).click()
      await page.getByRole('button', { name: /Atlas standard edition/ }).click()
      expect(await page.getByLabel('New fact takes effect at').inputValue()).toBe('2025-06-01T00:00')
      expect(await page.getByRole('button', { name: 'Accept', exact: true }).isDisabled()).toBe(true)
      const conflicts = page.getByRole('region', { name: 'Fact and scope', exact: true })
      await conflicts.getByRole('heading', { name: 'Conflicting facts' }).waitFor()
      await conflicts.getByRole('button', { name: 'Replace from the chosen date' }).click()
      await page.getByRole('button', { name: 'Accept', exact: true }).click()
      await expect.poll(() => memory.catalog().governance.proposals.find(proposal => proposal.id === id)?.status).toBe('accepted')
      const successor = memory.catalog().entries.find(entry => entry.id !== prior.id && entry.seriesId === prior.id)!
      expect(successor.entities).toEqual(expect.arrayContaining([item.id, active.id]))
      value(await memory.relate({ from: item.id, to: active.id, label: 'Uses edition', memoryId: successor.id }))
      await page.getByRole('button', { name: 'Entity graph', exact: true }).click()
      const timeTrigger = page.getByRole('button', { name: 'Time', exact: true })
      const time = page.getByRole('dialog', { name: 'Time options', exact: true })
      const applyTime = time.getByRole('button', { name: 'Apply', exact: true })
      await timeTrigger.click()
      await time.getByLabel('View as of').fill('2025-05-31T23:59')
      await applyTime.click()
      await page.getByRole('button', { name: 'Entity list', exact: true }).click()
      const list = page.getByRole('list', { name: 'Entity list', exact: true })
      await list.getByRole('button', { name: /Edition A/ }).waitFor()
      expect(await list.getByRole('button', { name: /Edition B/ }).count()).toBe(0)
      await list.getByRole('button', { name: /Atlas standard/ }).click()
      const detail = page.getByRole('complementary', { name: 'Entity details' })
      await detail.getByText(priorText, { exact: true }).first().waitFor()
      await detail.getByText('Fact timeline (2)', { exact: true }).click()
      await detail.getByText('Atlas standard uses Edition B for reviews.', { exact: true }).waitFor()
      await timeTrigger.click()
      await time.getByLabel('View as of').fill('2025-06-01T00:00')
      await applyTime.click()
      await list.getByRole('button', { name: /Edition B/ }).waitFor()
      expect(await list.getByRole('button', { name: /Edition A/ }).count()).toBe(0)
      await timeTrigger.click()
      await time.getByLabel('Compare with', { exact: true }).fill('2025-05-31T23:59')
      await applyTime.click()
      const comparison = page.getByRole('region', { name: 'Differences between times' })
      await comparison.locator('summary').filter({ hasText: priorText }).waitFor()
      await comparison.locator('summary').filter({ hasText: 'Atlas standard uses Edition B for reviews.' }).waitFor()
      await timeTrigger.click()
      await time.getByLabel('Known by', { exact: true }).fill('2025-01-01T00:00')
      await applyTime.click()
      await comparison.getByText('At least one time has insufficient recorded evidence.').waitFor()
    } finally { await browser.close() }
  } finally { await sc.close() }
})

it('manages same-name identities, full-catalog paging, explicit references, merge undo and complete forgetting', async () => {
  const scaffold = await launchWebScaffold({ extraOverlayPath: overlay, extraInstallAnchors: anchors })
  try {
    const canonical = value(await scaffold.ctx.atlasMemory.entity({ name: 'Atlas', aliases: ['Canonical'], scope: personal, type: 'project', description: 'Primary project' }))
    const imported = value(await scaffold.ctx.atlasMemory.entity({ name: 'Atlas', aliases: ['Imported'], scope: personal, type: 'project', description: 'Imported duplicate' }))
    const product = value(await scaffold.ctx.atlasMemory.entity({ name: 'Atlas', aliases: ['Service'], scope: personal, type: 'product', description: 'Independent product' }))
    for (let index = 0; index < 91; index++) value(await scaffold.ctx.atlasMemory.entity({ name: `Catalog entity ${String(index).padStart(2, '0')}`,
      aliases: index === 90 ? ['Last catalog match'] : [], scope: personal, type: index === 90 ? 'tool' : 'concept' }))
    const fact = value(await scaffold.ctx.atlasMemory.create({ kind: 'fact', scope: personal, title: 'Entity reference fact', text: 'Use the primary Atlas project.',
      source: { label: 'User', text: 'This knowledge refers to the project, independently of the similarly named product.' }, candidate: false, entities: [imported.id] }))
    const productFact = value(await scaffold.ctx.atlasMemory.create({ kind: 'fact', scope: personal, title: 'Independent product fact', text: 'The product has independent knowledge.',
      source: { label: 'User', text: 'A separate product uses the same name.' }, candidate: false, entities: [product.id] }))
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      const console = watchConsole(page)
      const consoleErrors = collectConsoleErrors(page)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('button', { name: 'Entity graph', exact: true }).click()
      await page.getByText('This view reached its size limit. Narrow the scope to explore more.', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Entity list', exact: true }).click()
      const list = page.getByRole('list', { name: 'Entity list', exact: true })
      await expect.poll(() => list.getByRole('listitem').count()).toBe(20)
      await page.getByRole('button', { name: 'Next page', exact: true }).click()
      await page.getByText('21–40 of 94', { exact: true }).waitFor()
      await filterEntities(page, 'Last catalog match')
      await expect.poll(() => list.getByRole('listitem').count()).toBe(1)
      await list.getByRole('button', { name: /Catalog entity 90/ }).click()
      let detail = page.getByRole('complementary', { name: 'Entity details', exact: true })
      await detail.getByRole('button', { name: 'Edit entity', exact: true }).click()
      const editor = page.getByRole('dialog', { name: 'Edit entity', exact: true })
      await editor.getByRole('textbox', { name: 'Distinguishing description', exact: true }).fill('Search reaches beyond the graph limit')
      await editor.getByRole('button', { name: 'Save revision', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entities.find(entity => entity.name === 'Catalog entity 90')?.description).toBe('Search reaches beyond the graph limit')
      await detail.getByRole('button', { name: 'Close details', exact: true }).click()
      await filterEntities(page, 'Atlas')
      await expect.poll(() => list.getByRole('listitem').count()).toBe(3)
      expect(await list.getByRole('button', { name: /Independent product/ }).count()).toBe(1)
      await list.getByRole('button', { name: /Imported duplicate/ }).click()
      await detail.getByRole('button', { name: 'Edit entity', exact: true }).click()
      await editor.getByRole('textbox', { name: 'Distinguishing description', exact: true }).fill('Imported duplicate checked')
      await editor.getByRole('button', { name: 'Save revision', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entities.find(entity => entity.id === imported.id)?.description)
        .toBe('Imported duplicate checked')
      await detail.getByRole('button', { name: 'Merge entities', exact: true }).click()
      const merge = page.getByRole('dialog', { name: 'Merge entities', exact: true })
      await merge.getByRole('combobox', { name: 'Keep this entity', exact: true }).click()
      await page.getByRole('option', { name: 'Atlas · Project · Primary project', exact: true }).click()
      await merge.getByRole('button', { name: 'Merge entities', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entities.find(entity => entity.id === imported.id)?.mergedInto)
        .toBe(canonical.id)
      await filterEntities(page, 'Atlas')
      await list.getByRole('button', { name: /Primary project/ }).click()
      await detail.getByText('Use the primary Atlas project.', { exact: true }).waitFor()
      await detail.getByRole('button', { name: 'Undo merge', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entities.find(entity => entity.id === imported.id)?.mergedInto)
        .toBeUndefined()
      const mergeUndone = scaffold.ctx.atlasMemory.catalog().entities.find(entity => entity.id === imported.id)?.mergedInto === undefined
      await detail.getByRole('button', { name: 'Close details', exact: true }).click()
      await page.getByRole('button', { name: 'Content', exact: true }).click()
      await page.getByRole('list', { name: 'Memory and materials', exact: true }).getByRole('button', { name: /Entity reference fact/ }).click()
      const memory = page.getByRole('complementary', { name: 'Memory details', exact: true })
      await memory.getByRole('button', { name: 'More actions', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Edit entity references', exact: true }).click()
      await memory.getByRole('button', { name: 'Remove reference to Atlas · Project · Imported duplicate checked', exact: true }).click()
      await memory.getByRole('button', { name: 'Atlas · Project · Primary project', exact: true }).click()
      await memory.getByRole('button', { name: 'Save revision', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entries.find(entry => entry.id === fact.id)?.entities)
        .toEqual([canonical.id])
      const referencesChanged = scaffold.ctx.atlasMemory.catalog().entries.find(entry => entry.id === fact.id)
        ?.entities.includes(canonical.id)
      await memory.getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: 'Entity graph', exact: true }).click()
      await page.getByRole('button', { name: 'Entity list', exact: true }).click()
      await filterEntities(page, 'Atlas')
      await list.getByRole('button', { name: /Independent product/ }).click()
      detail = page.getByRole('complementary', { name: 'Entity details', exact: true })
      await detail.getByRole('button', { name: 'Remove entity', exact: true }).click()
      const remove = page.getByRole('dialog', { name: 'Remove this entity?', exact: true })
      await remove.getByText('The product has independent knowledge.', { exact: true }).waitFor()
      await remove.getByRole('button', { name: 'Remove entity', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entries.find(entry => entry.id === productFact.id)?.text).toBe('The product has independent knowledge.')
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entities.some(entity => entity.id === product.id && !entity.removed))
        .toBe(false)
      await list.getByRole('button', { name: /Primary project/ }).click()
      await detail.getByRole('button', { name: 'Forget related knowledge', exact: true }).click()
      const forget = page.getByRole('dialog', { name: 'Forget this entity and related knowledge?', exact: true })
      await forget.getByText('Use the primary Atlas project.', { exact: true }).waitFor()
      await forget.getByRole('button', { name: 'Forget', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entries.find(entry => entry.id === fact.id)?.status).toBe('forgotten')
      await page.reload()
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      const content = page.getByRole('list', { name: 'Memory and materials', exact: true })
      expect(await content.getByRole('button', { name: /Entity reference fact/ }).count()).toBe(0)
      await content.getByRole('button', { name: /Independent product fact/ }).waitFor()
      await page.getByRole('button', { name: 'Entity graph', exact: true }).click()
      await page.getByRole('button', { name: 'Entity list', exact: true }).click()
      await filterEntities(page, 'Last catalog match')
      await mkdir(fileURLToPath(new URL('../../../.artifacts/', import.meta.url)), { recursive: true })
      for (const preference of ['light', 'dark'] as const) {
        await openSettings(page, 'en')
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        await settings.getByRole('button', { name: preference === 'dark' ? 'Dark' : 'Light', exact: true }).click()
        await settings.getByRole('button', { name: 'Close', exact: true }).click()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForFunction(() => {
          const sidebar = document.querySelector('[data-sidebar-drawer][data-sidebar-collapsed] > [inert]')
          return sidebar !== null && getComputedStyle(sidebar).visibility === 'hidden'
        })
        await list.getByRole('button', { name: /Catalog entity 90/ }).click()
        const bounds = await detail.boundingBox()
        expect(bounds!.x).toBeGreaterThanOrEqual(12)
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(378)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
        await page.screenshot({ path: fileURLToPath(new URL(`../../../.artifacts/atlas-memory-entities-${preference}-390.png`, import.meta.url)) })
        await detail.getByRole('button', { name: 'Close details', exact: true }).click()
        await page.setViewportSize({ width: 1680, height: 1000 })
      }
      const catalog = scaffold.ctx.atlasMemory.catalog()
      const actual = JSON.stringify({ tailSearch: catalog.entities.find(entity => entity.name === 'Catalog entity 90')?.name,
        sameNameTypes: [...new Set([canonical.type, product.type])], mergeUndone, referencesChanged,
        removedEntityPreservesKnowledge: catalog.entries.find(entry => entry.id === productFact.id)?.text === productFact.text,
        forgottenKnowledgeAbsentAfterReload: catalog.entries.find(entry => entry.id === fact.id)?.status === 'forgotten' }, null, 2)
      await compareOrRefreshGolden(fileURLToPath(new URL('./expected/atlas-memory-entities/management.expected.json', import.meta.url)), actual, scaffold.mode)
      await scaffold.ctx.settings.update('locale', { preference: 'zh' })
      await page.getByRole('region', { name: '记忆库', exact: true }).waitFor()
      for (const preference of ['dark', 'light'] as const) {
        await openSettings(page, 'zh')
        const settings = page.getByRole('dialog', { name: '设置', exact: true })
        await settings.getByRole('button', { name: preference === 'dark' ? '深色' : '浅色', exact: true }).click()
        await settings.getByRole('button', { name: '关闭', exact: true }).click()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForFunction(() => {
          const sidebar = document.querySelector('[data-sidebar-drawer][data-sidebar-collapsed] > [inert]')
          return sidebar !== null && getComputedStyle(sidebar).visibility === 'hidden'
        })
        await page.getByRole('list', { name: '实体列表', exact: true }).getByRole('button', { name: /Catalog entity 90/ }).click()
        const chinese = page.getByRole('complementary', { name: '实体详情', exact: true })
        await chinese.getByText('工具／技术', { exact: true }).waitFor()
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
        await page.screenshot({ path: fileURLToPath(new URL(`../../../.artifacts/atlas-memory-entities-zh-${preference}-390.png`, import.meta.url)) })
        if (preference === 'light') {
          await chinese.getByRole('button', { name: '编辑实体', exact: true }).click()
          const classify = page.getByRole('dialog', { name: '编辑实体', exact: true })
          await classify.getByRole('combobox', { name: '实体类型', exact: true }).click()
          await page.getByRole('option', { name: '工具／技术', exact: true }).waitFor()
          expect(await page.getByRole('option').count()).toBe(8)
          await expect.poll(() => classify.evaluate(element => getComputedStyle(element).opacity)).toBe('1')
          await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/atlas-memory-entities-zh-classify-390.png', import.meta.url)) })
          await page.keyboard.press('Escape')
          await classify.getByRole('button', { name: '取消', exact: true }).click()
        }
        await chinese.getByRole('button', { name: '关闭详情', exact: true }).click()
        await page.setViewportSize({ width: 1680, height: 1000 })
      }
      expect(console.pageErrors).toEqual([])
      expect(consoleErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})

it('reviews knowledge and entity suggestions together while preserving fact-only acceptance', async () => {
  const scaffold = await launchWebScaffold({ extraOverlayPath: overlay, extraInstallAnchors: anchors })
  try {
    const current = scaffold.ctx.atlasMemory.catalog().governance
    const policy = value(await scaffold.ctx.atlasMemory.learningSettings({ ifPolicyRevision: current.policyRevision,
      value: { mode: 'review', paused: false, conversations: false, materials: true, model: { kind: 'current' } } }))
    const existing = value(await scaffold.ctx.atlasMemory.entity({ name: 'Atlas', aliases: [], type: 'project', description: 'Selected existing project', scope: personal }))
    await expect.poll(() => Date.now()).toBeGreaterThan(policy.materialsSince!)
    const material = await scaffold.ctx.atlasWorkbench.saveNote({ ifVersion: null, title: 'Controlled review material',
      text: 'Atlas is maintained by Chen. Chen leads the project.', color: 'neutral', pinned: false, assets: [] })
    await scaffold.ctx.atlasLearning.cancel()
    try {
      const frozen = value(await scaffold.ctx.atlasMemory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId,
        ifPolicyRevision: policy.policyRevision,
        materials: [{ id: String(material.id) as AtlasMemoryMaterialId, ifVersion: String(material.version) }] }))
      const source = frozen.sources[0]!.ref.id
      const suggestions = [{ key: 'project', name: 'Atlas', type: 'project' as const, description: 'Project mentioned in the material',
        aliases: [], sourceId: source, quote: 'Atlas is maintained by Chen.' },
      { key: 'person', name: 'Chen', type: 'person' as const, description: 'Project maintainer', aliases: [], sourceId: source, quote: 'Chen leads the project.' }]
      value(await scaffold.ctx.atlasMemory.submitProposals({ batchId: frozen.batch.id, proposals: ['Fact only', 'Fact and entities'].map(title => ({
        id: randomUUID() as AtlasMemoryProposalId, change: 'create' as const, kind: 'fact' as const, title, text: `${title}: Chen maintains Atlas.`,
        scope: personal, citations: [{ sourceId: source, quote: material.text }], reason: 'Explicitly supplied material', entitySuggestions: suggestions,
      })) }))
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        const console = watchConsole(page)
        const consoleErrors = collectConsoleErrors(page)
        await page.goto(scaffold.authenticatedUrl)
        await page.getByRole('button', { name: 'Memory library', exact: true }).click()
        await page.getByRole('button', { name: /^Pending review/ }).click()
        await page.getByRole('button', { name: /^Fact only/ }).click()
        const review = page.getByRole('region', { name: 'Review memory change', exact: true })
        const proposed = review.getByRole('region', { name: 'Proposed knowledge', exact: true })
        const sourceEvidence = review.getByRole('region', { name: 'Source evidence', exact: true })
        await sourceEvidence.waitFor()
        expect((await proposed.boundingBox())!.x).toBeLessThan((await sourceEvidence.boundingBox())!.x)
        await page.setViewportSize({ width: 390, height: 844 })
        await page.emulateMedia({ colorScheme: 'dark' })
        expect((await proposed.boundingBox())!.y).toBeLessThan((await sourceEvidence.boundingBox())!.y)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
        if (process.env.ATLAS_MEMORY_UI_EVIDENCE) {
          await page.screenshot({ path: `${process.env.ATLAS_MEMORY_UI_EVIDENCE}/proposal-review-390.png`, animations: 'disabled' })
        }
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.emulateMedia({ colorScheme: 'light' })
        for (const name of ['Atlas', 'Chen']) {
          await review.getByRole('combobox', { name: `Entities mentioned · ${name}`, exact: true }).click()
          await page.getByRole('option', { name: 'Do not link', exact: true }).click()
        }
        await review.getByRole('button', { name: 'Accept', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entries.find(entry => entry.title === 'Fact only')?.entities).toEqual([])
        await page.getByRole('button', { name: /^Fact and entities/ }).click()
        await review.getByRole('combobox', { name: 'Entities mentioned · Atlas', exact: true }).click()
        await page.getByRole('option', { name: 'Atlas · Project · Selected existing project', exact: true }).click()
        await review.getByRole('combobox', { name: 'Entities mentioned · Chen', exact: true }).click()
        await page.getByRole('option', { name: 'Create a new entity', exact: true }).click()
        if (process.env.ATLAS_MEMORY_UI_EVIDENCE) {
          await review.screenshot({ path: `${process.env.ATLAS_MEMORY_UI_EVIDENCE}/proposal-review-1280.png`, animations: 'disabled' })
        }
        await mkdir(fileURLToPath(new URL('../../../.artifacts/', import.meta.url)), { recursive: true })
        await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/atlas-memory-entities-review-1680.png', import.meta.url)) })
        await review.getByRole('button', { name: 'Accept', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entries.find(entry => entry.title === 'Fact and entities')?.entities.length).toBe(2)
        const catalog = scaffold.ctx.atlasMemory.catalog()
        const accepted = catalog.entries.find(entry => entry.title === 'Fact and entities')!
        expect(accepted.entities).toContain(existing.id)
        expect(catalog.entities.filter(entity => entity.name === 'Atlas')).toHaveLength(1)
        expect(catalog.entities.find(entity => entity.name === 'Chen')?.type).toBe('person')
        await page.reload()
        await page.getByRole('button', { name: 'Memory library', exact: true }).click()
        await page.getByRole('list', { name: 'Memory and materials', exact: true }).getByRole('button', { name: /Fact and entities/ }).click()
        const details = page.getByRole('complementary', { name: 'Memory details', exact: true })
        await details.getByRole('button', { name: 'More actions', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Technical details', exact: true }).click()
        await details.getByText(/Chen · Person · Project maintainer/).waitFor()
        await openSettings(page, 'en')
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        await settings.getByRole('button', { name: 'Memory preferences', exact: true }).click()
        const preferences = settings.getByRole('region', { name: 'Memory preferences', exact: true })
        await preferences.locator('summary').filter({ hasText: 'Search maintenance and semantic preparation' }).click()
        await preferences.getByText('Local search index ready', { exact: true }).waitFor()
        await preferences.getByRole('button', { name: 'Rebuild local index', exact: true }).click()
        await expect.poll(() => scaffold.ctx.atlasMemory.retrievalStatus().indexedEntries).toBe(2)
        await preferences.getByText('2 indexed memories', { exact: false }).waitFor()
        await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/atlas-memory-entities-index-1680.png', import.meta.url)) })
        expect(console.pageErrors).toEqual([])
        expect(consoleErrors).toEqual([])
      } finally { await browser.close() }
    } finally { await scaffold.ctx.atlasLearning.cancel() }
  } finally { await scaffold.close() }
})

it('runs one controllable classification task, applies evidence-backed types and colors the graph by type', async () => {
  const scaffold = await launchWebScaffold({ deepSeekMissingCredential: true, profile: { hmr: false, packages: [
    { dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true },
  ] } })
  const samples = [
    ['Amber Run', 'tool', 'Amber Run is a command line utility for exchanging files.'],
    ['Cedar Lane', 'resource', 'Cedar Lane is a reference handbook for archive maintainers.'],
    ['Lena Vale', 'person', 'Lena Vale is the human editor of the archive.'],
    ['Willow Team', 'organization', 'Willow Team is an organizational team responsible for archive maintenance.'],
    ['Blue Harbor', 'project', 'Blue Harbor is a six-week project to update the archive.'],
    ['Copper Desk', 'product', 'Copper Desk is a commercial desktop product for maintaining archives.'],
    ['Atomicity', 'concept', 'Atomicity is the abstract principle that a transaction succeeds or fails as a whole.'],
    ['Pale Vale', 'abstain', 'The index mentions Pale Vale.'],
  ] as const
  const requests: { name: string; gate: ReturnType<typeof Promise.withResolvers<undefined>> }[] = []
  let held = true, failCedar = true
  class Flash extends LlmAdapter {
    override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
      return Promise.resolve([{ provider, id: 'deepseek-flash', name: 'DeepSeek-Flash' }])
    }
    override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
      const message = request.messages.findLast(item => item.source?.kind === 'atlas-memory-task')
      const text = message?.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('') ?? ''
      const sample = samples.find(item => text.includes('"name":"' + item[0] + '"'))
      if (!text.startsWith('ATLAS_ENTITY_CLASSIFICATION\n') || !sample) throw Error('缺少分类实体与固定双问题')
      const gate = Promise.withResolvers<undefined>()
      requests.push({ name: sample[0], gate })
      const cancel = () => { gate.resolve(undefined) }
      request.signal?.addEventListener('abort', cancel, { once: true })
      try { if (held && !request.signal?.aborted) await gate.promise; request.signal?.throwIfAborted() }
      finally { request.signal?.removeEventListener('abort', cancel) }
      const failed = failCedar && sample[0] === 'Cedar Lane'
      if (failed) failCedar = false
      const output = JSON.stringify(failed ? {} : sample[1] === 'abstain' ?
        { entity_type: 'abstain', support: 'abstain', evidence: null } :
        { entity_type: sample[1], support: 'supported', evidence: 1 })
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: output }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: output } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  const release = scaffold.ctx.llm.registerAdapter(['backfill-fixture'], new Flash())
  try {
    const memory = scaffold.ctx.atlasMemory
    for (const [name, , quote] of samples) {
      const entity = value(await memory.entity({ name, scope: personal, aliases: [] }))
      value(await memory.create({ title: name, kind: 'fact', scope: personal, candidate: false,
        text: quote, source: { text: quote, label: 'Workshop notes' }, entities: [entity.id] }))
    }
    value(await memory.entity({ name: 'Unlinked', scope: personal, aliases: [] }))
    value(await memory.entity({ name: 'Keep manual type', scope: personal, aliases: [], type: 'organization' }))
    const governance = memory.catalog().governance
    value(await memory.learningSettings({ ifPolicyRevision: governance.policyRevision, value: { ...governance.learning,
      model: { kind: 'specific', provider: 'backfill-fixture', model: 'deepseek-flash' } } }))
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      const errors = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('button', { name: 'Entity graph', exact: true }).click()
      const panel = page.getByRole('region', { name: 'Classify unclassified entities', exact: true })
      await panel.getByRole('button', { name: /9 unclassified/ }).click()
      await panel.getByRole('button', { name: 'Start classification', exact: true }).click()
      await expect.poll(() => requests.length, { timeout: 10000 }).toBe(3)
      const firstId = memory.entityClassificationStatus()!.id
      const jobs = page.locator('[data-atlas-dashboard] [data-feature="jobs"]')
      await expect.poll(() => jobs.innerText(), { timeout: 10000 }).toBe('0/9')
      await jobs.click()
      const activity = page.getByRole('dialog', { name: 'Background activity', exact: true })
      expect(await activity.locator('strong').innerText()).toBe('1')
      await activity.getByRole('button', { name: 'Close', exact: true }).click()
      const firstSuccess = requests.find(request => request.name !== 'Cedar Lane' && request.name !== 'Pale Vale')
      if (!firstSuccess) throw new Error('未找到可确认的受控分类请求')
      firstSuccess.gate.resolve(undefined)
      await expect.poll(() => memory.entityClassificationStatus()?.applied, { timeout: 10000 }).toBe(1)
      await expect.poll(() => requests.length, { timeout: 10000 }).toBe(4)
      await panel.getByRole('button', { name: 'Pause', exact: true }).click()
      await expect.poll(() => memory.entityClassificationStatus()?.state, { timeout: 10000 }).toBe('paused')
      const pausedRequests = requests.length
      expect(memory.entityClassificationStatus()).toMatchObject({ id: firstId, applied: 1, done: 1, inFlight: 0 })
      await page.getByRole('button', { name: 'Content', exact: true }).click()
      await jobs.click()
      await activity.getByRole('button', { name: 'View classification task', exact: true }).click()
      await expect.poll(() => panel.getByRole('status').innerText(), { timeout: 10000 }).toContain('Applied 1')
      expect(requests.length).toBe(pausedRequests)
      await page.reload()
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('button', { name: 'Entity graph', exact: true }).click()
      await panel.getByRole('button', { name: /8 unclassified/ }).click()
      await panel.getByRole('button', { name: 'Resume', exact: true }).click()
      await expect.poll(() => requests.length, { timeout: 10000 }).toBeGreaterThan(pausedRequests)
      expect(memory.entityClassificationStatus()?.id).toBe(firstId)
      held = false
      for (const request of requests) request.gate.resolve(undefined)
      await expect.poll(() => memory.entityClassificationStatus()?.state, { timeout: 10000 }).toBe('failed')
      expect(memory.entityClassificationStatus()).toMatchObject({ total: 9, done: 9, applied: 6, skipped: 2, failed: 1 })
      const beforeRetry = requests.length
      await panel.getByRole('button', { name: 'Retry remaining', exact: true }).click()
      await expect.poll(() => memory.entityClassificationStatus()?.state, { timeout: 10000 }).toBe('completed')
      expect(requests.length).toBe(beforeRetry + 1)
      expect(memory.entityClassificationStatus()).toMatchObject({ id: firstId, done: 9, applied: 7, skipped: 2, failed: 0 })
      for (const [name, type] of samples) expect(memory.catalog().entities.find(entity => entity.name === name)?.type)
        .toBe(type === 'abstain' ? 'unclassified' : type)
      expect(memory.catalog().entities.find(entity => entity.name === 'Keep manual type')?.type).toBe('organization')
      await page.getByRole('group', { name: 'Entity types', exact: true }).getByText('Concept 1', { exact: true }).waitFor()
      const swatches = page.locator('[data-canvas-tone="person"], [data-canvas-tone="organization"], [data-canvas-tone="project"], [data-canvas-tone="product"], [data-canvas-tone="tool"], [data-canvas-tone="resource"], [data-canvas-tone="concept"], [data-canvas-tone="unclassified"]')
      await expect.poll(() => swatches.count(), { timeout: 10000 }).toBe(8)
      expect(new Set(await swatches.evaluateAll(elements => elements.map(element => getComputedStyle(element).color))).size).toBe(8)
      const shots = process.env.ATLAS_ENTITY_CLASSIFICATION_EVIDENCE
      if (shots) {
        await mkdir(shots, { recursive: true })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.locator('[data-entity-canvas]').press('Home')
        await page.screenshot({ path: shots + '/classification-en-desktop.png' })
        const zh = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } })
        await zh.goto(scaffold.authenticatedUrl)
        await zh.getByRole('button', { name: '记忆库', exact: true }).click()
        await zh.getByRole('button', { name: '实体图谱', exact: true }).click()
        await zh.getByRole('button', { name: /2 个未分类/ }).waitFor()
        await zh.emulateMedia({ reducedMotion: 'reduce' })
        await zh.locator('[data-entity-canvas]').press('Home')
        await zh.screenshot({ path: shots + '/classification-zh-1280.png' })
        await zh.emulateMedia({ colorScheme: 'dark' })
        await zh.setViewportSize({ width: 390, height: 844 })
        await zh.waitForFunction(() => {
          const drawer = document.querySelector('[data-sidebar-drawer][data-sidebar-collapsed] > [inert]')
          return drawer !== null && getComputedStyle(drawer).visibility === 'hidden'
        })
        await zh.locator('[data-entity-canvas]').press('Home')
        await expect.poll(() => zh.evaluate(() => document.documentElement.scrollWidth), { timeout: 10000 }).toBe(390)
        await zh.screenshot({ path: shots + '/classification-zh-dark-390.png' })
        await zh.close()
      }
      held = true
      await panel.getByRole('button', { name: 'Start classification', exact: true }).click()
      await expect.poll(() => requests.length, { timeout: 10000 }).toBeGreaterThan(beforeRetry + 1)
      const stopId = memory.entityClassificationStatus()!.id
      await panel.getByRole('button', { name: 'Stop', exact: true }).click()
      await expect.poll(() => memory.entityClassificationStatus()?.state, { timeout: 10000 }).toBe('stopped')
      expect(memory.entityClassificationStatus()).toMatchObject({ id: stopId, applied: 0, inFlight: 0 })
      for (const request of requests) request.gate.resolve(undefined)
      expect(memory.catalog().entities.filter(entity => entity.type === 'unclassified')).toHaveLength(2)
      expect(errors.pageErrors).toEqual([])
    } finally { for (const request of requests) request.gate.resolve(undefined); await browser.close() }
  } finally { release(); await scaffold.close() }
})
