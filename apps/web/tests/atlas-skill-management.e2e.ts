/** Skill 导入、编辑、启停和角色关联的真实 WebUI 验收。 @module */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { RoleId } from '@deepseek-ai/dsh-atlas-agents/types'
import type {} from '@deepseek-ai/dsh-atlas-agents'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage, ZH_BROWSER_LOCALE } from './support.ts'

it('imports complete Skill packages, edits managed copies and synchronizes role bindings and enabled state', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'atlas-skill-web-'))
  const evidence = process.env.ATLAS_SKILL_EVIDENCE === undefined ? undefined : await mkdtemp(join(tmpdir(), 'atlas-skill-ui-'))
  try {
    const source = join(directory, 'source'), name = 'review-evidence'
    const skillDocument = `---\nname: ${name}\ndescription: Review evidence and cite sources.\n---\n\n# Evidence review\n\nRead references before making a claim.\n`
    await mkdir(join(source, 'references'), { recursive: true })
    await writeFile(join(source, 'SKILL.md'), skillDocument)
    await writeFile(join(source, 'references', 'guide.md'), '# Reference guide\n')
    const archive = join(directory, 'archive.zip')
    await writeFile(archive, zipSync({
      'archive-review/SKILL.md': strToU8(skillDocument.replaceAll(name, 'archive-review')),
      'archive-review/scripts/check.js': strToU8('throw new Error("Imported scripts must not execute")'),
    }))
    const scaffold = await launchWebScaffold({ deepSeekMissingCredential: true,
      extraOverlayPath: fileURLToPath(new URL('./atlas-agent-config.overlay.yml', import.meta.url)),
      profile: { packages: [{ dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }] },
    })
    try {
      await scaffold.ctx.atlasResources.setDirectories([directory])
      const original = (await scaffold.ctx.atlasRoles.catalog()).roles.find(role => role.template === 'standard')
      if (original === undefined) throw new Error('Missing standard role fixture')
      const role = await scaffold.ctx.atlasRoles.save({ ifRevision: null, role: { ...original,
        id: brandString<RoleId>('skill-ui-reviewer'), revision: 0, name: 'Skill reviewer', description: 'Review selected Skills',
        capabilities: ['read', 'skills'], skills: { mode: 'none', names: [] }, mcp: { mode: 'none', names: [] }, delegates: [], advanced: false,
      } })
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        await page.setViewportSize({ width: 1440, height: 960 })
        const console = watchConsole(page)
        await page.goto(scaffold.authenticatedUrl)
        await page.locator('[data-composer-input]').first().waitFor()
        await page.getByRole('navigation', { name: 'Global panels', exact: true }).getByRole('button', { name: 'Agents and tools', exact: true }).click()
        const panel = page.locator('[data-atlas-agents]')
        await panel.getByRole('button', { name: 'Skills', exact: true }).click()
        const manager = panel.locator('[data-skill-manager]')
        const row = manager.locator(`[data-skill-name="${name}"]`)
        expect(await row.getByRole('button', { name: 'View', exact: true }).count()).toBe(0)
        await manager.getByRole('button', { name: 'Skill options', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Skill sources', exact: true }).click()
        const sources = page.getByRole('dialog', { name: 'Skill sources', exact: true })
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 960 })
          const field = sources.getByRole('textbox')
          expect(await field.evaluate(element => getComputedStyle(element).fontSize)).toBe('13px')
          const rect = await field.boundingBox()
          expect(rect).not.toBeNull()
          expect(rect!.x).toBeGreaterThanOrEqual(0)
          expect(rect!.x + rect!.width).toBeLessThanOrEqual(width)
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, `skill-sources-light-${width}.png`), fullPage: true, animations: 'disabled' })
        }
        await sources.getByRole('button', { name: 'Cancel', exact: true }).click()
        await page.setViewportSize({ width: 1440, height: 960 })
        await row.getByRole('button', { name, exact: true }).click()
        await manager.getByRole('heading', { name, exact: true }).waitFor()
        expect(await manager.getByRole('button', { name: 'Save', exact: true }).count()).toBe(0)
        expect(await manager.getByRole('button', { name: 'Delete', exact: true }).count()).toBe(0)
        await manager.getByRole('heading', { name: 'Evidence review', exact: true }).waitFor()
        await manager.getByRole('button', { name: 'Import managed copy', exact: true }).click()
        const importer = page.getByRole('dialog', { name: 'Review Skill import', exact: true })
        await importer.getByRole('heading', { name, exact: true }).waitFor()
        await importer.getByText('Package files', { exact: false }).click()
        await importer.getByText('references/guide.md', { exact: true }).waitFor()
        expect((await scaffold.ctx.atlasResources.catalog()).skills.some(skill => skill.name === name && skill.managed)).toBe(false)
        if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'import-review-light.png'), fullPage: true, animations: 'disabled' })
        await page.setViewportSize({ width: 390, height: 960 })
        const confirmRect = await importer.getByRole('button', { name: 'Import managed copy', exact: true }).boundingBox()
        expect(confirmRect).not.toBeNull()
        expect(confirmRect!.x + confirmRect!.width).toBeLessThanOrEqual(390)
        expect(confirmRect!.y + confirmRect!.height).toBeLessThanOrEqual(960)
        const pathRect = await importer.getByRole('textbox', { name: 'Source folder or ZIP path', exact: true }).boundingBox()
        expect(pathRect).not.toBeNull()
        expect(pathRect!.x + pathRect!.width).toBeLessThanOrEqual(390)
        if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'import-review-light-390.png'), fullPage: true, animations: 'disabled' })
        await page.setViewportSize({ width: 1440, height: 960 })
        await importer.getByRole('button', { name: 'Import managed copy', exact: true }).click()
        await importer.waitFor({ state: 'hidden' })
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).skills
          .find(skill => skill.name === name && skill.managed)).not.toBeUndefined()
        const saved = (await scaffold.ctx.atlasResources.catalog()).skills.find(skill => skill.name === name && skill.managed)
        if (saved === undefined) throw new Error('Managed Skill missing after import')
        expect(await readFile(join(dirname(saved.path), 'references', 'guide.md'), 'utf8')).toBe('# Reference guide\n')
        const managedRow = manager.locator(`[data-skill-path="${saved.path}"]`)
        await managedRow.getByRole('button', { name: 'Edit source', exact: true }).click()
        const editor = manager.getByRole('textbox', { name: 'SKILL.md', exact: true })
        const changed = skillDocument.replace('Read references before making a claim.', 'Compare citations before making a claim.')
        await editor.fill(changed)
        await panel.getByRole('button', { name: 'MCP services', exact: true }).click()
        await panel.getByRole('button', { name: 'Skills', exact: true }).click()
        expect(await editor.inputValue()).toBe(changed)
        await manager.getByRole('button', { name: 'Preview', exact: true }).click()
        await manager.getByText('Compare citations before making a claim.', { exact: true }).waitFor()
        await manager.getByRole('button', { name: 'Save', exact: true }).click()
        await expect.poll(() => readFile(saved.path, 'utf8')).toBe(changed)
        expect(await readFile(join(source, 'SKILL.md'), 'utf8')).toBe(skillDocument)
        expect(await readFile(join(dirname(saved.path), 'references', 'guide.md'), 'utf8')).toBe('# Reference guide\n')
        await manager.getByRole('button', { name: 'Role bindings', exact: true }).click()
        const bindings = page.getByRole('dialog', { name: 'Roles using this Skill', exact: true })
        const binding = bindings.locator(`[data-skill-role="${role.id}"]`)
        await binding.getByRole('button', { name: 'Add to role', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasRoles.catalog()).roles.find(value => value.id === role.id)?.skills).toEqual({ mode: 'selected', names: [name] })
        await binding.getByRole('button', { name: 'Remove from role', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasRoles.catalog()).roles.find(value => value.id === role.id)?.skills).toEqual({ mode: 'none', names: [] })
        await binding.getByRole('button', { name: 'Add to role', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasRoles.catalog()).roles.find(value => value.id === role.id)?.skills).toEqual({ mode: 'selected', names: [name] })
        await bindings.getByRole('button', { name: 'Close', exact: true }).last().click()
        await manager.getByRole('button', { name: 'Back', exact: true }).click()
        await managedRow.getByText('Skill reviewer', { exact: false }).waitFor()
        const handle = await scaffold.ctx.agents.create({ sessionId: SessionId(`skill-ui-${randomUUID()}`),
          meta: { cwd: scaffold.workspaceCwd, agentPreset: role.id },
          setup: async (ctx) => { await scaffold.ctx.agentPresets.mount(ctx, role.id) } })
        try {
          const lookup = { cwd: scaffold.workspaceCwd, scope: handle.agent }
          expect(await scaffold.ctx.skills.get(name, lookup)).toMatchObject({ content: '# Evidence review\n\nCompare citations before making a claim.' })
          await managedRow.getByRole('switch').click()
          await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).skills
            .find(skill => skill.path === saved.path)?.enabled).toBe(false)
          expect(await scaffold.ctx.skills.get(name, lookup)).toBeUndefined()
          await expect.poll(() => managedRow.getByRole('switch').getAttribute('aria-checked')).toBe('false')
          await managedRow.getByRole('switch').click()
          await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).skills
            .find(skill => skill.path === saved.path)?.enabled).toBe(true)
          expect(await scaffold.ctx.skills.get(name, lookup)).toBeDefined()
        } finally { await handle.dispose() }
        await manager.getByRole('button', { name: 'Import Skill', exact: true }).click()
        await importer.getByRole('textbox', { name: 'Source folder or ZIP path', exact: true }).fill(archive)
        await importer.getByRole('button', { name: 'Preview import', exact: true }).click()
        await importer.getByRole('heading', { name: 'archive-review', exact: true }).waitFor()
        await importer.getByRole('button', { name: 'Import managed copy', exact: true }).click()
        await importer.waitFor({ state: 'hidden' })
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).skills.some(skill => skill.name === 'archive-review' && skill.managed)).toBe(true)
        await page.getByRole('button', { name: 'Settings', exact: true }).click()
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        await settings.getByRole('button', { name: 'General', exact: true }).click()
        await settings.getByRole('button', { name: 'Dark', exact: true }).click()
        await settings.getByRole('button', { name: 'Close', exact: true }).click()
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 960 })
          if (width < 768) {
            const drawer = page.locator('[data-sidebar-drawer]')
            if (!await drawer.evaluate(element => element.hasAttribute('data-sidebar-collapsed'))) await page.locator('[data-sidebar-mask]').click({ position: { x: width - 10, y: 480 } })
            await page.locator('[data-sidebar-drawer][data-sidebar-collapsed]').waitFor({ state: 'attached' })
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, `skill-list-dark-${width}.png`), fullPage: true, animations: 'disabled' })
          await managedRow.getByRole('button', { name: 'Edit source', exact: true }).click()
          const clipped = await manager.locator('input,textarea').evaluateAll(elements => elements.filter(element => element.getClientRects().length > 0).map((element) => {
            const rect = element.getBoundingClientRect()
            return { left: rect.left, right: rect.right, width: window.innerWidth }
          }).filter(rect => rect.left < 0 || rect.right > rect.width))
          expect(clipped).toEqual([])
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, `skill-editor-dark-${width}.png`), fullPage: true, animations: 'disabled' })
          await manager.getByRole('button', { name: 'Back', exact: true }).click()
        }
        await managedRow.getByRole('button', { name: 'Delete', exact: true }).click()
        const deletion = page.getByRole('dialog', { name: 'Delete this Skill?', exact: true })
        await deletion.getByText('Skill reviewer', { exact: false }).waitFor()
        await deletion.getByRole('button', { name: 'Cancel', exact: true }).click()
        expect(await readFile(saved.path, 'utf8')).toBe(changed)
        await managedRow.getByRole('button', { name: 'Delete', exact: true }).click()
        await deletion.getByRole('button', { name: 'Delete', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).skills
          .some(skill => skill.path === saved.path)).toBe(false)
        expect(await readFile(join(source, 'SKILL.md'), 'utf8')).toBe(skillDocument)
        const chinese = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1440, height: 960 } })
        const chineseConsole = watchConsole(chinese)
        await chinese.goto(scaffold.authenticatedUrl)
        await chinese.locator('[data-composer-input]').first().waitFor()
        await chinese.getByRole('button', { name: 'Agent 与工具', exact: true }).click()
        const chinesePanel = chinese.locator('[data-atlas-agents]')
        await chinesePanel.getByRole('button', { name: 'Skills', exact: true }).click()
        if (evidence !== undefined) await chinese.screenshot({ path: join(evidence, 'skill-list-zh-dark-1440.png'), fullPage: true, animations: 'disabled' })
        await chinesePanel.locator('[data-skill-name="archive-review"]').getByRole('button', { name: 'archive-review', exact: true }).click()
        await chinese.setViewportSize({ width: 390, height: 960 })
        const drawer = chinese.locator('[data-sidebar-drawer]')
        if (!await drawer.evaluate(element => element.hasAttribute('data-sidebar-collapsed'))) {
          await chinese.locator('[data-sidebar-mask]').click({ position: { x: 380, y: 480 } })
        }
        await chinese.locator('[data-sidebar-drawer][data-sidebar-collapsed]').waitFor({ state: 'attached' })
        await chinesePanel.getByRole('heading', { name: 'archive-review', exact: true }).waitFor()
        expect(await chinese.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
        if (evidence !== undefined) await chinese.screenshot({ path: join(evidence, 'skill-detail-zh-dark-390.png'), fullPage: true, animations: 'disabled' })
        expect(chineseConsole.pageErrors).toEqual([])
        expect(chineseConsole.warnings).toEqual([])
        expect(console.pageErrors).toEqual([])
        expect(console.warnings).toEqual([])
      } finally { await browser.close() }
    } finally { await scaffold.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 90_000)
