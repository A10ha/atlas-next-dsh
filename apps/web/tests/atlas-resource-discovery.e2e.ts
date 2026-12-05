/** 发现、审阅、导入和恢复在真实原生页面中完成，所有外部服务由本地夹具提供。 @module */
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-atlas-agents'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage, ZH_BROWSER_LOCALE } from './support.ts'

it('reviews discovered MCP and Skill packages before saving, preserves imports and restores deleted managed packages', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'atlas-discovery-web-'))
  const requests: string[] = [], sha = 'c'.repeat(40)
  const blocked = Promise.withResolvers<undefined>()
  const evidence = process.env.ATLAS_DISCOVERY_EVIDENCE
  const document = '---\nname: market-review\ndescription: Review imported evidence.\n---\n\n# Market review\n\nRead all references first.\n'
  const archive = zipSync({ 'SKILL.md': strToU8(document), 'references/guide.md': strToU8('# Package reference\n'),
    'scripts/check.js': strToU8('throw new Error("Do not execute imported scripts")') })
  const server = createServer((request, response) => {
    requests.push(request.url!)
    const incoming = new URL(request.url!, 'http://127.0.0.1')
    response.setHeader('content-type', 'application/json')
    if (request.url?.includes('search=dispose-wait')) { blocked.resolve(undefined); return }
    if (request.url?.startsWith('/v0.1/servers')) {
      const reviewer = { server: { name: 'org.example/reviewer', title: 'Registry reviewer', version: '1.2.0',
        description: 'Review evidence through an HTTP connection.', remotes: [{ type: 'streamable-http', url: 'https://example.test/mcp',
          headers: [{ name: 'X-Api-Key', isRequired: true, isSecret: true }] }],
        packages: [{ registryType: 'npm', identifier: '@example/mcp', version: '1.2.0', transport: { type: 'stdio' } }] } }
      const empty = incoming.searchParams.get('search') === 'missing', more = incoming.searchParams.has('cursor')
      response.end(JSON.stringify({ servers: empty ? [] : more ? [reviewer,
        { server: { name: 'org.example/fallback', version: '1.0.0' } }] : [reviewer],
      metadata: empty || more ? {} : { nextCursor: 'review-next' } })); return
    }
    if (request.url?.startsWith('/api/v1/search')) {
      response.end(JSON.stringify({ results: incoming.searchParams.get('q') === 'review' ? [{ slug: 'market-review',
        displayName: 'Market reviewer', summary: 'Review complete evidence packages.', ownerHandle: 'fixture', version: '1.2.0' }] : [] })); return
    }
    if (request.url?.startsWith('/api/v1/skills')) {
      response.end(JSON.stringify({ items: [{ slug: 'market-review', displayName: 'Market reviewer', summary: 'Review complete evidence packages.',
        ownerHandle: 'fixture', latestVersion: { version: '1.2.0' } }], nextCursor: null })); return
    }
    if (request.url?.startsWith('/api/v1/download')) { response.setHeader('content-type', 'application/zip'); response.end(archive); return }
    if (request.url?.includes('/git/ref/')) { response.end(JSON.stringify({ object: { sha } })); return }
    if (request.url?.includes('/contents/')) { response.end('[{"type":"dir","name":"official-example","path":"skills/official-example"}]'); return }
    response.writeHead(404).end('{}')
  })
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Missing catalog fixture address')
    const url = `http://127.0.0.1:${address.port}`, scanHome = join(directory, 'scan-home')
    await mkdir(join(scanHome, '.cursor'), { recursive: true })
    await mkdir(join(scanHome, '.claude'), { recursive: true })
    await writeFile(join(scanHome, '.claude', 'settings.json'), '{}')
    const source = join(scanHome, '.cursor', 'mcp.json'), sourceText = '{"mcpServers":{"Existing gateway":{"url":"https://existing.example/mcp","disabled":true,"headers":{"Authorization":"Bearer fixture-source-secret"}}}}'
    await writeFile(source, sourceText)
    const overlay = join(directory, 'discovery.overlay.yml')
    await writeFile(overlay, JSON.stringify([{ id: 'atlas-agents', config: { managedSkillDirectory: join(directory, 'managed'), discovery: { scanHome, mcpRegistryUrl: url, clawhubUrl: url, anthropicApiUrl: url, githubRawUrl: url } } }]))
    if (evidence !== undefined) await mkdir(evidence, { recursive: true })
    const scaffold = await launchWebScaffold({ deepSeekMissingCredential: true,
      extraOverlayPath: [fileURLToPath(new URL('./atlas-agent-config.overlay.yml', import.meta.url)), overlay],
      profile: { packages: [{ dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }] },
    })
    let stopped = false
    try {
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser), console = watchConsole(page)
        await page.setViewportSize({ width: 1440, height: 960 })
        await page.goto(scaffold.authenticatedUrl)
        await page.locator('[data-composer-input]').first().waitFor()
        await page.getByRole('navigation', { name: 'Global panels', exact: true }).getByRole('button', { name: 'Agents and tools', exact: true }).click()
        const panel = page.locator('[data-atlas-agents]'), manager = panel.locator('[data-mcp-manager]')
        await panel.getByRole('button', { name: 'MCP services', exact: true }).click()
        await manager.getByRole('button', { name: 'Import services', exact: true }).click()
        const importer = page.getByRole('dialog', { name: 'Import services', exact: true })
        await importer.getByRole('tab', { name: 'Other applications', exact: true }).click()
        expect((await scaffold.ctx.atlasResources.catalog()).servers).toEqual([])
        await importer.getByRole('button', { name: 'Scan this machine', exact: true }).click()
        await importer.getByText('Existing gateway', { exact: true }).waitFor()
        expect(await importer.getByRole('heading', { name: 'Claude Code', exact: true }).count()).toBe(0)
        expect(await importer.getByRole('button', { name: 'Close', exact: true }).count()).toBe(1)
        expect(await importer.textContent()).not.toContain('fixture-source-secret')
        expect((await scaffold.ctx.atlasResources.catalog()).servers).toEqual([])
        if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'mcp-source-scan.png'), fullPage: true, animations: 'disabled' })
        await importer.getByRole('button', { name: 'Review configuration', exact: true }).click()
        expect(await manager.getByRole('textbox', { name: 'Name', exact: true }).inputValue()).toBe('Existing gateway')
        expect(await manager.getByLabel('Authorization token', { exact: true }).inputValue()).toBe('fixture-source-secret')
        await manager.getByRole('button', { name: 'Save', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).servers.length).toBe(1)
        const savedSource = (await scaffold.ctx.atlasResources.catalog()).servers[0]!
        expect(savedSource.enabled).toBe(false)
        expect(savedSource.headers.Authorization).toBeUndefined()
        expect(savedSource.headerRefs.Authorization).toBeDefined()
        expect(await readFile(source, 'utf8')).toBe(sourceText)
        await manager.getByRole('button', { name: 'Back', exact: true }).click()
        await manager.getByRole('button', { name: 'Import services', exact: true }).click()
        expect(await importer.getByText('Existing gateway', { exact: true }).count()).toBe(0)
        await importer.getByRole('button', { name: 'Scan this machine', exact: true }).click()
        await importer.getByText('Already configured', { exact: true }).waitFor()
        expect(await importer.getByRole('button', { name: 'Review configuration', exact: true }).isDisabled()).toBe(true)
        await importer.getByRole('tab', { name: 'Paste configuration', exact: true }).click()
        await importer.getByRole('combobox', { name: 'Configuration format', exact: true }).click()
        await page.getByRole('option', { name: 'TOML · Codex', exact: true }).click()
        await importer.getByRole('textbox', { name: 'Import services', exact: true }).fill('[mcp_servers.toml-review]\ncommand = "node"\nargs = ["review.js"]\nenabled = false')
        await importer.getByRole('button', { name: 'Preview', exact: true }).click()
        await importer.getByText('toml-review', { exact: true }).waitFor()
        await importer.getByRole('button', { name: 'Review configuration', exact: true }).click()
        expect(await manager.getByRole('textbox', { name: 'Executable', exact: true }).inputValue()).toBe('node')
        await manager.getByRole('button', { name: 'Save', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).servers.length).toBe(2)
        await manager.getByRole('button', { name: 'Back', exact: true }).click()
        await manager.getByRole('button', { name: 'Discover', exact: true }).click()
        const catalog = page.getByRole('dialog', { name: 'Discover MCP services', exact: true })
        await catalog.getByRole('heading', { name: 'Registry reviewer', exact: true }).waitFor()
        expect(requests.some(request => request.includes('version=latest'))).toBe(true)
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 960 })
          const rect = await catalog.boundingBox()
          expect(rect!.x).toBeGreaterThanOrEqual(0); expect(rect!.x + rect!.width).toBeLessThanOrEqual(width)
          expect(await catalog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, `mcp-discover-${width}.png`), fullPage: true, animations: 'disabled' })
        }
        await page.setViewportSize({ width: 1440, height: 960 })
        const search = catalog.getByRole('textbox', { name: 'Search the catalog', exact: true })
        await search.fill('ab')
        expect(await catalog.getByRole('button', { name: 'Search', exact: true }).isDisabled()).toBe(true)
        await search.fill('  gateway  ')
        await catalog.getByRole('button', { name: 'Search', exact: true }).click()
        await catalog.getByText('“gateway”', { exact: false }).waitFor()
        const registryRow = catalog.locator('article').filter({ has: page.getByRole('heading', { name: 'Registry reviewer', exact: true }) })
        await registryRow.getByRole('combobox').click()
        await page.getByRole('option', { name: 'npm · @example/mcp', exact: true }).click()
        await catalog.getByRole('button', { name: 'Load more', exact: true }).click()
        await catalog.getByRole('heading', { name: 'org.example/fallback', exact: true }).waitFor()
        expect(await catalog.getByText('org.example/fallback', { exact: false }).count()).toBe(1)
        expect(await registryRow.getByRole('combobox').textContent()).toBe('npm · @example/mcp')
        expect(requests.some((request) => { const value = new URL(request, url); return value.searchParams.get('search') === 'gateway' && value.searchParams.get('cursor') === 'review-next' })).toBe(true)
        await search.fill('missing')
        await catalog.getByRole('button', { name: 'Search', exact: true }).click()
        await catalog.getByText('No matching entries', { exact: true }).waitFor()
        expect(await catalog.getByText('Results', { exact: false }).count()).toBe(0)
        await search.fill('')
        await catalog.getByRole('button', { name: 'Search', exact: true }).click()
        await registryRow.getByRole('heading', { name: 'Registry reviewer', exact: true }).waitFor()
        await registryRow.getByRole('button', { name: 'Review configuration', exact: true }).click()
        const save = manager.getByRole('button', { name: 'Save', exact: true })
        expect(await save.isDisabled()).toBe(true)
        expect(await manager.getByRole('alert').count()).toBe(1)
        const requiredHeader = manager.getByLabel('Headers Value 1', { exact: true })
        expect(await requiredHeader.getAttribute('type')).toBe('text')
        expect(await requiredHeader.getAttribute('aria-invalid')).toBe('true')
        await requiredHeader.fill('catalog-fixture-key')
        expect(await requiredHeader.getAttribute('type')).toBe('password')
        expect(await save.isEnabled()).toBe(true)
        await save.click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).servers.length).toBe(3)
        expect((await scaffold.ctx.atlasResources.catalog()).servers.every(value => !value.enabled)).toBe(true)
        expect((await scaffold.ctx.atlasResources.catalog()).statuses.every(value => value.check === null)).toBe(true)
        await manager.getByRole('button', { name: 'Back', exact: true }).click()

        await panel.getByRole('button', { name: 'Skills', exact: true }).click()
        const skills = panel.locator('[data-skill-manager]')
        await skills.getByRole('button', { name: 'Discover', exact: true }).click()
        const market = page.getByRole('dialog', { name: 'Discover Skills', exact: true })
        await market.getByRole('heading', { name: 'Market reviewer', exact: true }).waitFor()
        await market.getByRole('heading', { name: 'official-example', exact: true }).waitFor()
        const skillSearch = market.getByRole('textbox', { name: 'Search the catalog', exact: true })
        const githubReads = requests.filter(request => request.includes('/contents/')).length
        await skillSearch.fill('official')
        await market.getByRole('button', { name: 'Search', exact: true }).click()
        await market.getByText('“official”', { exact: false }).waitFor()
        expect(await market.getByRole('heading', { name: 'Market reviewer', exact: true }).count()).toBe(0)
        expect(await market.getByRole('heading', { name: 'official-example', exact: true }).count()).toBe(1)
        expect(requests.filter(request => request.includes('/contents/'))).toHaveLength(githubReads)
        await skillSearch.fill('missing')
        await market.getByRole('button', { name: 'Search', exact: true }).click()
        await market.getByText('No matching entries', { exact: true }).waitFor()
        expect(await market.getByText('Results', { exact: false }).count()).toBe(0)
        await skillSearch.fill('  review  ')
        await market.getByRole('button', { name: 'Search', exact: true }).click()
        await market.getByText('“review”', { exact: false }).waitFor()
        expect(requests.some(request => new URL(request, url).searchParams.get('q') === 'review')).toBe(true)
        if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'skill-market.png'), fullPage: true, animations: 'disabled' })
        const reviewSkill = () => market.locator('article').filter({ has: page.getByRole('heading', { name: 'Market reviewer', exact: true }) })
          .getByRole('button', { name: 'Review Skill import', exact: true }).click()
        const staged = async () => (await readdir(join(directory, 'managed'))).filter(name => name.startsWith('.import-'))
        const preview = page.getByRole('dialog', { name: 'Review Skill import', exact: true })
        await reviewSkill()
        await preview.getByRole('heading', { name: 'market-review', exact: true }).waitFor()
        expect(await staged()).toHaveLength(1)
        await preview.getByRole('button', { name: 'Back to results', exact: true }).click()
        await expect.poll(staged).toEqual([])
        await reviewSkill()
        await preview.getByRole('heading', { name: 'market-review', exact: true }).waitFor()
        await preview.getByRole('button', { name: 'Close', exact: true }).click()
        await expect.poll(staged).toEqual([])
        expect((await scaffold.ctx.atlasResources.catalog()).skills.some(value => value.name === 'market-review')).toBe(false)
        await skills.getByRole('button', { name: 'Discover', exact: true }).click()
        await reviewSkill()
        await preview.getByRole('heading', { name: 'market-review', exact: true }).waitFor()
        await preview.getByText('Package files', { exact: false }).click()
        await preview.getByText('references/guide.md', { exact: true }).waitFor()
        expect((await scaffold.ctx.atlasResources.catalog()).skills.some(value => value.name === 'market-review')).toBe(false)
        expect(requests.filter(request => request.startsWith('/api/v1/download'))).toEqual(Array(3).fill('/api/v1/download?slug=market-review&version=1.2.0'))
        await page.setViewportSize({ width: 390, height: 960 })
        const titleRect = await skills.getByRole('heading', { name: 'Skills', exact: true, level: 1 }).boundingBox()
        expect(titleRect!.height).toBeLessThanOrEqual(32)
        const confirm = preview.getByRole('button', { name: 'Import managed copy', exact: true })
        const confirmRect = await confirm.boundingBox()
        expect(confirmRect!.x + confirmRect!.width).toBeLessThanOrEqual(390)
        expect(confirmRect!.y + confirmRect!.height).toBeLessThanOrEqual(960)
        if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'skill-market-review-390.png'), fullPage: true, animations: 'disabled' })
        await confirm.click(); await preview.waitFor({ state: 'hidden' })
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).skills.some(value => value.name === 'market-review')).toBe(true)
        const saved = (await scaffold.ctx.atlasResources.catalog()).skills.find(value => value.name === 'market-review')!
        expect(saved.managed).toBe(true)
        expect(await readFile(join(dirname(saved.path), 'references', 'guide.md'), 'utf8')).toBe('# Package reference\n')
        expect(requests.filter(request => request.startsWith('/api/v1/download'))).toHaveLength(3)
        expect((await readdir(dirname(dirname(saved.path)))).filter(name => name.startsWith('.market-') || name.startsWith('.import-'))).toEqual([])
        await page.setViewportSize({ width: 1440, height: 960 })
        await skills.getByRole('button', { name: 'Discover', exact: true }).click()
        await reviewSkill()
        await preview.getByText('A managed Skill with this name already exists.', { exact: true }).waitFor()
        expect(await preview.getByRole('button', { name: 'Import managed copy', exact: true }).isDisabled()).toBe(true)
        await preview.getByRole('button', { name: 'Close', exact: true }).click()
        await expect.poll(staged).toEqual([])
        expect(await readFile(saved.path, 'utf8')).toBe(document)
        const row = skills.locator('[data-skill-name="market-review"]')
        await row.getByRole('button', { name: 'Delete', exact: true }).click()
        const deletion = page.getByRole('dialog', { name: 'Delete this Skill?', exact: true })
        await deletion.getByText('Moves the managed package to Recently deleted.', { exact: false }).waitFor()
        await deletion.getByRole('button', { name: 'Delete', exact: true }).click()
        await expect.poll(async () => (await scaffold.ctx.atlasResources.catalog()).skills.some(value => value.name === 'market-review')).toBe(false)
        const original = (await scaffold.ctx.atlasResources.trashedSkills())[0]!
        const conflicting = document.replace('Read all references first.', 'Current replacement instructions.')
        await scaffold.ctx.atlasResources.saveSkill({ name: 'market-review', document: conflicting, previous: null })
        await skills.getByRole('button', { name: 'Skill options', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Recently deleted', exact: true }).click()
        const trash = page.getByRole('dialog', { name: 'Recently deleted', exact: true })
        await trash.getByText('market-review', { exact: true }).waitFor()
        if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'skill-recently-deleted.png'), fullPage: true, animations: 'disabled' })
        const originalRow = trash.locator(`[data-skill-trash-id="${original.id}"]`)
        await originalRow.getByRole('button', { name: 'Restore', exact: true }).click()
        await page.getByRole('alert').filter({ hasText: 'A managed Skill with this name already exists.' }).waitFor()
        expect(await originalRow.count()).toBe(1)
        expect(await readFile(saved.path, 'utf8')).toBe(conflicting)
        await scaffold.ctx.atlasResources.deleteSkill({ name: 'market-review', previous: conflicting })
        await originalRow.getByRole('button', { name: 'Restore', exact: true }).click()
        await originalRow.waitFor({ state: 'hidden' })
        await expect.poll(async () => trash.locator('[data-skill-trash-id]').count()).toBe(1)
        expect(await trash.getByText('No deleted Skills', { exact: true }).count()).toBe(0)
        expect(await readFile(join(dirname(saved.path), 'references', 'guide.md'), 'utf8')).toBe('# Package reference\n')
        expect(await readFile(saved.path, 'utf8')).toBe(document)
        expect(await scaffold.ctx.atlasResources.trashedSkills()).toHaveLength(1)
        await trash.getByRole('button', { name: 'Close', exact: true }).click()
        await page.getByRole('button', { name: 'Settings', exact: true }).click()
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        await settings.getByRole('button', { name: 'General', exact: true }).click()
        await settings.getByRole('button', { name: 'Dark', exact: true }).click()
        await settings.getByRole('button', { name: 'Close', exact: true }).click()
        await skills.getByRole('button', { name: 'Discover', exact: true }).click()
        await market.getByRole('heading', { name: 'Market reviewer', exact: true }).waitFor()
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 960 })
          expect(await market.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
          if (evidence !== undefined) await page.screenshot({ path: join(evidence, `skill-market-dark-${width}.png`), fullPage: true, animations: 'disabled' })
        }
        await market.getByRole('button', { name: 'Close', exact: true }).click()
        const chinese = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 846, height: 960 } })
        const chineseConsole = watchConsole(chinese)
        await chinese.goto(scaffold.authenticatedUrl)
        await chinese.locator('[data-composer-input]').first().waitFor()
        await chinese.getByRole('button', { name: 'Agent 与工具', exact: true }).click()
        const chinesePanel = chinese.locator('[data-atlas-agents]')
        await chinesePanel.getByRole('button', { name: 'MCP 服务', exact: true }).click()
        await chinesePanel.locator('[data-mcp-manager]').getByRole('button', { name: '发现', exact: true }).click()
        await chinese.getByRole('dialog', { name: '发现 MCP 服务', exact: true }).getByRole('heading', { name: 'Registry reviewer', exact: true }).waitFor()
        if (evidence !== undefined) await chinese.screenshot({ path: join(evidence, 'mcp-discover-zh.png'), fullPage: true, animations: 'disabled' })
        expect(chineseConsole.pageErrors).toEqual([])
        expect(chineseConsole.warnings).toEqual([])
        expect(console.pageErrors).toEqual([])
        expect(console.warnings).toEqual([])

        const resources = scaffold.ctx.atlasResources
        const heldMarket = await resources.browseSkillMarket({ query: '' }, new AbortController().signal)
        await resources.previewMarketSkill(heldMarket.items.find(item => item.source === 'clawhub')!.id, new AbortController().signal)
        expect((await readdir(join(directory, 'managed'))).some(name => name.startsWith('.import-'))).toBe(true)
        const read = resources.browseMcpCatalog({ query: 'dispose-wait' }, new AbortController().signal)
        const rejected = expect(read).rejects.toThrow()
        await blocked.promise
        await scaffold.close(); stopped = true
        await rejected
        expect((await readdir(join(directory, 'managed'))).filter(name => name.startsWith('.import-') || name.startsWith('.market-'))).toEqual([])
      } finally { await browser.close() }
    } finally { if (!stopped) await scaffold.close() }
  } finally {
    if (server.listening) {
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) => { server.close((error) => { if (error !== undefined) reject(error); else resolve() }) })
    }
    await rm(directory, { recursive: true, force: true })
  }
})
