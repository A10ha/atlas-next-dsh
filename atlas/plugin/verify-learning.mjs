import assert from 'node:assert/strict'
import { once } from 'node:events'
import { realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'
const provider = 'atlas-phase-learning'
const model = 'atlas-learning-test'
const oldText = 'Historical fixture predates Atlas learning permission.'
const statement = 'Atlas fixture releases artifacts after inspecting the manifest.'
const materialSource = 'Atlas fixture stores release notes in the review folder.'

async function waitFor(read, predicate) {
  const deadline = Date.now() + 20000
  do {
    const value = await read()
    if (predicate(value)) return value
    await delay(100)
  } while (Date.now() < deadline)
  assert.fail('Timed out awaiting verified learning state')
}

/** 从真实学习提案走到时序审核、图谱查询和卸载后重装。 */
export async function verifyTemporal({ browser, start, stop, cli, request, call, tarball, runDirectory, acknowledgePreview, previous }) {
  const install = (file = tarball) => cli('plugin', '--profile', 'web', 'add', file, '--registry=https://registry.npmjs.org')
  const patch = join(runDirectory, 'temporal.overlay.yml')
  const probe = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/learning-probe.mjs', import.meta.url))
  await writeFile(patch, JSON.stringify([{ insert: [{ id: 'atlas-learning-probe', name: probe }] }]), { flag: 'wx' })
  install(previous)
  let host = await start(patch)
  await acknowledgePreview(host)
  const installedVersion = async () => (await call(host, 'pluginManager/listBundles')).find(row => row.name === bundle)?.version
  const initialVersion = await installedVersion()
  assert.ok(initialVersion)
  const scope = { kind: 'personal' }
  const at = day => Date.parse(`${day}T00:00:00`)
  const startDay = at('2025-01-01')
  const handover = at('2025-06-01')
  const priorText = 'Fixture standard uses Edition A for reviews.'
  const nextText = 'Fixture standard uses Edition B for reviews.'
  const sourceText = 'Fixture standard uses Edition B for reviews starting 2025-06-01.'
  const rpc = (method, request) => call(host, `atlasMemory/${method}`, { request })
  const memory = async (method, request) => {
    const result = await rpc(method, request)
    assert.equal(result.ok, true, `${method}: ${JSON.stringify(result)}`)
    return result.value
  }
  const catalog = () => call(host, 'atlasMemory/catalog')
  const createEntity = name => memory('entity', { name, aliases: [], scope })
  const [standard, earlier, later] = await Promise.all(['Fixture standard', 'Edition A', 'Edition B'].map(createEntity))
  const first = await memory('create', { scope, kind: 'fact', title: 'Fixture standard edition', text: priorText,
    source: { label: 'Earlier standard', text: priorText }, candidate: false, entities: [standard.id, earlier.id], validFrom: startDay })
  const relate = (value, entry) => memory('relate', { from: standard.id, to: value.id, label: 'Uses edition', memoryId: entry })
  await relate(earlier, first.id)
  const graph = time => memory('graph', { scope, includeCandidates: false, entityId: standard.id, ...time })
  const earlierKnowledge = (await graph({ asOf: handover })).entries.find(row => row.id === first.id)?.recordedFrom
  assert.ok(Number.isFinite(earlierKnowledge))
  const before = (await catalog()).governance
  const policy = await memory('learningSettings', { ifPolicyRevision: before.policyRevision,
    value: { ...before.learning, mode: 'review', paused: false, materials: true, conversations: false, model: { kind: 'specific', provider, model } } })
  await waitFor(async () => Date.now(), now => now > policy.materialsSince)
  await call(host, 'atlasWorkbench/saveNote', { request: { ifVersion: null, title: 'Fixture standard update',
    text: sourceText, color: 'neutral', pinned: false, assets: [] } })
  const pending = (await waitFor(catalog, value => value.governance.proposals.some(row => row.text === nextText && row.status === 'pending')))
    .governance.proposals.find(row => row.text === nextText)
  assert.deepEqual(await call(host, 'atlasLearningProbe/extraction'), [[sourceText]])

  const page = await browser.newPage({ locale: 'en-US' })
  try {
    await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }), dialog =>
      dialog.getByRole('button', { name: 'Close', exact: true }).click())
    await page.goto(host.launchUrl)
    await page.getByRole('button', { name: 'Memory library', exact: true }).click()
    await page.getByRole('button', { name: /^Pending review/u }).click()
    await page.getByRole('button', { name: /Fixture standard edition/u }).click()
    const accept = page.getByRole('button', { name: 'Accept', exact: true })
    await accept.waitFor()
    assert.equal(await accept.isDisabled(), true)
    assert.equal(await page.getByLabel('New fact takes effect at').inputValue(), '2025-06-01T00:00')
    const conflicts = page.getByRole('region', { name: 'Fact and scope', exact: true })
    await conflicts.getByRole('heading', { name: 'Conflicting facts', exact: true }).waitFor()
    await conflicts.getByRole('button', { name: 'Replace from the chosen date', exact: true }).click()
    await accept.click()
    const accepted = (await waitFor(catalog, value => value.governance.proposals.some(row => row.id === pending.id && row.status === 'accepted')))
      .governance.proposals.find(row => row.id === pending.id)
    const next = accepted.resultId
    await relate(later, next)

    const read = async () => {
      const beforeChange = await graph({ asOf: handover - 1 })
      const afterChange = await graph({ asOf: handover })
      const known = await graph({ asOf: handover, knownAt: earlierKnowledge })
      assert.deepEqual(beforeChange.entries.map(row => row.id), [first.id])
      assert.deepEqual(afterChange.entries.map(row => row.id), [next])
      assert.deepEqual(afterChange.relations.map(row => row.to), [later.id])
      assert.deepEqual(known.entries.map(row => row.id), [first.id])
      assert.deepEqual(known.relations.map(row => row.to), [earlier.id])
      assert.ok(!JSON.stringify(known).includes('Edition B'))
    }
    await read()
    const saved = (await catalog()).entries.find(row => row.id === first.id)
    assert.equal(saved.validUntil, handover)
    assert.deepEqual(await rpc('edit', { id: first.id, ifVersion: saved.version, action: 'revise',
      text: saved.text, source: saved.source, validUntil: at('2025-07-01') }), { ok: false, code: 'conflict' })

    await page.getByRole('button', { name: 'Entity graph', exact: true }).click()
    await page.getByRole('button', { name: 'Time', exact: true }).click()
    const options = page.getByRole('dialog', { name: 'Time options', exact: true })
    await options.getByLabel('View as of', { exact: true }).fill('2025-05-31T23:59')
    await options.getByLabel('Compare with', { exact: true }).fill('2025-06-01T00:00')
    await options.getByRole('button', { name: 'Apply', exact: true }).click()
    const comparison = page.getByRole('region', { name: 'Differences between times', exact: true })
    for (const text of [priorText, nextText]) await comparison.locator('summary').filter({ hasText: text }).waitFor()
    await page.close()

    await stop()
    if (previous !== undefined) install()
    host = await start(patch)
    const version = await installedVersion()
    assert.ok(version)
    if (previous !== undefined) assert.notEqual(version, initialVersion)
    else assert.equal(version, initialVersion)
    await read()
    const removed = await call(host, 'pluginManager/removeBundle', { name: bundle }, 150000)
    assert.equal(removed.application, 'applied', JSON.stringify(removed))
    assert.equal((await request(host, 'atlasMemory/graph')).result?.error?.code, 'gateway/definition-unavailable')
    await stop()
    install()
    host = await start(patch)
    await read()
    const current = (await catalog()).entries.find(row => row.id === next)
    assert.ok(Number.isFinite(current.recordedFrom))
    await memory('edit', { id: next, ifVersion: current.version, action: 'forget' })
    await stop()
    host = await start(patch)
    const forgotten = await graph({ asOf: handover })
    assert.ok(!JSON.stringify(forgotten).includes(nextText))
    const historical = await graph({ asOf: handover, knownAt: current.recordedFrom })
    assert.ok(!JSON.stringify(historical).includes(nextText))
    assert.deepEqual((await graph({ asOf: handover - 1 })).entries.map(row => row.id), [first.id])
    console.log(JSON.stringify({ initialVersion, version, reviewRequired: true, explicitHandover: true, overlappingEditRefused: true,
      effectiveTimeComparison: true, earlierRecordedEvidence: true, coldRead: true, upgraded: previous !== undefined,
      reinstallRead: true, forgettingSurvivesRestart: true }, null, 2))
  } finally { if (!page.isClosed()) await page.close() }
}

/** 用官方发行产物、受控模型和真实浏览器验收学习和判断。 */
export async function verifyLearning({ browser, start, stop, cli, request, call, tarball, runDirectory, redact }) {
  const requests = []
  const server = createServer(async (incoming, response) => {
    try {
      const parts = []
      for await (const part of incoming) parts.push(part)
      const input = JSON.parse(Buffer.concat(parts).toString('utf8'))
      requests.push({ ...input, authorization: incoming.headers.authorization ?? null })
      const choices = { label: 'blue', value: 'durable', support: 'supported', relation: 'new', scope: 'same', impact: 'ordinary' }
      const answers = Object.fromEntries(Object.entries(input.questions).map(([key, question]) => {
        const labels = Object.keys(question.criteria)
        const choice = choices[key]
        assert.ok(labels.includes(choice))
        return [key, { type: 'choice', choice, confidence: (0.99 - 1 / labels.length) / (1 - 1 / labels.length),
          probabilities: Object.fromEntries(labels.map(label => [label, label === choice ? 0.99 : 0.01 / (labels.length - 1)])) }]
      }))
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ model: input.model, answers, usage: { input_tokens: 11, output_tokens: 0 } }))
    } catch (_error) { response.writeHead(400).end() }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const install = () => cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
    await start()
    await stop()
    install()
    const patch = join(runDirectory, 'learning.overlay.yml')
    const probe = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/learning-probe.mjs', import.meta.url))
    await writeFile(patch, JSON.stringify([{ id: 'atlas-learning', name: `${bundle}/learning`, config: { minimumProbability: 0.9 } },
      { insert: [{ id: 'atlas-learning-probe', name: probe }] }]), { flag: 'wx' })
    let host = await start(patch)
    const decision = () => call(host, 'atlasDecision/status')
    const learning = () => call(host, 'atlasLearning/status')
    const catalog = () => call(host, 'atlasMemory/catalog')
    const send = text => call(host, 'atlasLearningProbe/send', { text })
    const audit = (sessionId, id) => call(host, 'atlasLearningProbe/audit', { sessionId, id })
    assert.equal((await request(host, 'atlasDecision/status', {}, false)).status, 401)
    assert.equal((await request(host, 'atlasLearning/status', {}, false)).status, 401)
    assert.equal((await learning()).state, 'manual')
    const initial = await decision()
    assert.equal(initial.state, 'disabled')
    assert.equal(initial.writable, true)
    assert.equal(requests.length, 0)

    const endpoint = `http://127.0.0.1:${server.address().port}/v1/systemone`
    const setDecision = (revision, enabled) => call(host, 'atlasDecision/configure', { request: { revision,
      value: { enabled, endpoint, model: 'tev1:0.8b', credentialRef: '', purposes: { knowledge: enabled, tool: false } } } })
    const configured = await setDecision(initial.revision, false)
    assert.equal(configured.value.endpoint, endpoint)
    const denied = await call(host, 'atlasLearningProbe/decide')
    assert.equal(denied.code, 'disabled')
    assert.equal(requests.length, 0)
    const tested = await call(host, 'atlasDecision/testConnection', { request: { id: 'fixture-connection-test' } })
    assert.equal(tested.error, null, `${JSON.stringify(tested)}\n${host.diagnostics()}`)
    assert.equal(tested.value.enabled, false)
    assert.match(requests[0].state, /Synthetic Atlas connection test/u)
    assert.equal(requests[0].authorization, null)
    await setDecision(tested.revision, true)
    const judged = await call(host, 'atlasLearningProbe/decide')
    assert.equal(judged.ok, true, JSON.stringify(judged))
    const persisted = await audit(judged.sessionId, judged.id)
    assert.deepEqual(persisted, { records: [
      { stage: 'atlas-decision/requested', seq: judged.requestSeq, ignorable: true },
      { stage: 'atlas-decision/settled', seq: judged.settledSeq, ignorable: true },
    ], parsed: 'blue' })

    const workspace = await realpath(join(runDirectory, 'workspace'))
    await call(host, 'workspace/create', { request: { path: workspace } })
    await send(oldText)
    const before = (await catalog()).governance
    const learningSettings = async (policy, paused, mode = 'automatic') => {
      const result = await call(host, 'atlasMemory/learningSettings', { request: { ifPolicyRevision: policy.policyRevision,
        value: { mode, paused, conversations: true, materials: true, model: { kind: 'specific', provider, model } } } })
      assert.equal(result.ok, true, JSON.stringify(result))
    }
    await learningSettings(before, false)
    const conversation = await send(statement)
    await call(host, 'session/rename', { request: { sessionId: conversation.sessionId, title: statement } })
    const afterLearning = await waitFor(catalog, value => value.entries.some(row => row.text === statement && row.status === 'confirmed'))
    const entry = afterLearning.entries.find(row => row.text === statement)
    assert.ok(afterLearning.governance.proposals.some(row => row.resultId === entry.id && row.status === 'accepted' && row.decisionId))
    assert.deepEqual(await call(host, 'atlasLearningProbe/extraction'), [[statement]])
    assert.equal(requests.length, 3)
    const batch = afterLearning.governance.batches.find(row => row.sessionId)
    assert.ok(batch)
    const auditModel = await call(host, 'atlasLearningProbe/modelAudit', { sessionId: batch.sessionId })
    assert.deepEqual(auditModel, { origin: 'subagent', hasWorkspace: false, learningMessages: 1 })
    const listed = await call(host, 'session/list', { _request: {} })
    assert.ok(listed.items.some(row => row.sessionId === conversation.sessionId))
    assert.ok(!listed.items.some(row => row.sessionId === batch.sessionId))

    await learningSettings(afterLearning.governance, false, 'review')
    const note = await call(host, 'atlasWorkbench/saveNote', { request: { ifVersion: null, title: 'Fixture material',
      text: materialSource, color: 'neutral', pinned: false, assets: [] } })
    assert.equal(note.version, 1)
    const afterMaterial = await waitFor(catalog, value => value.governance.proposals.some(row => row.text === materialSource && row.status === 'pending'))
    const materialProposal = afterMaterial.governance.proposals.find(row => row.text === materialSource)
    assert.ok(!afterMaterial.entries.some(row => row.text === materialSource))
    assert.deepEqual(await call(host, 'atlasLearningProbe/extraction'), [[statement], [materialSource]])
    assert.equal(requests.length, 3)

    const page = await browser.newPage({ locale: 'en-US' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const preview = page.getByRole('dialog', { name: 'Preview Notice', exact: true })
    const onboarding = page.getByRole('dialog', { name: 'Get started', exact: true })
    await page.addLocatorHandler(preview, dialog => dialog.getByRole('button', { name: 'Continue', exact: true }).click())
    await page.addLocatorHandler(onboarding, dialog => dialog.getByRole('button', { name: 'Close', exact: true }).click())
    try {
      await page.goto(host.launchUrl)
      await page.getByRole('treeitem', { name: 'Ungrouped', exact: true }).click({ timeout: 20000 })
      await page.locator(`[data-row-key="session:${conversation.sessionId}"]`).click({ timeout: 20000 })
      await page.getByRole('button', { name: 'Learn from this answer', exact: true }).click({ timeout: 15000 })
    } catch (error) {
      throw new Error(redact(`${JSON.stringify(errors)}\n${await page.locator('body').ariaSnapshot()}`), { cause: error })
    }
    const marked = await waitFor(catalog, value => value.answerFeedback?.some(row => row.sessionId === conversation.sessionId &&
      row.messageId === conversation.messageId && row.rating === 'positive' && row.state === 'ready'))
    await learningSettings(marked.governance, true)
    await send('Fixture statement created during a pause.')
    assert.deepEqual(await call(host, 'atlasLearningProbe/extraction'), [[statement], [materialSource]])
    await page.getByRole('button', { name: 'Account menu', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    const decisionCard = settings.getByRole('region', { name: 'Jev decisions', exact: true })
    await settings.getByRole('button', { name: 'Models', exact: true }).click()
    await decisionCard.waitFor({ timeout: 15000 })
    assert.deepEqual(await call(host, 'atlasLearningProbe/extraction'), [[statement], [materialSource]])
    assert.deepEqual(errors, [])

    const removal = await call(host, 'pluginManager/removeBundle', { name: bundle })
    assert.equal(removal.application, 'applied')
    for (const method of ['atlasDecision/status', 'atlasLearning/status']) {
      assert.equal((await request(host, method)).result?.error?.code, 'gateway/definition-unavailable')
    }
    const decisionCardStillVisible = await decisionCard.isVisible()
    assert.deepEqual(await audit(judged.sessionId, judged.id), { ...persisted, parsed: null })
    await page.reload()
    await page.getByRole('button', { name: 'Account menu', exact: true }).waitFor()
    const clientStillInManifest = await page.evaluate(name => window.__DSH_BOOT__?.entries.some(row => row.id === name), bundle)
    await stop()
    assert.ok(!cli('--profile', 'web', '--dump-config').includes(bundle))
    host = await start(patch)
    await page.goto(host.launchUrl)
    await page.getByRole('button', { name: 'Account menu', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Memory library', exact: true }).count(), 0)
    assert.equal(await page.locator(`style[data-plugin='${bundle}']`).count(), 0)
    assert.equal(await page.evaluate(name => window.__DSH_BOOT__?.entries.some(row => row.id === name), bundle), false)
    assert.deepEqual(await audit(judged.sessionId, judged.id), { ...persisted, parsed: null })
    await stop()
    install()
    host = await start(patch)
    assert.equal((await decision()).value.endpoint, endpoint)
    assert.equal((await learning()).state, 'paused')
    assert.deepEqual(await audit(judged.sessionId, judged.id), persisted)
    const coldCatalog = await catalog()
    assert.equal(coldCatalog.entries.find(row => row.text === statement)?.status, 'confirmed')
    assert.ok(coldCatalog.answerFeedback?.some(row => row.messageId === conversation.messageId && row.rating === 'positive'))
    assert.ok(coldCatalog.governance.proposals.some(row => row.id === materialProposal.id && row.status === 'stale'))
    assert.deepEqual(await call(host, 'atlasLearningProbe/extraction'), [])
    assert.equal(requests.length, 3)
    console.log(JSON.stringify({ guardedSyntheticProbe: true, nativeDecisionAudit: true, calibratedLearning: true, materialReview: true,
      prePermissionExcluded: true, pausedExcluded: true, auditHidden: true, browserFeedback: true, browserDecisionSettings: true,
      coldReadAfterReinstall: true, hotRemoval: removal.application, stockAuditReadAfterRemoval: true,
      decisionCardStillVisibleWhenRemovalReturned: decisionCardStillVisible, clientStillInManifestAfterReload: clientStillInManifest,
      clientRemovalAfterHostRestart: true }, null, 2))
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
}
