/** 通过真实服务和客户端组合验证统一内容列表及持久编辑。 */
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-atlas-memory'
import type {} from '@deepseek-ai/dsh-atlas-workbench'
import { compareOrRefreshGolden, launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage, openSettings } from './support.ts'

async function collectionAction(page: Page, name: string): Promise<void> {
  await page.getByRole('region', { name: 'Memory and materials', exact: true }).getByRole('button', { name, exact: true }).click()
}

it('browses memory and materials together and saves both through their versioned services', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: fileURLToPath(new URL('./atlas-memory-collection.overlay.yml', import.meta.url)),
    extraInstallAnchors: ['ui-atlas-remotes', 'ui-atlas-memory', 'ui-atlas-workbench'].map(name =>
      fileURLToPath(new URL(`../../../packages/client/${name}/package.json`, import.meta.url))),
  })
  try {
    for (let index = 0; index < 13; index++) {
      const result = await scaffold.ctx.atlasMemory.create({ kind: 'fact', scope: { kind: 'personal' },
        title: index === 0 ? 'Shared memory' : `Memory ${index}`, text: 'Saved fact',
        source: { text: 'Explicit source evidence', label: 'User' }, candidate: false })
      expect(result.ok).toBe(true)
    }
    await scaffold.ctx.atlasWorkbench.saveNote({ ifVersion: null, title: 'Shared material', text: 'Saved material',
      color: 'blue', pinned: true, assets: [] })
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      const console = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await collectionAction(page, 'All')
      const list = page.getByRole('list', { name: 'Memory and materials' })
      await expect.poll(() => list.getByRole('listitem').count()).toBe(12)
      await page.getByRole('button', { name: 'Next', exact: true }).click()
      expect(await list.getByRole('listitem').count()).toBe(2)
      await collectionAction(page, 'Cards')
      await collectionAction(page, 'List')
      expect(await list.getAttribute('data-layout')).toBe('list')
      await page.getByRole('searchbox', { name: 'Search memory and materials' }).fill('Shared')
      await collectionAction(page, 'Cards')
      const icons = await list.locator('svg[data-icon]').evaluateAll(elements => elements.map((element) => {
        const box = (element.querySelector('use') as SVGUseElement).getBBox()
        return { icon: element.getAttribute('data-icon'), drawn: box.width > 0 && box.height > 0 }
      }))
      expect(icons.every(icon => icon.drawn)).toBe(true)
      expect(new Set(icons.map(icon => icon.icon)).size).toBe(3)
      const items = { layout: await list.getAttribute('data-layout'), icons: icons.map(icon => icon.icon),
        items: await list.getByRole('listitem').allTextContents() }
      await list.getByRole('button', { name: /Shared material/ }).click()
      const materialDetail = page.getByRole('complementary', { name: 'Material details' })
      expect(await materialDetail.getByRole('textbox').count()).toBe(0)
      const preview = { title: await materialDetail.getByRole('heading').textContent(),
        actions: await materialDetail.getByRole('button', { name: /^(?:Edit|Remember an excerpt)$/ }).allTextContents(),
        disclosures: await materialDetail.locator('summary').allTextContents() }
      const snapshot = JSON.stringify({ ...items, preview }, null, 2)
      await compareOrRefreshGolden(fileURLToPath(new URL('../../../packages/client/ui-atlas-workbench/tests/expected/collection.expected.json', import.meta.url)), snapshot, scaffold.mode)
      await materialDetail.getByRole('button', { name: 'Edit', exact: true }).click()
      const material = page.getByRole('region', { name: 'Edit material', exact: true })
      await material.getByRole('textbox', { name: 'Content', exact: true }).fill('The studio opens at nine. This draft is not a memory.')
      await material.getByRole('button', { name: 'Save', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasWorkbench.catalog().notes[0]?.text).toBe('The studio opens at nine. This draft is not a memory.')
      expect(scaffold.ctx.atlasMemory.catalog().entries).toHaveLength(13)
      await materialDetail.getByRole('button', { name: 'Remember an excerpt', exact: true }).click()
      const excerpt = page.getByRole('form', { name: 'Remember an excerpt' })
      const saveExcerpt = excerpt.getByRole('button', { name: /^Remember an excerpt/ })
      expect(await saveExcerpt.isDisabled()).toBe(true)
      await excerpt.getByRole('radio', { name: 'The studio opens at nine.' }).check()
      await excerpt.getByRole('combobox', { name: 'Scope', exact: true }).click()
      await page.getByRole('option', { name: 'Personal', exact: true }).click()
      await saveExcerpt.click()
      await excerpt.getByRole('status').filter({ hasText: 'Saved · Across my chats' }).waitFor()
      const saved = scaffold.ctx.atlasMemory.catalog().entries.filter(e => e.source.text.includes('studio'))
      expect(saved).toMatchObject([{ text: 'The studio opens at nine.', source: { text: 'The studio opens at nine.' }, status: 'confirmed', scope: { kind:'personal' } }])
      await excerpt.getByRole('button', { name: 'Close', exact: true }).click()
      await materialDetail.getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: 'Memory', exact: true }).click()
      await page.getByRole('searchbox', { name: 'Find text in memories', exact: true }).fill('Shared memory')
      await list.getByRole('button', { name: /Shared memory/ }).click()
      const memoryDetail = page.getByRole('complementary', { name: 'Memory details' })
      expect(await memoryDetail.getByRole('textbox').count()).toBe(0)
      await memoryDetail.getByRole('button', { name: 'Edit', exact: true }).click()
      const memory = page.getByRole('form', { name: 'Edit memory', exact: true })
      await memory.getByRole('textbox', { name: 'Content', exact: true }).fill('Edited fact')
      await memory.getByRole('button', { name: 'Save revision', exact: true }).click()
      await expect.poll(() => scaffold.ctx.atlasMemory.catalog().entries.find(entry => entry.title === 'Shared memory')?.text).toBe('Edited fact')
      await memoryDetail.getByRole('button', { name: 'Close', exact: true }).click()
      await page.setViewportSize({ width: 390, height: 844 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      await expect.poll(() => page.getByRole('navigation', { name: 'Memory library content', exact: true }).evaluate((nav) => {
        const bounds = nav.getBoundingClientRect()
        return [...nav.querySelectorAll('button')].every((button) => {
          const rect = button.getBoundingClientRect()
          return rect.left >= bounds.left && rect.right <= bounds.right + 1 && button.scrollWidth <= button.clientWidth
        })
      })).toBe(true)
      expect(console.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})


it('keeps scope forms, mobile drafts and both palettes usable in the assembled browser', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: fileURLToPath(new URL('./atlas-memory-collection.overlay.yml', import.meta.url)),
    extraInstallAnchors: ['ui-atlas-remotes', 'ui-atlas-memory', 'ui-atlas-workbench'].map(name =>
      fileURLToPath(new URL(`../../../packages/client/${name}/package.json`, import.meta.url))),
  })
  try {
    await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd, 'Review project')
    const created = await scaffold.ctx.atlasMemory.create({ kind: 'fact', scope: { kind: 'personal' },
      title: 'Long evidence title for wrapping and complete source review — '.repeat(3), text: 'Saved fact with a readable source',
      source: { text: 'Original evidence retained behind the source disclosure', label: 'User' }, candidate: false })
    expect(created.ok).toBe(true)
    await scaffold.ctx.atlasMemory.create({ kind: 'method', scope: { kind: 'personal' }, title: 'Review method', text: 'Method candidate',
      source: { text: 'Explicit method notes', label: 'User' }, candidate: true })
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US', hasTouch: true })
      const console = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      const card = page.getByRole('list', { name: 'Memory and materials' }).getByRole('button').first()
      await card.click()
      const detail = page.getByRole('complementary', { name: 'Memory details', exact: true })
      await detail.getByRole('button', { name: 'More actions', exact: true }).click()
      await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
      const editor = page.getByRole('region', { name: 'Edit memory', exact: true })
      const content = editor.getByRole('textbox', { name: 'Content', exact: true })
      await content.fill('Uncommitted evidence correction')
      await content.focus()
      for (const width of [1440, 1280, 1024, 390]) {
        await page.setViewportSize({ width, height: 900 })
        if (width === 390) await page.waitForFunction(() =>
          document.querySelector('[data-global-panel]')!.getBoundingClientRect().left < 1)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
        expect(await content.inputValue()).toBe('Uncommitted evidence correction')
        expect(await content.evaluate(node => node === document.activeElement)).toBe(true)
        expect(await content.evaluate(node => getComputedStyle(node).fontSize)).toBe('16px')
        const bounds = await content.boundingBox()
        expect(bounds!.x).toBeGreaterThanOrEqual(0)
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width)
      }
      await editor.getByRole('button', { name: 'Back', exact: true }).click()
      const discard = page.getByRole('dialog', { name: 'Discard changes?', exact: true })
      await discard.getByRole('button', { name: 'Keep editing', exact: true }).click()
      expect(await content.inputValue()).toBe('Uncommitted evidence correction')
      await editor.getByRole('button', { name: 'Back', exact: true }).click()
      await discard.getByRole('button', { name: 'Discard changes', exact: true }).click()
      await detail.getByRole('button', { name: 'Close', exact: true }).click()
      await page.setViewportSize({ width: 1440, height: 900 })
      expect(await page.locator('[data-global-panel] select').count()).toBe(0)
      const status = page.getByRole('combobox', { name: 'Memory status', exact: true })
      await status.click()
      const dropdown = page.getByRole('listbox', { name: 'Memory status', exact: true })
      expect(await dropdown.getAttribute('data-menu-material')).toBe('translucent')
      await page.keyboard.press('Escape')
      await expect.poll(() => status.evaluate(node => node === document.activeElement)).toBe(true)
      const arrowInset = await status.evaluate(node => node.getBoundingClientRect().right - node.querySelector('svg')!.getBoundingClientRect().right)
      expect(arrowInset).toBeGreaterThanOrEqual(12)
      expect(arrowInset).toBeLessThanOrEqual(13)
      const search = page.getByRole('searchbox', { name: /^(Find text in memories|Find text in materials)$/ })
      await search.fill('No matching content for acceptance')
      await page.getByText('No content matches these filters.', { exact: true }).waitFor()
      expect(await page.getByRole('navigation', { name: 'Content pages', exact: true }).count()).toBe(0)
      await page.getByRole('button', { name: 'Reset search and filters', exact: true }).click()
      expect(await search.inputValue()).toBe('')
      await page.getByRole('button', { name: 'New', exact: true }).click()
      await page.getByRole('menuitem', { name: 'New memory', exact: true }).click()
      const form = page.getByRole('region', { name: 'New memory', exact: true })
      await form.getByRole('combobox', { name: 'Scope', exact: true }).click()
      await page.getByRole('option', { name: 'Project', exact: true }).click()
      const projects = form.getByRole('combobox', { name: 'Project', exact: true })
      await projects.click()
      await page.getByRole('option', { name: 'Review project', exact: true }).click()
      expect(await projects.getAttribute('value')).toBe(scaffold.workspaceCwd)
      await form.getByRole('button', { name: 'Back', exact: true }).click()
      await discard.getByRole('button', { name: 'Discard changes', exact: true }).click()
      await page.getByRole('button', { name: 'Practices', exact: true }).click()
      expect(await page.getByRole('list', { name: 'Memory and materials' }).getByRole('button', { name: /Review method/ }).count()).toBe(0)
      await page.getByRole('button', { name: /^Pending review/ }).click()
      await page.getByRole('region', { name: 'Pending review list' }).getByRole('button', { name: /Review method/ }).click()
      await page.getByRole('button', { name: 'Edit', exact: true }).click()
      await page.getByRole('button', { name: 'Advanced sample checks', exact: true }).click()
      const method = page.getByRole('region', { name: 'Practices', exact: true })
      const instruction = method.getByRole('textbox', { name: 'Describe the method', exact: true })
      expect(await instruction.inputValue()).toBe('Method candidate')
      await method.getByRole('combobox', { name: 'Model', exact: true }).waitFor()
      expect(await method.getByRole('textbox').count()).toBe(1)
      expect(await method.getByRole('textbox', { name: 'Configured provider', exact: true }).count()).toBe(0)
      expect(await method.getByRole('button', { name: 'Run validation', exact: true }).count()).toBe(0)
      await instruction.fill('')
      expect(await method.getByRole('button', { name: 'Prepare with AI', exact: true }).isDisabled()).toBe(true)
      await instruction.fill('Method candidate')
      await method.getByRole('button', { name: 'Back', exact: true }).click()
      await page.getByRole('complementary', { name: 'Memory details', exact: true })
        .getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: 'Content', exact: true }).click()
      for (const preference of ['light', 'dark'] as const) {
        await openSettings(page, 'en')
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        await settings.getByRole('button', { name: preference === 'dark' ? 'Dark' : 'Light', exact: true }).click()
        await expect.poll(() => page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(preference === 'dark')
        await settings.getByRole('button', { name: 'Close', exact: true }).click()
        expect(await page.getByRole('list', { name: 'Memory and materials' }).getByRole('button').count()).toBe(1)
      }
      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForFunction(() => document.querySelector('[data-global-panel]')!.getBoundingClientRect().left < 1)
      await page.getByRole('button', { name: 'About memory', exact: true }).tap()
      await page.getByRole('tooltip').waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Material', exact: true }).tap()
      await page.getByRole('button', { name: 'New', exact: true }).tap()
      await page.getByRole('menuitem', { name: 'New material', exact: true }).tap()
      const material = page.getByRole('region', { name: 'New material', exact: true })
      await material.getByRole('textbox', { name: 'Content', exact: true }).fill('Touch draft')
      expect(await material.getByRole('textbox', { name: 'Content', exact: true })
        .evaluate(node => getComputedStyle(node).fontSize)).toBe('16px')
      expect(await material.getByRole('checkbox', { name: 'Pinned' }).isVisible()).toBe(true)
      expect(await material.getByRole('combobox', { name: 'Color' }).isVisible()).toBe(true)
      const reference = material.getByRole('textbox', { name: 'File path', exact: true })
      const referenceBox = await reference.locator('..').boundingBox()
      const addBox = await material.getByRole('button', { name: 'Add reference', exact: true }).boundingBox()
      expect(Math.abs(referenceBox!.y + referenceBox!.height / 2 - addBox!.y - addBox!.height / 2)).toBeLessThan(1)
      expect(addBox!.x - referenceBox!.x - referenceBox!.width).toBeLessThanOrEqual(12)
      await material.getByRole('button', { name: 'Back', exact: true }).tap()
      await discard.getByRole('button', { name: 'Keep editing', exact: true }).tap()
      expect(await material.getByRole('textbox', { name: 'Content', exact: true }).innerText()).toBe('Touch draft')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      expect(console.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})


it('keeps bottom-card details in view and gives all collections one compact toolbar', async () => {
  const scaffold = await launchWebScaffold({
    extraOverlayPath: fileURLToPath(new URL('./atlas-memory-collection.overlay.yml', import.meta.url)),
    extraInstallAnchors: ['ui-atlas-remotes', 'ui-atlas-memory', 'ui-atlas-workbench'].map(name =>
      fileURLToPath(new URL(`../../../packages/client/${name}/package.json`, import.meta.url))),
  })
  try {
    for (let index = 0; index < 18; index++) {
      await scaffold.ctx.atlasMemory.create({ kind: 'fact', scope: { kind: 'personal' }, title: `Fact ${index}`,
        text: 'Saved fact', source: { text: 'Saved source', label: 'User' }, candidate: false })
    }
    await scaffold.ctx.atlasMemory.create({ kind: 'method', scope: { kind: 'personal' }, title: 'Review method',
      text: 'Reusable steps', source: { text: 'Method source', label: 'User' }, candidate: true })
    for (let index = 0; index < 12; index++) await scaffold.ctx.atlasWorkbench.saveNote({ ifVersion: null,
      title: `Material ${index}`, text: 'Saved material', color: 'neutral', pinned: false, assets: [] })
    const from = await scaffold.ctx.atlasMemory.entity({ name: 'Atlas', aliases: ['Project A'], scope: { kind: 'personal' } })
    const to = await scaffold.ctx.atlasMemory.entity({ name: 'DSH', aliases: [], scope: { kind: 'personal' } })
    await scaffold.ctx.atlasMemory.entity({ name: 'Isolated', aliases: [], scope: { kind: 'personal' } })
    if (!from.ok || !to.ok) throw new Error('实体夹具创建失败')
    await scaffold.ctx.atlasMemory.relate({ from: from.value.id, to: to.value.id, label: 'built on',
      memoryId: scaffold.ctx.atlasMemory.catalog().entries[0]!.id })
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1337, height: 779 }, locale: 'en-US' })
      const console = watchConsole(page)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      const root = page.getByRole('region', { name: 'Memory library', exact: true })
      const search = page.getByRole('searchbox', { name: /^(Find text in memories|Find text in materials)$/ })
      const scope = page.getByRole('combobox', { name: 'Scope', exact: true })
      expect(Math.abs((await search.locator('..').boundingBox())!.y - (await scope.boundingBox())!.y)).toBeLessThan(3)
      await page.getByRole('combobox', { name: 'Items per page', exact: true }).click()
      await page.getByRole('option', { name: '24', exact: true }).click()
      const card = page.getByRole('list', { name: 'Memory and materials' }).locator('[data-memory-id]').last()
      await card.scrollIntoViewIfNeeded()
      const before = await root.evaluate(node => node.scrollTop)
      expect(before).toBeGreaterThan(0)
      await card.click()
      const detail = page.getByRole('complementary', { name: 'Memory details', exact: true })
      await detail.waitFor()
      expect(Math.abs(await root.evaluate(node => node.scrollTop) - before)).toBeLessThan(2)
      const bounds = await detail.boundingBox()
      expect(bounds!.y).toBeGreaterThanOrEqual(12)
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(767)
      await detail.getByRole('button', { name: 'More actions', exact: true }).click()
      await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
      const editor = page.getByRole('region', { name: 'Edit memory', exact: true })
      await expect.poll(() => root.evaluate(node => node.scrollTop)).toBe(0)
      await editor.getByRole('button', { name: 'Back', exact: true }).click()
      await expect.poll(() => root.evaluate(node => node.scrollTop)).toBe(before)
      await detail.getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: 'Material', exact: true }).click()
      const materialCard = page.getByRole('list', { name: 'Memory and materials' }).locator('[data-note-id]').last()
      await materialCard.scrollIntoViewIfNeeded()
      await materialCard.click()
      const material = page.getByRole('complementary', { name: 'Material details', exact: true })
      const materialBox = await material.boundingBox()
      expect(materialBox!.y + materialBox!.height).toBeLessThanOrEqual(767)
      await material.getByRole('button', { name: 'More actions', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
      await material.getByRole('button', { name: 'Close', exact: true }).click()
      await search.fill('Material 10')
      await page.getByRole('button', { name: 'Practices', exact: true }).click()
      const methodSearch = page.getByRole('searchbox', { name: 'Search practices', exact: true })
      expect(await methodSearch.inputValue()).toBe('Material 10')
      expect(await root.getByRole('button', { name: /Review method/ }).count()).toBe(0)
      expect(Math.abs((await methodSearch.locator('..').boundingBox())!.y - (await scope.boundingBox())!.y)).toBeLessThan(3)
      await page.getByRole('button', { name: 'Entity graph', exact: true }).click()
      const toolbar = page.getByRole('form', { name: 'Entity search and filters', exact: true })
      expect(await toolbar.getByRole('combobox', { name: 'Search entities and relations', exact: true }).count()).toBe(1)
      await page.getByRole('button', { name: 'Entity list', exact: true }).click()
      const entities = page.getByRole('list', { name: 'Entity list', exact: true })
      const entitySnapshot = JSON.stringify({ rows: await entities.getByRole('listitem').allTextContents() }, null, 2)
      await compareOrRefreshGolden(fileURLToPath(new URL('../../../packages/client/ui-atlas-memory/tests/expected/entity-list.expected.json', import.meta.url)), entitySnapshot, scaffold.mode)
      expect(await page.getByRole('group', { name: 'Evidence status', exact: true }).count()).toBe(0)
      const listBox = await entities.boundingBox()
      const rowBox = await entities.getByRole('button').first().boundingBox()
      expect(Math.abs(listBox!.x - rowBox!.x)).toBeLessThan(1)
      expect(Math.abs(listBox!.width - rowBox!.width)).toBeLessThan(1)
      await page.setViewportSize({ width: 390, height: 844 })
      await entities.getByRole('button').first().click()
      const node = page.getByRole('complementary', { name: 'Entity details', exact: true })
      const nodeBox = await node.boundingBox()
      expect(nodeBox!.x).toBeGreaterThanOrEqual(12)
      expect(nodeBox!.x + nodeBox!.width).toBeLessThanOrEqual(378)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
      expect(console.pageErrors).toEqual([])
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})
