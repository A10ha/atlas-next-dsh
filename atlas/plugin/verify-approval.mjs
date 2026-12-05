import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'

/** 原版 Web profile 从打包产物执行实际受限文件修改和原生审批。 */
export async function verifyApproval({ browser, start, stop, cli, request, call, tarball, runDirectory }) {
  const calls = []
  let risk = 'low'
  const held = Promise.withResolvers()
  const auditPending = Promise.withResolvers()
  const releaseAudit = Promise.withResolvers()
  const unloading = Promise.withResolvers()
  const release = Promise.withResolvers()
  const server = createServer(async (incoming, response) => {
    try {
      const chunks = []
      for await (const chunk of incoming) chunks.push(chunk)
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const state = JSON.parse(input.state)
      calls.push(state)
      if (state.arguments?.file_path === 'timeout.txt') {
        held.resolve()
        await release.promise
      }
      if (state.arguments?.file_path === 'unload.txt') {
        unloading.resolve()
        await release.promise
      }
      if (state.arguments?.file_path === 'audit-failed.txt') {
        auditPending.resolve()
        await releaseAudit.promise
      }
      if (response.destroyed) return
      const answers = Object.fromEntries(Object.entries(input.questions).map(([key, question]) => {
        const labels = Object.keys(question.criteria)
        const choice = key === 'intent' ? 'yes' : risk
        return [key, { type: 'choice', choice, confidence: (0.99 - 1 / labels.length) / (1 - 1 / labels.length),
          probabilities: Object.fromEntries(labels.map(label => [label, label === choice ? 0.99 : 0.01 / (labels.length - 1)])) }]
      }))
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ model: input.model, answers, usage: { input_tokens: 10, output_tokens: 0 } }))
    } catch (_error) { response.writeHead(400).end() }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const endpoint = `http://127.0.0.1:${server.address().port}/v1/systemone`
  const work = join(runDirectory, 'workspace')
  const missing = path => assert.rejects(readFile(path), { code: 'ENOENT' })
  try {
    await start()
    await stop()
    cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
    const patch = join(runDirectory, 'approval.overlay.yml')
    const fixture = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/approval-probe.mjs', import.meta.url))
    await writeFile(patch, JSON.stringify([{ id: 'atlas-approval', config: { thresholds: { minProbability: 0.9, minConfidence: 0.9 },
      timeoutMs: 2500 } }, { insert: [{ id: 'atlas-approval-probe', name: fixture }] }]), { flag: 'wx' })
    let host = await start(patch)
    const probe = (method, args = {}) => call(host, 'atlasApprovalProbe/' + method, args)
    const status = session => call(host, 'atlasApproval/status', { request: session })
    const select = (session, mode) => probe('configure', { ...session, mode })
    const mutate = (session, tool, args) => probe('mutate', { ...session, tool, args })
    const write = (session, file_path, content) => mutate(session, 'write', { file_path, content })
    const decision = await call(host, 'atlasDecision/status')
    const connect = (revision, tool) => call(host, 'atlasDecision/configure', { request: { revision,
      value: { enabled: true, endpoint, model: 'tev1:0.8b', credentialRef: '', purposes: { knowledge: false, tool } } } })
    const session = await probe('start', { preset: 'atlas-role-standard' })
    assert.equal((await request(host, 'atlasApproval/status', { request: session }, false)).status, 401)
    assert.equal((await status(session)).mode, 'off')
    assert.equal((await select(session, 'automatic')).kind, 'error')
    const disabled = await connect(decision.revision, false)
    assert.equal((await select(session, 'automatic')).kind, 'error')
    await connect(disabled.revision, true)
    assert.equal((await select(session, 'automatic')).kind, 'success')
    assert.equal((await status(session)).automaticAvailable, true)
    const written = await write(session, 'reviewed.txt', 'initial')
    assert.ok(written !== null && written.message.isError !== true, `${JSON.stringify(written)}\n${host.diagnostics()}`)
    assert.equal(await readFile(join(work, 'reviewed.txt'), 'utf8'), 'initial', JSON.stringify(await status(session)))
    await mutate(session, 'edit', { file_path: 'reviewed.txt', old_string: 'initial', new_string: 'updated' })
    assert.equal(await readFile(join(work, 'reviewed.txt'), 'utf8'), 'updated')
    assert.equal((await status(session)).last?.outcome, 'allowed')
    assert.deepEqual(calls.map(item => item.tool), ['write', 'edit'])
    assert.ok(calls.every(item => item.effects.policy.mode === 'workspace-write' && item.effects.path.endsWith('/reviewed.txt')))
    assert.equal(await probe('manual'), 0)

    await call(host, 'workspace/create', { request: { path: work } })
    await call(host, 'session/rename', { request: { ...session, title: 'Jev file review fixture' } })
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 760, height: 620 } })
    const preview = page.getByRole('dialog', { name: 'Preview Notice', exact: true })
    const onboarding = page.getByRole('dialog', { name: 'Get started', exact: true })
    await page.addLocatorHandler(preview, dialog => dialog.getByRole('button', { name: 'Continue', exact: true }).click())
    await page.addLocatorHandler(onboarding, dialog => dialog.getByRole('button', { name: 'Close', exact: true }).click())
    await page.goto(host.launchUrl)
    try {
      await page.getByRole('button', { name: 'Choose workspace', exact: true }).waitFor({ timeout: 20000 })
      const openSidebar = page.getByRole('button', { name: 'Open sidebar', exact: true })
      if (await openSidebar.isVisible()) await openSidebar.click()
      const row = page.locator(`[data-row-key="session:${session.sessionId}"]`)
      if (!await row.isVisible()) await page.getByRole('treeitem', { name: 'Ungrouped', exact: true }).click({ timeout: 20000 })
      await row.click({ timeout: 25000 })
      const menu = page.getByRole('button', { name: 'Additional tool review', exact: true })
      await menu.click()
      const off = page.getByRole('menuitem', { name: 'Off', exact: true })
      await off.waitFor({ timeout: 15000 })
      await page.getByRole('menuitem', { name: 'Write files (selected)', exact: true }).waitFor({ timeout: 15000 })
      await off.focus()
      await page.keyboard.press('Escape')
      await off.waitFor({ state: 'hidden', timeout: 15000 })
      await menu.click()
      await page.getByRole('menuitem', { name: 'Observe only', exact: true }).click({ timeout: 15000 })
      await page.getByText('Settings confirmed', { exact: true }).waitFor({ timeout: 15000 })
      assert.equal((await status(session)).mode, 'shadow')
    } catch (error) {
      throw new Error(await page.locator('body').ariaSnapshot(), { cause: error })
    } finally { await page.close() }
    assert.equal((await select(session, 'automatic')).kind, 'success')

    risk = 'abstain'
    await write(session, 'abstained.txt', 'discard')
    await missing(join(work, 'abstained.txt'))
    assert.equal((await status(session)).last?.outcome, 'manual')
    assert.equal(await probe('manual'), 1)
    risk = 'low'
    const outside = join(runDirectory, 'outside.txt')
    await write(session, outside, 'discard')
    await missing(outside)
    assert.equal(calls.length, 3)
    assert.equal(await probe('manual'), 2)

    const native = await probe('start', { preset: 'standard' })
    assert.equal((await select(native, 'automatic')).kind, 'success')
    await write(native, 'original-tool.txt', 'discard')
    await missing(join(work, 'original-tool.txt'))
    assert.equal(calls.length, 3)
    assert.equal((await status(native)).last?.reason, 'unsupported')
    await probe('close', native)

    const auditFailure = await probe('start', { preset: 'atlas-role-standard' })
    assert.equal((await select(auditFailure, 'automatic')).kind, 'success')
    const unaudited = write(auditFailure, 'audit-failed.txt', 'discard')
    try {
      assert.equal(await Promise.race([auditPending.promise.then(() => 'sent'), unaudited.then(() => 'settled')]), 'sent')
      await probe('failAudit', auditFailure)
      releaseAudit.resolve()
      await unaudited
      await missing(join(work, 'audit-failed.txt'))
      assert.equal((await status(auditFailure)).error, 'audit-unavailable')
    } finally {
      releaseAudit.resolve()
      await probe('failAudit', { sessionId: null })
    }
    await probe('close', auditFailure)

    const timeout = write(session, 'timeout.txt', 'discard')
    await Promise.race([held.promise, timeout])
    await timeout
    await missing(join(work, 'timeout.txt'))
    assert.equal(calls.length, 5)

    const raced = await probe('start', { preset: 'atlas-role-standard' })
    assert.equal((await select(raced, 'automatic')).kind, 'success')
    await probe('holdWrite')
    const delayed = write(raced, 'dispatch-race.txt', 'discard')
    try {
      assert.equal(await Promise.race([probe('waitForWrite').then(() => 'entered'), delayed.then(() => 'settled')]), 'entered')
      await probe('readOnly', raced)
    } finally { await probe('releaseWrite') }
    await delayed
    await missing(join(work, 'dispatch-race.txt'))
    assert.equal(calls.length, 6)
    await probe('close', raced)

    const events = () => call(host, 'session/events', { request: { address: { kind: 'session', ...session }, maxMessages: 150 } })
    const recorded = JSON.stringify(await events())
    assert.match(recorded, /plugin:atlas-decision-audit\/file-review/u)
    assert.match(recorded, /plugin:atlas-decision-audit\/choice/u)
    await probe('close', session)
    await stop()
    const unloadPatch = join(runDirectory, 'unload.overlay.yml')
    const overlay = JSON.parse(await readFile(patch, 'utf8'))
    overlay[0].config.timeoutMs = 30000
    await writeFile(unloadPatch, JSON.stringify(overlay), { flag: 'wx' })
    host = await start(unloadPatch)
    assert.equal((await status(session)).mode, 'off')
    assert.ok(JSON.stringify(await events()).includes('plugin:atlas-decision-audit/file-review'))
    const departing = await probe('start', { preset: 'atlas-role-standard' })
    assert.equal((await select(departing, 'automatic')).kind, 'success')
    const inFlight = request(host, 'atlasApprovalProbe/mutate', { ...departing, tool: 'write', args: { file_path: 'unload.txt', content: 'discard' } })
    assert.equal(await Promise.race([unloading.promise.then(() => 'request-started'), inFlight.then(() => 'settled')]), 'request-started')
    const removal = await call(host, 'pluginManager/removeBundle', { name: bundle })
    assert.equal(removal.application, 'applied')
    release.resolve()
    await inFlight
    await missing(join(work, 'unload.txt'))
    assert.equal((await request(host, 'atlasApproval/status', { request: session })).result?.error?.code, 'gateway/definition-unavailable')
    assert.ok(JSON.stringify(await events()).includes('plugin:atlas-decision-audit/file-review'))
    console.log(JSON.stringify({ reviewCommand: true, toolPurposeRequired: true, actualConfinedWriteAndEdit: true,
      nativeHeaderMenu: true, abstentionKeptHumanApproval: true, outsidePathNeverSentToJev: true, originalToolUnsupported: true, timedOutWithoutWrite: true,
      readOnlyChangedBeforeMutation: true, missingAuditPreventedWrite: true, reviewOffAfterRestart: true,
      hotRemoval: removal.application, inFlightReviewCancelled: true,
      auditReadableWithoutBundle: true }, null, 2))
  } finally {
    release.resolve()
    await stop()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
}
