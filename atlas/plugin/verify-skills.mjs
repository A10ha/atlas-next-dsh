import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { strToU8, zipSync } = createRequire(new URL('../../apps/web/package.json', import.meta.url))('fflate')
const bundle = '@atlas-next/dsh-atlas'
const repositoryCommit = 'ae'.repeat(20)
const referencePath = 'references/example.txt'
const folderSkill = 'fixture-directory-skill'
const zipSkill = 'fixture-zip-skill'
const marketSkill = 'fixture-market-skill'
const officialSkill = 'fixture-official-skill'
const body = name => `---\nname: ${name}\ndescription: Review a synthetic evidence package.\n---\n\nRead the included reference.\n`
const archive = (name, reference) => zipSync({
  [`${name}/SKILL.md`]: strToU8(body(name)),
  [`${name}/${referencePath}`]: strToU8(reference),
})

/** 用独立安装的原版验证本地与市场 Skill、完整恢复和卸载清理。 */
export async function verifySkills({ browser, start, stop, cli, request, call, runDirectory, tarball, redact, acknowledgePreview }) {
  const downloads = []
  let marketReference = 'Reviewed version\n'
  const server = createServer((req, response) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const json = value => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    if (url.pathname === '/api/v1/skills' || url.pathname === '/api/v1/search') {
      const q = url.searchParams.get('q') ?? ''
      return json({ items: marketSkill.includes(q) ? [{ slug: marketSkill, displayName: 'Fixture market Skill', version: '1.2.0' }] : [] })
    }
    if (url.pathname === '/api/v1/download' && url.searchParams.get('slug') === marketSkill && url.searchParams.get('version') === '1.2.0') {
      downloads.push(req.url)
      return response.writeHead(200, { 'content-type': 'application/zip' }).end(archive(marketSkill, marketReference))
    }
    if (url.pathname === '/git/ref/heads/main') return json({ object: { sha: repositoryCommit } })
    if (url.pathname === '/contents/skills' && url.searchParams.get('ref') === repositoryCommit) {
      return json([{ type: 'dir', name: officialSkill, path: `skills/${officialSkill}` }])
    }
    if (url.pathname === `/git/trees/${repositoryCommit}` && url.searchParams.get('recursive') === '1') {
      return json({ tree: ['SKILL.md', referencePath].map(path => ({ type: 'blob', mode: '100644', path: `skills/${officialSkill}/${path}` })) })
    }
    const raw = `/${repositoryCommit}/skills/${officialSkill}/`
    if (url.pathname === raw + 'SKILL.md') return response.end(body(officialSkill))
    if (url.pathname === raw + referencePath) return response.end('Commit-pinned reference\n')
    response.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    const managed = join(runDirectory, 'managed-skills')
    const patch = join(runDirectory, 'skill-market.overlay.yml')
    await writeFile(patch, JSON.stringify([{ id: 'atlas-agents', config: { managedSkillDirectory: managed,
      discovery: { scanHome: runDirectory, clawhubUrl: origin, anthropicApiUrl: origin, githubRawUrl: origin } } }]), { flag: 'wx' })
    await start()
    await stop()
    const install = () => cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
    install()
    let host = await start(patch)
    const skill = (method, args = {}) => call(host, `atlasResources/${method}`, args)
    const failure = async (method, args, code) => {
      const result = await request(host, `atlasResources/${method}`, args)
      assert.equal(result.result?.error?.details?.code, code, JSON.stringify(result))
    }
    const stages = async () => (await readdir(managed)).filter(name => name.startsWith('.import-') || name.startsWith('.market-'))
    const visible = async name => (await skill('catalog')).skills.some(item => item.name === name && item.managed)
    const packagedReference = name => readFile(join(managed, name, referencePath), 'utf8')
    assert.equal((await request(host, 'atlasResources/browseSkillMarket', { request: { query: '' } }, false)).status, 401)

    const folder = join(runDirectory, 'external-skill')
    const reference = join(folder, referencePath)
    await mkdir(join(folder, 'references'), { recursive: true })
    await writeFile(join(folder, 'SKILL.md'), body(folderSkill))
    await writeFile(reference, 'First local version\n')
    const localPreview = await skill('previewSkillImport', { path: folder })
    assert.equal(localPreview.name, folderSkill)
    assert.equal(await visible(folderSkill), false)
    assert.deepEqual(await stages(), [])
    await writeFile(reference, 'Revised local version\n')
    await failure('importSkill', { path: folder, expectedFingerprint: localPreview.fingerprint }, 'conflict')
    assert.equal(await visible(folderSkill), false)
    const revised = await skill('previewSkillImport', { path: folder })
    assert.equal(await skill('importSkill', { path: folder, expectedFingerprint: revised.fingerprint }), folderSkill)
    await failure('importSkill', { path: folder, expectedFingerprint: revised.fingerprint }, 'skill-exists')
    assert.equal(await packagedReference(folderSkill), 'Revised local version\n')
    assert.equal(await readFile(reference, 'utf8'), 'Revised local version\n')

    const zip = join(runDirectory, 'fixture.zip')
    await writeFile(zip, archive(zipSkill, 'Local ZIP reference\n'))
    await acknowledgePreview(host)
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(15000)
    const browserErrors = []
    page.on('pageerror', error => browserErrors.push(redact(error.message)))
    await page.addInitScript(() => {
      const events = []
      window.atlasSkillProbe = events
      addEventListener('click', event => {
        const target = event.target instanceof Element ? event.target.closest('button') : null
        events.push({ click: target?.textContent?.trim() ?? event.target?.className })
      }, true)
      let previous = ''
      new MutationObserver(() => {
        const state = [Boolean(document.querySelector('[data-skill-manager]')),
          ...[...document.querySelectorAll('[role="dialog"]')].map(dialog => dialog.getAttribute('aria-label'))].join(':')
        if (state !== previous) { previous = state; events.push({ state }) }
      }).observe(document, { childList: true, subtree: true })
    })
    try {
      await page.addLocatorHandler(page.getByRole('dialog', { name: 'Preview Notice', exact: true }), dialog =>
        dialog.getByRole('button', { name: 'Continue', exact: true }).click())
      await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }), dialog =>
        dialog.getByRole('button', { name: 'Close', exact: true }).first().click())
      await page.goto(host.launchUrl)
      await page.getByRole('navigation', { name: 'Global panels', exact: true }).getByRole('button', { name: 'Agents and tools', exact: true }).click()
      const panel = page.locator('[data-atlas-agents]')
      await panel.getByRole('button', { name: 'Skills', exact: true }).click()
      await panel.locator(`[data-skill-name="${folderSkill}"]`).waitFor()
      await panel.getByRole('button', { name: 'Import Skill', exact: true }).click()
      const importer = page.getByRole('dialog', { name: 'Review Skill import', exact: true })
      await importer.getByRole('textbox', { name: 'Source folder or ZIP path', exact: true }).fill(zip)
      await importer.getByRole('button', { name: 'Preview import', exact: true }).click()
      await importer.getByRole('heading', { name: zipSkill, exact: true }).waitFor()
      assert.equal(await visible(zipSkill), false)
      await importer.getByRole('button', { name: 'Import managed copy', exact: true }).click()
      await importer.waitFor({ state: 'hidden' })
      await panel.locator(`[data-skill-name="${zipSkill}"]`).waitFor()
      assert.equal(await packagedReference(zipSkill), 'Local ZIP reference\n')
    } catch (error) {
      const events = await page.evaluate(() => window.atlasSkillProbe)
      throw new Error(redact(JSON.stringify({ events, browserErrors }) + '\n' + await page.locator('body').ariaSnapshot()), { cause: error })
    } finally { await page.close() }

    const market = await skill('browseSkillMarket', { request: { query: '' } })
    const claw = market.items.find(item => item.name === marketSkill && item.source === 'clawhub')
    const official = market.items.find(item => item.name === officialSkill && item.source === 'anthropic')
    assert.ok(claw && official)
    const cancelled = await skill('previewMarketSkill', { id: claw.id })
    assert.equal((await stages()).length, 1)
    await skill('releaseMarketSkill', { id: cancelled.id })
    assert.deepEqual(await stages(), [])
    const confirm = (preview, fingerprint = preview.preview.fingerprint) => ({ request: { id: preview.id, fingerprint } })
    await failure('importMarketSkill', confirm(cancelled), 'catalog-expired')
    const held = await skill('previewMarketSkill', { id: claw.id })
    assert.ok(held.preview.files.some(file => file.path === referencePath))
    await failure('importMarketSkill', confirm(held, 'changed'), 'conflict')
    assert.equal(await visible(marketSkill), false)
    marketReference = 'Unreviewed replacement bytes\n'
    assert.equal(await skill('importMarketSkill', confirm(held)), marketSkill)
    assert.equal(downloads.length, 2)
    assert.equal(await packagedReference(marketSkill), 'Reviewed version\n')
    const pinned = await skill('previewMarketSkill', { id: official.id })
    assert.match(pinned.sourceUrl, new RegExp(repositoryCommit, 'u'))
    assert.equal(await skill('importMarketSkill', confirm(pinned)), officialSkill)
    assert.equal(await packagedReference(officialSkill), 'Commit-pinned reference\n')
    const deleteMarket = previous => skill('deleteSkill', { request: { name: marketSkill, previous } })
    await deleteMarket(body(marketSkill))
    const original = (await skill('trashedSkills')).find(row => row.name === marketSkill)
    assert.ok(original)
    const replacement = body(marketSkill) + '\nReplacement copy.\n'
    await skill('saveSkill', { request: { name: marketSkill, document: replacement, previous: null } })
    await failure('restoreSkill', { id: original.id }, 'skill-exists')
    assert.equal(await readFile(join(managed, marketSkill, 'SKILL.md'), 'utf8'), replacement)
    await deleteMarket(replacement)
    assert.equal(await skill('restoreSkill', { id: original.id }), marketSkill)
    assert.equal(await packagedReference(marketSkill), 'Reviewed version\n')

    await skill('previewMarketSkill', { id: claw.id })
    assert.equal((await stages()).length, 1)
    assert.equal((await call(host, 'pluginManager/removeBundle', { name: bundle })).application, 'applied')
    assert.deepEqual(await stages(), [])
    assert.equal((await request(host, 'atlasResources/catalog')).result?.error?.code, 'gateway/definition-unavailable')
    await stop()
    install()
    host = await start(patch)
    for (const name of [folderSkill, zipSkill, marketSkill, officialSkill]) assert.equal(await visible(name), true, name)
    assert.equal(await packagedReference(marketSkill), 'Reviewed version\n')
    console.log(JSON.stringify({ stockSkillManagement: true, anonymousRejected: true, directoryFingerprintConflict: true,
      browserZipImport: true, zipMarketPreviewPinned: true, commitPinnedMarketImport: true, cancelReleasedStage: true,
      trashCollisionPreserved: true, completePackageRestored: true, hotRemovalReleasedStage: true, coldReinstallReadBack: true }))
  } finally {
    await stop()
    await new Promise((resolve, reject) => server.close(error => { if (error) reject(error); else resolve() }))
  }
}
