/** 通过本地注册表验证插件卡片更新、确认和 HMR 应用。 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it, vi } from 'vitest'
import type {} from '@deepseek-ai/dsh-atlas-agents'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import { launchWebScaffold } from './scaffold.ts'
import { revealNavigationDrawer, ZH_BROWSER_LOCALE } from './support.ts'

const name = 'e2e-quick-update'
const previous = '1.0.0'
const target = '1.1.0'

it('applies a registry update from Discover after previewing it on its Installed card in Atlas', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-plugin-quick-update-'))
  const versions = new Map<string, { manifest: object; tarball: Buffer }>()
  let origin = ''
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')
    if (request.url === '/index.json') {
      response.end(JSON.stringify({
        format: 1, title: 'Update fixture', plugins: [{
          name, versions: [{ version: target, publishTimestamp: 1770000000, source: { type: 'npm', registry: origin } }],
        }],
      }))
      return
    }
    if (request.url === `/${name}`) {
      response.end(JSON.stringify({
        name, 'dist-tags': { latest: target },
        time: { [previous]: '2026-01-01T00:00:00.000Z', [target]: '2026-02-01T00:00:00.000Z' },
        versions: Object.fromEntries([...versions].map(([version, value]) => [version, {
          ...value.manifest,
          dist: { tarball: `${origin}/${version}.tgz`, integrity: `sha512-${createHash('sha512').update(value.tarball).digest('base64')}` },
        }])),
      }))
      return
    }
    const tarball = versions.get((request.url ?? '').slice(1, -4))?.tarball
    if (!request.url?.endsWith('.tgz') || tarball === undefined) { response.writeHead(404).end(); return }
    response.setHeader('Content-Type', 'application/octet-stream')
    response.end(tarball)
  })
  try {
    const trace = join(root, 'active.log')
    for (const version of [previous, target]) {
      const directory = join(root, version, 'package')
      await mkdir(directory, { recursive: true })
      const manifest = { name, version, type: 'module', main: 'index.mjs', dsh: { bundle: { patch: 'bundle.yml' } } }
      await writeFile(join(directory, 'package.json'), JSON.stringify(manifest))
      await writeFile(join(directory, 'bundle.yml'), `- insert:\n    - id: ${name}\n      name: ${name}\n`)
      await writeFile(join(directory, 'index.mjs'), `
import { appendFileSync } from 'node:fs'
export function apply() { appendFileSync(${JSON.stringify(trace)}, ${JSON.stringify(version + '\n')}) }
`)
      const file = join(root, `${version}.tgz`)
      execFileSync('tar', ['-czf', file, '-C', join(directory, '..'), 'package'])
      versions.set(version, { manifest, tarball: await readFile(file) })
    }
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    if (address === null || typeof address === 'string') throw Error('本地注册表没有监听地址')
    origin = `http://127.0.0.1:${address.port}`
    const overlay = join(root, 'overlay.yml')
    await writeFile(overlay, JSON.stringify([
      { id: 'plugin-manager', config: { registry: origin, fallbackRegistries: [] } },
      { id: 'plugin-market', config: { indexes: [`${origin}/index.json`] } },
      { id: 'atlas-agents', config: { managedSkillDirectory: join(root, 'skills'), discovery: { scanHome: root } } },
    ]))
    const scaffold = await launchWebScaffold({
      harnessHome: join(root, 'home'), extraOverlayPath: overlay, deepSeekMissingCredential: true,
      profile: {
        packages: [], bundles: ['@deepseek-ai/dsh-atlas-app'],
        packageManager: { command: 'pnpm', args: [], env: { pnpm_config_store_dir: join(root, 'store'), pnpm_config_cache_dir: join(root, 'cache') } },
      },
    })
    try {
      const installed = await scaffold.ctx.pluginManager.installBundle(`${name}@${previous}`, { saveExact: true, registry: origin, enabled: true })
      expect(installed, JSON.stringify(installed)).toMatchObject({ application: 'applied', version: previous })
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 650 }, locale: ZH_BROWSER_LOCALE })
        page.setDefaultTimeout(15_000)
        await page.goto(scaffold.authenticatedUrl)
        await revealNavigationDrawer(page, 'zh')
        const release = Promise.withResolvers<undefined>()
        const catalog = scaffold.ctx.atlasRoles.catalog.bind(scaffold.ctx.atlasRoles)
        const delayedRoles = vi.spyOn(scaffold.ctx.atlasRoles, 'catalog').mockImplementation(async (cwd) => {
          await release.promise
          return catalog(cwd)
        })
        const installedCard = page.locator(`[data-plugin-package="${name}"]`)
        try {
          const navigation = page.getByRole('navigation', { name: '全局面板', exact: true })
          await navigation.getByRole('button', { name: 'Agent 与工具', exact: true }).click()
          expect(await navigation.getByRole('button', { name: '插件', exact: true }).count()).toBe(0)
          await expect.poll(() => delayedRoles.mock.calls.length).toBeGreaterThan(0)
          await page.locator('[data-atlas-agents]').getByRole('button', { name: '工具与插件', exact: true }).click()
          try {
            await installedCard.waitFor({ timeout: 20_000 })
          } catch (error) {
            const panel = await page.locator('[data-atlas-agents]').ariaSnapshot({ timeout: 3_000 })
            throw new Error(`角色目录仍在加载时插件卡片未显示\n${panel}`, { cause: error })
          }
        } finally {
          release.resolve(undefined)
          delayedRoles.mockRestore()
        }
        const body = page.locator('[data-plugin-body]')
        await body.evaluate((element) => { element.scrollTop = element.scrollHeight })
        expect(await body.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
        const bar = body.locator('[data-plugin-bar][data-natural][data-compact]')
        await bar.waitFor({ state: 'attached' })
        expect(await bar.evaluate(element => getComputedStyle(element, '::after').content)).toBe('none')
        const dialog = page.getByRole('dialog', { name: `更新 ${name}` })
        const marketCard = page.locator(`[data-market-entry="${name}"]`)
        const updateButton = { name: `更新 ${name}`, exact: true }
        await installedCard.getByRole('button', updateButton).click()
        const installedConfirmation = await dialog.ariaSnapshot()
        await dialog.getByRole('button', { name: '取消', exact: true }).click()
        expect(await readFile(trace, 'utf8')).toBe(`${previous}\n`)
        await page.getByRole('tab', { name: '发现', exact: true }).click()
        await marketCard.getByRole('button', updateButton).click()
        expect(await dialog.ariaSnapshot()).toEqual(installedConfirmation)
        await dialog.getByRole('button', { name: '更新', exact: true }).click()
        await dialog.locator('[data-plugin-update="done"]').waitFor({ timeout: 60_000 })
        expect(await dialog.ariaSnapshot()).toContain(`已更新到 ${target}`)
        expect(await readFile(trace, 'utf8')).toBe(`${previous}\n${target}\n`)
        const bundles = await scaffold.ctx.pluginManager.listBundles()
        expect(bundles.find(item => item.name === name)).toMatchObject({ version: target, enabled: true })
        await dialog.getByRole('button', { name: '完成', exact: true }).click()
        await marketCard.getByRole('button', { name: `在已安装中查看 ${name}`, exact: true }).waitFor()
        await page.getByRole('tab', { name: '已安装', exact: true }).click()
        await installedCard.getByRole('button', { name: `查看 ${name}`, exact: true }).waitFor()
        expect(await installedCard.getByRole('button', updateButton).count()).toBe(0)
      } finally { await browser.close() }
    } finally { await scaffold.close() }
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
