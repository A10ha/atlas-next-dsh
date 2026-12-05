import assert from 'node:assert/strict'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'
const route = 'atlas-usage-fixture'
const secondaryRoute = 'atlas-usage-fixture-secondary'
const token = 'synthetic-usage-account-key'
const managementToken = 'synthetic-usage-management-key'
const query = { since: null, until: Number.MAX_SAFE_INTEGER, utcOffsetMinutes: 480, interval: 'hour' }

/** 用隔离原版 profile 验证 Session 计量、外部读数和 Web 入口。 */
export async function verifyMonitor({ browser, start, stop, cli, request, call, tarball, runDirectory, redact, acknowledgePreview }) {
  const controls = []
  let balanceOk = true
  const source = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname
    const expectedToken = path === '/credits' ? managementToken : token
    const authorized = request.headers.authorization === `Bearer ${expectedToken}`
    controls.push({ path, authorized, credentialSent: request.headers.authorization !== undefined })
    response.setHeader('content-type', 'application/json')
    if (path.endsWith('/user/balance') && authorized) {
      if (!balanceOk) response.writeHead(503)
      response.end(JSON.stringify({ is_available: true, balance_infos: [
        { currency: 'CNY', total_balance: '12.34', granted_balance: '2.00', topped_up_balance: '10.34' },
      ] }))
    } else if (path === '/credits' && authorized) {
      response.end(JSON.stringify({ data: { total_credits: 40.125, total_usage: 12.5 } }))
    } else if (path === '/models') {
      response.end(JSON.stringify({ sample: { name: 'Fixture catalog', models: {
        priced: { name: 'Fixture model price', cost: { input: 2, output: 4, cache_read: 0.1, cache_write: 1 } },
      } } }))
    } else if (path === '/usd-cny') {
      response.end(JSON.stringify({ base: 'USD', quote: 'CNY', date: '2026-12-04', rate: 7 }))
    } else if (path === '/v1/systemone') {
      request.resume()
      response.end(JSON.stringify({ model: 'tev1:0.8b', answers: {
        label: { type: 'choice', choice: 'blue', confidence: 0.97, probabilities: { blue: 0.98, red: 0.01, abstain: 0.01 } },
      }, usage: { input_tokens: 11, output_tokens: 1 } }))
    } else response.writeHead(400).end()
  })
  source.listen(0, '127.0.0.1')
  await once(source, 'listening')
  const url = `http://127.0.0.1:${source.address().port}`
  const patch = join(runDirectory, 'monitor.overlay.yml')
  const probe = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/monitor-probe.mjs', import.meta.url))
  const learning = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/learning-probe.mjs', import.meta.url))
  await writeFile(patch, JSON.stringify([{ insert: [{ id: 'atlas-monitor-probe', name: probe },
    { id: 'atlas-learning-probe', name: learning }] }, {
    id: 'atlas-costs', config: { mode: 'monitor', pricingCatalogUrl: url + '/models', pricingExchangeUrl: url + '/usd-cny' },
  }]), { flag: 'wx' })
  const install = () => cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  let host
  const run = (kind, model, provider = route) => call(host, 'atlasMonitorProbe/run', { kind, model, provider })
  const usage = options => call(host, 'atlasCosts/usage', { request: { ...query, ...options } })
  const balances = () => call(host, 'atlasBalances/catalog')
  const forRoute = (result, provider = route) => result.providers.find(row => row.provider === provider)
  const status = () => call(host, 'atlasDashboard/snapshot')
  try {
    await start()
    await stop()
    install()
    host = await start(patch)
    for (const method of ['atlasCosts/catalog', 'atlasBalances/catalog', 'atlasDashboard/snapshot']) {
      assert.equal((await request(host, method, {}, false)).status, 401)
    }
    assert.deepEqual(controls, [])
    assert.equal((await status()).backup.available, true)
    const first = await run('chat', 'metered')
    const missing = await run('subagent', 'unmetered')
    const background = await run('learning', 'metered')
    assert.equal(background.observableModel, undefined)
    const view = await usage({ sessionId: first.sessionId })
    assert.deepEqual(view.totals, { calls: 1, unknownCalls: 0, input: 1550, output: 320, cacheRead: 90, cacheWrite: 30, reasoning: 0 })
    assert.equal(view.requests[0].seq, first.seq)
    assert.equal(view.requests[0].provider, route)
    assert.equal(view.requests[0].model, 'metered')
    assert.equal(view.hours.length, 1)
    assert.equal(view.prices.length, 0)
    assert.equal(first.observableModel?.result, 'success')
    const second = await run('chat', 'metered', secondaryRoute)
    const secondView = await usage({ sessionId: second.sessionId })
    assert.deepEqual(secondView.totals, { ...view.totals, input: 212 })
    assert.equal(secondView.requests[0].provider, secondaryRoute)
    assert.equal(secondView.requests[0].model, 'metered')
    const unmetered = await usage({ sessionId: missing.sessionId })
    assert.equal(unmetered.totals.calls, 1)
    assert.equal(unmetered.totals.unknownCalls, 1)
    assert.ok(unmetered.sessions[0].subagent)
    const nativeAudit = await usage({ scope: 'learning' })
    assert.equal(nativeAudit.requests.length, 1)
    assert.equal(nativeAudit.requests[0].sessionId, background.sessionId)
    assert.equal(nativeAudit.requests[0].auditOnly, true)
    assert.equal((await call(host, 'atlasCosts/catalog')).attempts.length, 0)

    assert.equal(await call(host, 'atlasMonitorProbe/setupCredential'), true)
    const initial = await balances()
    assert.equal(initial.writable, true)
    const balanceQuery = { adapter: 'deepseek', endpoint: url + '/user/balance', credentialRef: 'ATLAS_MONITOR_FIXTURE' }
    const alternateQuery = { ...balanceQuery, endpoint: url + '/alternate/user/balance' }
    const secondaryQuery = { adapter: 'openrouter', endpoint: url + '/credits', credentialRef: 'ATLAS_MONITOR_MANAGEMENT_FIXTURE' }
    await call(host, 'atlasBalances/configure', { request: { provider: route, query: balanceQuery, ifRevision: initial.revision } })
    assert.deepEqual(controls, [])
    const loaded = forRoute(await call(host, 'atlasBalances/refresh', { request: { provider: route } }))
    assert.equal(loaded.status, 'success')
    assert.equal(loaded.values[0].remaining, '12.34')
    assert.deepEqual(controls, [{ path: '/user/balance', authorized: true, credentialSent: true }])
    balanceOk = false
    const failed = forRoute(await call(host, 'atlasBalances/refresh', { request: { provider: route } }))
    assert.equal(failed.status, 'failed')
    assert.equal(failed.stale, true)
    assert.equal(failed.httpStatus, 503)
    assert.deepEqual(failed.values, loaded.values)
    assert.equal(failed.updatedAt, loaded.updatedAt)
    assert.ok(!JSON.stringify(await balances()).includes(token))

    await call(host, 'atlasCosts/addPrice', { request: {
      provider: route, model: 'metered', currency: 'CNY', inputMicroPerMillion: 9000000,
      outputMicroPerMillion: 18000000, cacheReadMicroPerMillion: 1000000, cacheWriteMicroPerMillion: 3000000,
    } })
    const synced = await call(host, 'atlasCosts/syncPricing', { request: { binding: {
      provider: route, model: 'metered', catalogProvider: 'sample', catalogModel: 'priced',
    } } })
    assert.equal(synced.failure, null)
    const priced = (await usage({ sessionId: first.sessionId })).prices.find(row => row.provider === route && row.model === 'metered')
    assert.equal(priced.inputMicroPerMillion, 14000000)
    assert.equal(priced.outputMicroPerMillion, 28000000)
    assert.equal(priced.source.usdToCny, 7)
    assert.ok(controls.filter(row => ['/models', '/usd-cny'].includes(row.path)).every(row => !row.credentialSent))

    const decision = await call(host, 'atlasDecision/status')
    await call(host, 'atlasDecision/configure', { request: { revision: decision.revision, value: {
      enabled: true, endpoint: url + '/v1/systemone', model: 'tev1:0.8b', credentialRef: '',
      purposes: { knowledge: true, tool: false },
    } } })
    const judged = await call(host, 'atlasLearningProbe/decide')
    assert.equal(judged.ok, true, JSON.stringify(judged))
    const learningCalls = await usage({ scope: 'learning' })
    assert.equal(learningCalls.requests.length, 2)
    const review = learningCalls.requests.find(row => row.provider === 'jev')
    assert.equal(review.seq, judged.settledSeq)
    assert.equal(review.sessionId, judged.sessionId)
    assert.deepEqual([review.input, review.output, review.auditOnly], [11, 1, true])
    const overall = await usage()
    const totalTokens = overall.totals
    const total = new Intl.NumberFormat('en-US').format(totalTokens.input + totalTokens.output + totalTokens.cacheRead + totalTokens.cacheWrite)

    await acknowledgePreview(host)
    const page = await browser.newPage({ locale: 'en-US' })
    const errors = []
    page.on('pageerror', error => { errors.push(redact(error.message)) })
    page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') errors.push(redact(message.text())) })
    await page.addLocatorHandler(page.getByRole('dialog', { name: 'Preview Notice', exact: true }), dialog => dialog.getByRole('button', { name: 'Continue', exact: true }).click())
    await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }), dialog => dialog.getByRole('button', { name: 'Close', exact: true }).click())
    try {
      await page.goto(host.launchUrl)
      const nav = page.getByRole('navigation', { name: 'Global panels' })
      await nav.waitFor()
      const monitor = page.getByRole('button', { name: 'Feature status', exact: true })
      if (!(await monitor.count())) await nav.getByRole('button', { name: 'More', exact: true }).click()
      await monitor.click({ timeout: 20000 })
      const dashboard = page.locator('[data-atlas-dashboard]')
      await dashboard.locator('[data-feature="mcp"]').waitFor()
      await dashboard.locator('[data-feature="jobs"][data-state="neutral"], [data-feature="jobs"][data-state="available"]').waitFor()
      await dashboard.locator('[data-feature="backup"]').waitFor()
      await dashboard.locator('[data-feature="bots"]').click()
      const bots = page.getByRole('dialog', { name: 'Messaging Bots', exact: true })
      await bots.getByRole('button', { name: 'Close', exact: true }).click()
      await bots.waitFor({ state: 'hidden' })
      const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
      const account = page.getByRole('button', { name: 'Account menu', exact: true })
      const settingsEntry = page.getByRole('menuitem', { name: 'Settings', exact: true })
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          if (!(await settings.isVisible())) {
            if (!(await settingsEntry.isVisible())) await account.click()
            await settingsEntry.click({ timeout: 5000 })
          }
          await settings.getByRole('button', { name: 'Usage statistics', exact: true }).click({ timeout: 5000 })
          await settings.getByText(total, { exact: true }).waitFor({ timeout: 5000 })
          break
        }
        catch (error) { if (error.name !== 'TimeoutError' || attempt === 3) throw error }
      }
      await settings.getByRole('button', { name: 'Models', exact: true }).click()
      const balance = settings.getByRole('region', { name: 'Remote account balance', exact: true })
      const providerPanel = id => balance.locator('details').filter({ has: page.getByText(id, { exact: true }) })
      const primaryPanel = providerPanel(route)
      const secondaryPanel = providerPanel(secondaryRoute)
      await primaryPanel.getByText(route, { exact: true }).click()
      await primaryPanel.getByText('CNY 12.34', { exact: true }).waitFor({ timeout: 15000 })
      await secondaryPanel.getByText(secondaryRoute, { exact: true }).click()
      for (const panel of [primaryPanel, secondaryPanel]) {
        await panel.getByText('Balance query settings', { exact: true }).click()
      }
      await secondaryPanel.getByRole('combobox', { name: 'Response format', exact: true }).selectOption('openrouter')
      await secondaryPanel.getByRole('textbox', { name: 'Account API endpoint', exact: true }).fill(secondaryQuery.endpoint)
      await secondaryPanel.getByRole('textbox', { name: 'Credential reference', exact: true }).fill(secondaryQuery.credentialRef)
      await primaryPanel.getByRole('textbox', { name: 'Account API endpoint', exact: true }).fill(alternateQuery.endpoint)
      const beforeSave = controls.length
      await primaryPanel.getByRole('button', { name: 'Save query settings', exact: true }).click()
      await primaryPanel.getByText('Not queried yet', { exact: true }).waitFor()
      await secondaryPanel.getByRole('button', { name: 'Save query settings', exact: true }).click()
      const unconfirmed = secondaryPanel.getByText(/^Save was not confirmed/u)
      await secondaryPanel.getByText('Not queried yet', { exact: true }).or(unconfirmed).first().waitFor()
      assert.equal(await unconfirmed.count(), 0, 'saving the first provider must not invalidate a draft for another provider')
      assert.equal(controls.length, beforeSave)
      balanceOk = true
      await primaryPanel.getByRole('button', { name: 'Refresh balance', exact: true }).click()
      await primaryPanel.getByText('CNY 12.34', { exact: true }).waitFor()
      await secondaryPanel.getByRole('button', { name: 'Refresh balance', exact: true }).click()
      await secondaryPanel.getByText('USD 27.625000', { exact: true }).waitFor()
      assert.deepEqual(controls.slice(beforeSave), [
        { path: '/alternate/user/balance', authorized: true, credentialSent: true },
        { path: '/credits', authorized: true, credentialSent: true },
      ])
      const configured = await balances()
      assert.deepEqual(forRoute(configured).query, alternateQuery)
      assert.deepEqual(forRoute(configured, secondaryRoute).query, secondaryQuery)
      assert.ok([token, managementToken].every(secret => !JSON.stringify(configured).includes(secret)))
      assert.deepEqual((await usage()).totals, totalTokens)
      await settings.getByRole('button', { name: 'Usage guide', exact: true }).click()
      await settings.getByText('Usage, pricing and account balances', { exact: true }).waitFor()
      const guide = settings.getByRole('region', { name: 'Usage guide', exact: true })
      await guide.getByText('Back up and move Atlas data', { exact: true }).click()
      await guide.getByText('Settings → Atlas backup', { exact: true }).waitFor()
      await guide.getByText(/For an interrupted import, choose Review unfinished import/u).waitFor()
      assert.equal(await guide.getByRole('button', { name: 'Open page for Back up and move Atlas data' }).count(), 0)
      await guide.getByText('Jev knowledge and file review', { exact: true }).click()
      await guide.getByText(/Additional tool review in the conversation header/u).waitFor()
      await settings.getByRole('button', { name: 'Atlas backup', exact: true }).click()
      await settings.getByRole('button', { name: 'Backup coverage', exact: true }).click()
      await page.getByText(/roles, managed Skill files, MCP connection settings/u).waitFor()
      await settings.getByRole('heading', { name: 'Atlas backup', exact: true }).click()
      const archive = settings.getByLabel('Backup file', { exact: true })
      await archive.setInputFiles({ name: 'unsupported-atlas.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
      await page.getByText('This file is damaged or uses an unsupported Atlas archive format. Choose a valid Atlas backup.', { exact: true }).waitFor()
      assert.deepEqual(errors, [])
    } catch (error) {
      throw new Error(redact(`${JSON.stringify(errors)}\n${await page.locator('body').ariaSnapshot()}\n${host.diagnostics()}`), { cause: error })
    } finally { await page.close() }

    const before = controls.length
    await stop()
    host = await start(patch)
    assert.deepEqual((await usage({ sessionId: first.sessionId })).totals, view.totals)
    const cold = await balances()
    assert.deepEqual(forRoute(cold).query, alternateQuery)
    assert.deepEqual(forRoute(cold, secondaryRoute).query, secondaryQuery)
    for (const id of [route, secondaryRoute]) {
      assert.equal(forRoute(cold, id).status, 'idle')
      assert.deepEqual(forRoute(cold, id).values, [])
    }
    assert.equal(controls.length, before)
    const removal = await call(host, 'pluginManager/removeBundle', { name: bundle })
    assert.equal(removal.application, 'applied')
    for (const method of ['atlasCosts/catalog', 'atlasBalances/catalog', 'atlasDashboard/snapshot']) {
      assert.equal((await request(host, method)).result?.error?.code, 'gateway/definition-unavailable')
    }
    await stop()
    install()
    host = await start(patch)
    assert.deepEqual((await usage({ sessionId: first.sessionId })).totals, view.totals)
    assert.deepEqual((await usage({ sessionId: second.sessionId })).totals, secondView.totals)
    const reinstalled = await balances()
    assert.deepEqual(forRoute(reinstalled).query, alternateQuery)
    assert.deepEqual(forRoute(reinstalled, secondaryRoute).query, secondaryQuery)
    assert.equal(controls.length, before)
    console.log(JSON.stringify({ nativeTokensAndUnknownCalls: true, subagentAndLearningScope: true, portableJevUsage: true, modelRuntimeState: true, auditModelHidden: true,
      explicitBalanceAndStaleValue: true, providerSecretsHidden: true, referencePriceConversion: true,
      sameNamedProvidersSeparatelyMetered: true, savedTwoProviderDraftsWithoutReload: true,
      independentBalanceCredentialsAndCurrencies: true, balanceCacheClearedAfterRestart: true,
      browserUsageBalanceStatusGuide: true, coldRead: true, hotRemoval: removal.application, reinstallReadBack: true }, null, 2))
  } finally {
    source.closeAllConnections()
    await new Promise(resolve => source.close(resolve))
  }
}
