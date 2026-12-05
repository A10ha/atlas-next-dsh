import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, posix } from 'node:path'
import { t as list } from 'tar'

const name = '@atlas-next/dsh-atlas'
const unavailableVersion = '0.1.0-alpha.900'
const incompatibleVersion = '0.1.0-alpha.901'
const interruptedVersion = '0.1.0-alpha.902'
const noteTitle = 'Fixture note from before the Atlas update'
const factText = 'The registry fixture keeps its versioned notes and facts.'

async function readPackage(file) {
  const files = new Set()
  const documents = new Map([['package/package.json', ''], ['package/README.md', ''], ['package/README.zh.md', '']])
  await list({ file, onReadEntry(entry) {
    files.add(entry.path)
    if (documents.has(entry.path)) {
      const chunks = []
      entry.on('data', chunk => { chunks.push(chunk) })
      entry.on('end', () => { documents.set(entry.path, Buffer.concat(chunks).toString('utf8')) })
    }
  } })
  const info = JSON.parse(documents.get('package/package.json'))
  assert.equal(info.name, name)
  const bytes = await readFile(file)
  return { info, files, documents, bytes, integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
    shasum: createHash('sha1').update(bytes).digest('hex') }
}

/** 对照实际 tarball，确保安装入口和随包说明可从交付物读取。 */
function checkPackedBundle({ info, files, documents }) {
  assert.equal(info.dsh.client.platform, 'web')
  const exports = Object.values(info.exports).flatMap(target => typeof target === 'string' ? [target] : Object.values(target))
  const required = [info.dsh.bundle.patch, './LICENSE', './README.md', './README.zh.md', './locale/en.json', './locale/zh.json',
    './THIRD-PARTY-NOTICES.txt', ...exports.filter(target => !target.includes('*'))]
  for (const target of required) {
    assert.ok(files.has(posix.join('package', target)), `Missing packed file: ${target}`)
  }
  for (const name of ['package/README.md', 'package/README.zh.md']) {
    for (const [, target] of documents.get(name).matchAll(/\]\(([^\s)]+)\)/gu)) {
      if (target.startsWith('#') || /^[a-z][a-z\d+.-]*:/iu.test(target)) continue
      const path = posix.join(posix.dirname(name), target.split('#')[0])
      assert.ok(files.has(path), `${name} links to a file outside the package: ${target}`)
    }
  }
}

async function withPreviewRegistry(tarball, other, run) {
  const [matching, incompatible] = await Promise.all([readPackage(tarball), readPackage(other)])
  const artifacts = [matching, incompatible]
  const versionsByHost = { '0.2.2-rc.5': 'alpha', '0.2.3-alpha.3': 'alpha-dsh23' }
  const downloads = new Set()
  const paths = new Map()
  const tags = {}
  const versions = {}
  const time = {}
  let index
  let indexReads = 0
  let metadataReads = 0
  let origin
  for (const artifact of artifacts) {
    checkPackedBundle(artifact)
    const { version, engines, publishConfig } = artifact.info
    assert.notEqual(artifact.info.private, true)
    assert.equal(publishConfig.access, 'public')
    assert.equal(publishConfig.tag, versionsByHost[engines.dsh])
    assert.ok(publishConfig.tag && !tags[publishConfig.tag])
    const path = '/atlas-packages/' + version + '.tgz'
    assert.ok(version && !paths.has(path))
    tags[publishConfig.tag] = version
    paths.set(path, artifact)
    time[version] = '2026-12-05T00:00:00.000Z'
  }
  const server = createServer((req, res) => {
    const path = new URL(req.url, origin).pathname
    const artifact = paths.get(path)
    if (artifact) {
      downloads.add(artifact.info.version)
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': artifact.bytes.length }).end(artifact.bytes)
      return
    }
    if (path === '/index.json' && index !== undefined) {
      indexReads++
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(index)
      return
    }
    if (decodeURIComponent(path) !== '/' + name) {
      // Discover 指定的注册表也用于解析依赖，测试注册表将公共依赖交给 npm。
      if (index !== undefined && (req.method === 'GET' || req.method === 'HEAD')) {
        res.writeHead(307, { location: 'https://registry.npmjs.org' + path }).end()
      } else res.writeHead(404).end()
      return
    }
    metadataReads++
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({
      name, versions, time, 'dist-tags': tags,
    }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  try {
    for (const [path, { info, integrity, shasum }] of paths) {
      versions[info.version] = { ...info, dist: { integrity, shasum, tarball: origin + path } }
    }
    await run({ matching, incompatible, origin, downloads, serveIndex: contents => { index = contents },
      indexReads: () => indexReads, metadataReads: () => metadataReads })
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
}

/** 验证下载预构建包、拒绝错配宿主和保留原生数据的完整流程。 */
export async function verifyRegistryTarball({ start, stop, runCli, request, call, configureRegistry, profileDirectory, workspace, tarball, other }) {
  await withPreviewRegistry(tarball, other, async ({ matching, incompatible, origin, downloads, metadataReads }) => {
    await configureRegistry()
    const specOf = artifact => `${origin}/atlas-packages/${artifact.info.version}.tgz`
    const available = async host => (await call(host, 'pluginManager/listBundles')).find(row => row.name === name)
    let host = await start()
    const manifest = () => readFile(join(profileDirectory, 'package.json'), 'utf8')
    const previousManifest = await manifest()
    const { sessionId } = await call(host, 'session/create', { request: { cwd: workspace } })
    const title = 'Native session before URL installation'
    await call(host, 'session/rename', { request: { sessionId, title } })

    const failed = await call(host, 'pluginManager/installBundle', { spec: specOf(incompatible) }, 150000)
    assert.equal(failed.application, 'failed', JSON.stringify(failed))
    assert.equal(failed.error?.code, 'incompatible-version', JSON.stringify(failed))
    assert.ok(downloads.has(incompatible.info.version))
    assert.equal(await available(host), undefined)
    assert.equal(await manifest(), previousManifest)
    const absent = await request(host, 'atlasWorkbench/catalog')
    assert.ok(absent.status === 404 || absent.result?.error?.code === 'gateway/definition-unavailable', JSON.stringify(absent))

    await stop()
    await runCli('plugin', '--profile', 'web', 'add', specOf(matching))
    assert.ok(downloads.has(matching.info.version))
    assert.equal(JSON.parse(await manifest()).dependencies[name], specOf(matching))
    host = await start()
    assert.equal((await available(host))?.version, matching.info.version)
    assert.ok(Array.isArray((await call(host, 'atlasWorkbench/catalog')).notes))
    const removed = await call(host, 'pluginManager/removeBundle', { name }, 150000)
    assert.equal(removed.application, 'applied', JSON.stringify(removed))
    assert.equal(await available(host), undefined)
    assert.equal((await request(host, 'atlasWorkbench/catalog')).result?.error?.code, 'gateway/definition-unavailable')

    await stop()
    host = await start()
    assert.equal(await available(host), undefined)
    assert.deepEqual(JSON.parse(await manifest()).dependencies ?? {}, JSON.parse(previousManifest).dependencies ?? {})
    const history = await call(host, 'session/events', { request: { address: { kind: 'session', sessionId }, maxMessages: 30 } })
    assert.ok(JSON.stringify(history).includes(title))
    assert.equal(metadataReads(), 0)
    console.log(JSON.stringify({ host: matching.info.engines.dsh, installedVersion: matching.info.version,
      incompatibleTarballRejectedAfterDownload: true, profileManifestRestored: true, matchingUrlInstalled: true,
      coldRpcAvailable: true, removed: removed.application, coldNativeHistoryPreserved: true,
      fixtureRegistryMetadataReads: metadataReads() }, null, 2))
  })
}

/** 在同一个包的两个发行标签同时存在时验证原版按标签安装。 */
export async function verifyRegistryTags({ start, stop, runCli, request, call, configureRegistry, workspace, tarball, other }) {
  await withPreviewRegistry(tarball, other, async ({ matching, incompatible, origin, downloads }) => {
    await configureRegistry(origin)
    let host = await start()
    const installed = async () => (await call(host, 'pluginManager/listBundles')).find(row => row.name === name)
    const { sessionId } = await call(host, 'session/create', { request: { cwd: workspace } })
    const title = 'Native session before Atlas tag selection'
    await call(host, 'session/rename', { request: { sessionId, title } })
    const failed = await call(host, 'pluginManager/installBundle', { spec: name + '@' + incompatible.info.publishConfig.tag }, 150000)
    assert.equal(failed.application, 'failed', JSON.stringify(failed))
    assert.equal(failed.error?.code, 'incompatible-version', JSON.stringify(failed))
    assert.equal(await installed(), undefined)
    const inactive = await request(host, 'atlasWorkbench/catalog')
    assert.ok(inactive.status === 404 || inactive.result?.error?.code === 'gateway/definition-unavailable', JSON.stringify(inactive))
    await stop()
    await runCli('plugin', '--profile', 'web', 'add', name + '@' + matching.info.publishConfig.tag)
    assert.ok(downloads.has(matching.info.version))
    host = await start()
    assert.equal((await installed())?.version, matching.info.version)
    assert.ok(Array.isArray((await call(host, 'atlasWorkbench/catalog')).notes))
    const removed = await call(host, 'pluginManager/removeBundle', { name }, 150000)
    assert.equal(removed.application, 'applied', JSON.stringify(removed))
    assert.equal(await installed(), undefined)
    assert.equal((await request(host, 'atlasWorkbench/catalog')).result?.error?.code, 'gateway/definition-unavailable')
    const history = await call(host, 'session/events', { request: { address: { kind: 'session', sessionId }, maxMessages: 30 } })
    assert.ok(JSON.stringify(history).includes(title))
    console.log(JSON.stringify({ host: matching.info.engines.dsh, installedTag: matching.info.publishConfig.tag,
      installedVersion: matching.info.version, incompatibleTagRefused: incompatible.info.publishConfig.tag,
      coldRpcAvailable: true, removalReleasedRpc: true, nativeHistoryPreserved: true }, null, 2))
  })
}

/** 从真实候选包生成索引，再用原版发现页按兼容版本安装。 */
export async function verifyRegistryMarket({ start, stop, request, call, configureRegistry, workspace, tarball, other,
  browser, acknowledgePreview, generateIndex, setScopedRegistry }) {
  await withPreviewRegistry(tarball, other, async ({ matching, incompatible, origin, downloads, serveIndex, indexReads }) => {
    const index = await generateIndex(origin)
    const { format, plugins } = JSON.parse(index)
    const keyword = 'knowledge-base'
    assert.equal(format, 1)
    assert.equal(plugins.length, 1)
    const [plugin] = plugins
    assert.equal(plugin.name, name)
    assert.deepEqual(plugin.title, { en: 'Atlas', zh: 'Atlas' })
    assert.ok(plugin.description.en.includes('trusted memory'))
    assert.ok(plugin.description.zh.includes('可信记忆'))
    assert.ok(plugin.icon?.startsWith('data:image/svg+xml'))
    assert.ok(plugin.metadata.keywords.includes(keyword))
    assert.ok(!JSON.stringify({ ...plugin, metadata: undefined }).includes(keyword))
    assert.equal(plugin.versions.length, 2)
    for (const { info } of [matching, incompatible]) {
      const entry = plugin.versions.find(row => row.version === info.version)
      assert.equal(entry?.engines.dsh, info.engines.dsh)
      assert.equal(entry.publishTimestamp, Date.parse('2026-12-05T00:00:00.000Z') / 1000)
      assert.equal(entry.source.type, 'npm')
      assert.equal(new URL(entry.source.registry).origin, origin)
    }
    serveIndex(index)
    downloads.clear()
    await configureRegistry()
    let host = await start()
    await acknowledgePreview(host)
    const installed = async () => (await call(host, 'pluginManager/listBundles')).find(row => row.name === name)
    const { sessionId } = await call(host, 'session/create', { request: { cwd: workspace } })
    const title = 'Native session before Discover installed Atlas'
    await call(host, 'session/rename', { request: { sessionId, title } })
    const market = '@deepseek-ai/dsh-experimental-plugin-market-bundle'
    const enabled = await call(host, 'pluginManager/setBundleEnabled', { name: market, enabled: true })
    assert.ok(['applied', 'restart-required'].includes(enabled.application), JSON.stringify(enabled))
    await stop()
    host = await start()
    const initialEndpoint = await request(host, 'atlasWorkbench/catalog')
    assert.ok(initialEndpoint.status === 404 || initialEndpoint.result?.error?.code === 'gateway/definition-unavailable')
    assert.equal(await installed(), undefined)

    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1440, height: 900 } })
    try {
      const page = await context.newPage()
      await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }), dialog =>
        dialog.getByRole('button', { name: 'Close', exact: true }).click())
      await page.goto(host.launchUrl, { waitUntil: 'load' })
      await page.getByRole('button', { name: 'Plugins', exact: true }).click()
      await page.getByRole('tab', { name: 'Discover', exact: true }).click()
      await page.getByRole('button', { name: 'Add index source', exact: true }).click()
      const sources = page.getByRole('dialog', { name: 'Index sources', exact: true })
      const indexUrl = origin + '/index.json'
      await sources.getByPlaceholder('https://example.com/index.json', { exact: true }).fill(indexUrl)
      await sources.getByRole('button', { name: 'Add', exact: true }).click()
      await sources.getByText(indexUrl, { exact: true }).waitFor()
      await sources.getByRole('button', { name: 'Close', exact: true }).click()
      await sources.waitFor({ state: 'hidden' })
      const search = page.getByRole('searchbox', { name: 'Search plugins' })
      const install = page.getByRole('button', { name: 'Install Atlas', exact: true })
      await search.fill('atlas-fixture-does-not-match')
      await install.waitFor({ state: 'hidden' })
      await page.getByText('No plugins match.', { exact: true }).waitFor()
      await search.fill(keyword)
      await install.click()

      const confirmation = page.getByRole('dialog', { name: 'Install "Atlas"?', exact: true })
      await confirmation.getByText(matching.info.version, { exact: true }).waitFor()
      await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click()
      await confirmation.waitFor({ state: 'hidden' })
      assert.equal(await installed(), undefined)
      assert.equal(downloads.size, 0)

      await install.click()
      await confirmation.getByText(matching.info.version, { exact: true }).waitFor()
      const [installation] = await Promise.all([
        page.waitForResponse(res => new URL(res.url()).pathname === '/api/pluginManager/installBundle', { timeout: 150000 }),
        confirmation.getByRole('button', { name: 'Install', exact: true }).click(),
      ])
      assert.equal(installation.request().postDataJSON().payload.args.spec, name + '@' + matching.info.version)
      const { result } = await installation.json()
      assert.equal(result?.value?.application, 'applied', JSON.stringify(result))
      await page.locator('[data-install-phase="done"]').waitFor()
      assert.equal((await installed())?.version, matching.info.version)
      assert.equal((await installed())?.enabled, false)
      assert.deepEqual([...downloads], [matching.info.version])
      assert.ok(indexReads() > 0)

      const [activation] = await Promise.all([
        page.waitForResponse(res => new URL(res.url()).pathname === '/api/pluginManager/setBundleEnabled', { timeout: 150000 }),
        page.getByRole('button', { name: 'Enable now', exact: true }).click(),
      ])
      const applied = (await activation.json()).result?.value
      assert.ok(['applied', 'restart-required'].includes(applied?.application), JSON.stringify(applied))
      assert.equal((await installed())?.enabled, true)
    } finally {
      await context.close()
    }

    await stop()
    host = await start()
    assert.equal((await installed())?.version, matching.info.version)
    assert.ok(Array.isArray((await call(host, 'atlasWorkbench/catalog')).notes))
    let removed = await call(host, 'pluginManager/removeBundle', { name }, 150000)
    const coldRemovalNeededScopedRegistry = removed.application === 'failed'
    if (process.env.ATLAS_PHASE_EXPECT_PERSISTED_REGISTRY === '1') {
      assert.equal(removed.application, 'applied', JSON.stringify(removed))
    }
    if (coldRemovalNeededScopedRegistry) {
      assert.equal(removed.packageResult?.kind, 'not-found', JSON.stringify(removed))
      assert.match(removed.packageResult.output, /GET https:\/\/registry\.npmjs\.org\/@atlas-next%2fdsh-atlas: Not Found/iu)
      assert.equal((await installed())?.enabled, false)
      assert.equal((await request(host, 'atlasWorkbench/catalog')).result?.error?.code, 'gateway/definition-unavailable')
      // 重启后的卸载按配置档的注册表路由解析锁文件，补上测试包的 scope 后重试。
      await setScopedRegistry(origin)
      removed = await call(host, 'pluginManager/removeBundle', { name }, 150000)
    }
    assert.equal(removed.application, 'applied', JSON.stringify(removed))
    assert.equal(await installed(), undefined)
    assert.equal((await request(host, 'atlasWorkbench/catalog')).result?.error?.code, 'gateway/definition-unavailable')
    const history = await call(host, 'session/events', { request: { address: { kind: 'session', sessionId }, maxMessages: 30 } })
    assert.ok(JSON.stringify(history).includes(title))
    console.log(JSON.stringify({ host: matching.info.engines.dsh, installedVersion: matching.info.version,
      otherCandidate: incompatible.info.version, keyword, cancelledBeforeDownload: true, sourceRead: true,
      coldRpcAvailable: true, coldRemovalNeededScopedRegistry, hotRemovalReleasedRpc: true, nativeHistoryPreserved: true }, null, 2))
  })
}

/** 由原版插件管理器验证按包名安装、升级、取消、回退和领域数据读回。 */
export async function verifyRegistry({ start, stop, request, call, configureRegistry, workspace, tarball, previous, previewOnly }) {
  const [before, after] = await Promise.all([readPackage(previous), readPackage(tarball)])
  assert.notEqual(before.info.version, after.info.version)
  checkPackedBundle(after)
  const previewTag = after.info.publishConfig?.tag ?? 'alpha'
  const downloads = []
  const packages = new Map([[before.info.version, before], [after.info.version, after]])
  const tarballPath = version => '/atlas-packages/dsh-atlas-' + version + '.tgz'
  const routes = new Map([before.info.version, after.info.version, unavailableVersion, incompatibleVersion, interruptedVersion]
    .map(version => [tarballPath(version), version]))
  const downloading = Promise.withResolvers()
  let alphaOnly = true
  let heldResponse
  let origin
  const server = createServer((req, res) => {
    const path = new URL(req.url, origin).pathname
    const version = routes.get(path)
    if (version !== undefined) {
      downloads.push(version)
      if (version === interruptedVersion) {
        // pnpm 收到响应头后继续等待包内容，取消由实际在途下载触发。
        heldResponse = res
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': after.bytes.length })
        res.flushHeaders()
        downloading.resolve()
        return
      }
      const artifact = packages.get(version)
      if (artifact === undefined) { res.writeHead(404).end(); return }
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': artifact.bytes.length }).end(artifact.bytes)
      return
    }
    if (decodeURIComponent(path) !== '/' + name) { res.writeHead(404).end(); return }
    const publishedVersions = alphaOnly ? [after.info.version] : [...routes.values()]
    const versions = Object.fromEntries(publishedVersions.map(version => {
      const artifact = packages.get(version)
      const info = { ...(artifact?.info ?? after.info), version }
      if (version === incompatibleVersion) info.engines = { dsh: '>=99.0.0' }
      // 故障版本的摘要独立于已安装的产物，才能触发实际下载。
      const integrity = artifact?.integrity ?? 'sha512-' + createHash('sha512').update(version).digest('base64')
      const shasum = artifact?.shasum ?? createHash('sha1').update(version).digest('hex')
      return [version, { ...info, dist: { integrity, shasum, tarball: origin + tarballPath(version) } }]
    }))
    const time = Object.fromEntries(Object.keys(versions).map((version, index) => [version, new Date(Date.UTC(2026, 11, 4, index)).toISOString()]))
    const tags = { [previewTag]: after.info.version }
    if (!alphaOnly && !previewOnly) tags.latest = before.info.version
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({
      name, versions, time, 'dist-tags': tags,
    }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  try {
    await configureRegistry(origin)
    let host = await start()
    const manager = (method, args = {}) => call(host, 'pluginManager/' + method, args, 150000)
    const notes = () => call(host, 'atlasWorkbench/catalog')
    const memories = () => call(host, 'atlasMemory/catalog')
    const installed = async () => (await manager('listBundles')).find(row => row.name === name)
    const install = version => manager('installBundle', { spec: name + '@' + version, options: { saveExact: true } })
    const update = version => manager('updateBundle', { name, version })
    const beforeVersion = before.info.version
    const afterVersion = after.info.version
    assert.equal(await installed(), undefined)
    assert.equal((await request(host, 'pluginManager/listBundles', {}, false)).status, 401)
    const { sessionId } = await call(host, 'session/create', { request: { cwd: workspace } })
    await call(host, 'session/rename', { request: { sessionId, title: 'Stock session before registry installation' } })

    const alphaInstall = await install(previewTag)
    assert.equal(alphaInstall.application, 'applied', JSON.stringify(alphaInstall))
    assert.equal((await installed())?.version, afterVersion)
    assert.ok(downloads.includes(afterVersion))
    assert.ok(Array.isArray((await notes()).notes))
    const alphaListing = await manager('listVersions', { name })
    if (previewOnly) {
      assert.equal(alphaListing.status, 'listed', JSON.stringify(alphaListing))
      assert.deepEqual(alphaListing.versions, [])
    } else {
      assert.equal(alphaListing.status, 'refused', JSON.stringify(alphaListing))
      assert.equal(alphaListing.problem, 'not-found')
      assert.match(alphaListing.reason, /No matching version found.*@latest/u)
    }
    const removeAlpha = await manager('removeBundle', { name })
    assert.equal(removeAlpha.application, 'applied', JSON.stringify(removeAlpha))
    assert.equal(await installed(), undefined)
    console.log(`Explicit ${previewTag} installation and RPC passed. Version discovery: ${alphaListing.status}`)

    await stop()
    alphaOnly = false
    host = await start()
    const firstInstall = await install(beforeVersion)
    if (firstInstall.application === 'failed') {
      // 只允许已记录的旧候选版在首次热启用后重启恢复。
      assert.equal(beforeVersion, '0.1.0-alpha.20', JSON.stringify(firstInstall))
      assert.equal(firstInstall.packageResult?.exitCode, 0, JSON.stringify(firstInstall))
      assert.match(firstInstall.error?.diagnostic, /service "(tools|skill)" has been registered/u)
      await stop()
      host = await start()
    } else assert.equal(firstInstall.application, 'applied', JSON.stringify(firstInstall))
    const first = await installed()
    assert.equal(first?.version, beforeVersion)
    assert.equal(first?.enabled, true)
    assert.equal(first?.update, 'registry')
    assert.ok(downloads.includes(beforeVersion))
    const note = await call(host, 'atlasWorkbench/saveNote', {
      request: { title: noteTitle, text: 'Persist this material across plugin versions.', color: 'neutral',
        pinned: false, assets: [], ifVersion: null },
    })
    const fact = await call(host, 'atlasMemory/create', {
      request: { kind: 'fact', scope: { kind: 'personal' }, title: 'Registry fixture fact',
        text: factText, source: { text: factText, label: 'Registry fixture evidence' }, candidate: false },
    })
    assert.equal(fact.ok, true, JSON.stringify(fact))
    const storedFact = (await memories()).entries.find(entry => entry.id === fact.value.id)
    assert.equal(storedFact?.text, factText)
    assert.equal(storedFact?.status, 'confirmed')
    const checkData = async () => {
      assert.deepEqual((await notes()).notes.find(entry => entry.id === note.id), note)
      assert.deepEqual((await memories()).entries.find(entry => entry.id === fact.value.id), storedFact)
    }
    const listing = await manager('listVersions', { name })
    assert.equal(listing.status, 'listed', JSON.stringify(listing))
    assert.equal(listing.installed, beforeVersion)
    assert.ok(listing.versions.some(row => row.version === afterVersion && row.prerelease && row.bundle
      && row.tags.includes(previewTag) && row.incompatible === undefined))
    assert.ok(listing.versions.some(row => row.version === incompatibleVersion && row.incompatible !== undefined))

    const incompatible = await update(incompatibleVersion)
    assert.equal(incompatible.step, 'check')
    assert.equal(incompatible.result.error.code, 'incompatible-version')
    assert.ok(!downloads.includes(incompatibleVersion))
    assert.equal((await installed())?.version, beforeVersion)
    await checkData()
    console.log('Registry install, version discovery and incompatible-version preflight passed.')

    const upgraded = await update(afterVersion)
    assert.equal(upgraded.step, 'install', JSON.stringify(upgraded))
    assert.equal(upgraded.result.application, 'applied', JSON.stringify(upgraded))
    assert.equal((await installed())?.version, afterVersion)
    await checkData()
    const failed = await update(unavailableVersion)
    assert.equal(failed.step, 'install', JSON.stringify(failed))
    assert.equal(failed.result.application, 'failed', JSON.stringify(failed))
    assert.equal(failed.restore?.application, 'applied', JSON.stringify(failed))
    assert.ok(downloads.includes(unavailableVersion))
    assert.equal((await installed())?.version, afterVersion)
    await checkData()
    console.log('Upgrade and package-download failure recovery preserved the same Atlas data.')

    const requestId = randomUUID()
    const updating = manager('updateBundle', { name, version: interruptedVersion, options: { requestId } })
    try {
      await Promise.race([downloading.promise, updating.then(result => {
        assert.fail(`Update settled before reaching the held tarball: ${JSON.stringify(result)}`)
      })])
      assert.deepEqual(await manager('cancelInstall', { requestId: randomUUID() }), { status: 'not-running' })
      assert.deepEqual(await manager('cancelInstall', { requestId }), { status: 'cancelled' })
      const cancelled = await updating
      assert.equal(cancelled.step, 'install', JSON.stringify(cancelled))
      assert.equal(cancelled.result.application, 'cancelled', JSON.stringify(cancelled))
      assert.equal(cancelled.restore?.application, 'applied', JSON.stringify(cancelled))
      if (!heldResponse.closed) await once(heldResponse, 'close', { signal: AbortSignal.timeout(10000) })
      assert.equal((await installed())?.version, afterVersion)
      assert.equal((await installed())?.enabled, true)
      await checkData()
    } finally {
      // 断言提前失败时也释放 pnpm 的下载并等原版操作收尾。
      heldResponse?.destroy()
      await updating.catch(() => {})
    }
    console.log('Cancelling an in-flight package download restored the enabled Atlas version and its data.')

    const off = await manager('setBundleEnabled', { name, enabled: false })
    assert.equal(off.application, 'applied', JSON.stringify(off))
    assert.equal((await installed())?.enabled, false)
    assert.equal((await request(host, 'atlasWorkbench/catalog')).result?.error?.code, 'gateway/definition-unavailable')
    const on = await manager('setBundleEnabled', { name, enabled: true })
    assert.equal(on.application, 'applied', JSON.stringify(on))
    assert.equal((await installed())?.enabled, true)
    await checkData()

    await stop()
    host = await start()
    assert.equal((await installed())?.version, afterVersion)
    await checkData()
    const removed = await manager('removeBundle', { name })
    assert.equal(removed.application, 'applied', JSON.stringify(removed))
    assert.equal(await installed(), undefined)
    assert.equal((await request(host, 'atlasWorkbench/catalog')).result?.error?.code, 'gateway/definition-unavailable')
    const history = await call(host, 'session/events', { request: { address: { kind: 'session', sessionId }, maxMessages: 30 } })
    assert.match(JSON.stringify(history), /Stock session before registry installation/u)
    const tagged = await install(previewTag)
    assert.equal(tagged.application, 'applied', JSON.stringify(tagged))
    assert.equal((await installed())?.version, afterVersion)
    await checkData()
    console.log(JSON.stringify({ previewTag, previewOnlyInstall: afterVersion, previewOnlyVersionDiscovery: alphaListing.problem ?? alphaListing.status,
      upgradedWithoutLatest: previewOnly === true,
      registryInstall: beforeVersion, initialActivation: firstInstall.application, upgradedTo: afterVersion, prereleaseListed: true,
      incompatibleRejectedBeforeDownload: true, downloadFailureRestoredPriorVersion: true,
      cancelledDownloadRestoredPriorVersion: true, toggleReleasedRpc: true,
      restartReadBack: true, nativeHistorySurvivedRemoval: true, previewTagReinstallReadBack: true }, null, 2))
  } finally {
    await stop()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
}
