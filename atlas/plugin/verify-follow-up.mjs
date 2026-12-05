import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'
const expected = 'Can you compare the two trail routes?'
const atlasTrajectoryName = 'Atlas Trajectory'

async function openAtlasTrajectory(page) {
  const tab = page.getByRole('tab', { name: atlasTrajectoryName, exact: true })
  if (await tab.isVisible()) await tab.click()
  else {
    await page.getByRole('button', { name: 'More conversation views', exact: true }).click()
    await page.getByText(atlasTrajectoryName, { exact: true }).click()
  }
}

async function verifyColdTrajectory({ browser, host, first, call, request }) {
  const page = await browser.newPage({ locale: 'en-US' })
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }), dialog => dialog.getByRole('button', { name: 'Close', exact: true }).click())
  try {
    await page.goto(host.launchUrl)
    const row = page.locator('[data-row-key="session:' + first + '"]')
    if (!(await row.isVisible())) await page.getByRole('treeitem', { name: 'Ungrouped', exact: true }).click()
    await row.click()
    const nativeTab = page.getByRole('tab', { name: 'Trajectory', exact: true })
    await nativeTab.waitFor()
    await openAtlasTrajectory(page)
    const failedCommand = page.getByRole('row', { name: 'Command, /compact invalid-range', exact: true })
    const stylesheet = page.locator(`style[data-plugin="${bundle}"][data-plugin-css$="/TrajectoryTable.module.css"]`)
    await failedCommand.waitFor()
    await stylesheet.waitFor({ state: 'attached' })
    const codingView = enabled => call(host, 'settings/update', { ns: 'ui-settings', patch: { enabled } })
    await codingView(false)
    await nativeTab.waitFor({ state: 'hidden' })
    await failedCommand.waitFor({ state: 'hidden' })
    assert.equal(await page.getByText(atlasTrajectoryName, { exact: true }).count(), 0)
    await codingView(true)
    await nativeTab.waitFor()
    await openAtlasTrajectory(page)
    await failedCommand.waitFor()
    assert.equal((await call(host, 'pluginManager/removeBundle', { name: bundle })).application, 'applied')
    assert.equal((await request(host, 'atlasSuggestions/generate', { sessionId: first, turn: 3 })).result?.error?.code,
      'gateway/definition-unavailable')
    await failedCommand.waitFor({ state: 'hidden' })
    await stylesheet.waitFor({ state: 'detached' })
    assert.equal(await page.getByText(atlasTrajectoryName, { exact: true }).count(), 0)
    await nativeTab.click()
    await page.getByRole('button', { name: /compaction/iu }).first().waitFor()
  } catch (error) {
    throw new Error(await page.locator('body').ariaSnapshot(), { cause: error })
  } finally { await page.close() }
}

/** 在原版 profile 验证追问、审计、草稿采纳、取消和卸载。 */
export async function verifyFollowUp({ browser, start, stop, cli, request, call, acknowledgePreview, tarball, runDirectory, redact }) {
  const patch = join(runDirectory, 'follow-up.overlay.yml')
  await writeFile(patch, JSON.stringify([{ insert: [
    { id: 'atlas-follow-up-probe', name: fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/follow-up-probe.mjs', import.meta.url)) },
  ] }]), { flag: 'wx' })
  await start()
  await stop()
  const install = () => cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  install()
  let host = await start(patch)
  const probe = (method, args) => call(host, 'atlasFollowUpProbe/' + method, args)
  const observed = () => probe('observed')
  const generate = (sessionId, turn) => call(host, 'atlasSuggestions/generate', { sessionId, turn })
  const wait = async (predicate) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const value = await observed()
      if (predicate(value)) return value
      await delay(100)
    }
    throw new Error('The expected model observation did not arrive')
  }
  const first = await probe('start'), second = await probe('start')
  assert.equal(await probe('send', { sessionId: first, text: 'Plan an easy hike.' }), 1)
  assert.equal(await probe('send', { sessionId: second, text: 'OTHER_CONVERSATION_FIXTURE' }), 1)
  assert.equal((await request(host, 'atlasSuggestions/generate', { sessionId: first, turn: 1 }, false)).status, 401)
  assert.equal(await generate(first, 1), null)
  await acknowledgePreview(host)
  const page = await browser.newPage({ locale: 'en-US' })
  const errors = []
  page.on('pageerror', error => { errors.push(redact(error.message)) })
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Get started', exact: true }), dialog => dialog.getByRole('button', { name: 'Close', exact: true }).click())
  try {
    await page.goto(host.launchUrl)
    const row = id => page.locator('[data-row-key="session:' + id + '"]')
    if (!(await row(first).count())) await page.getByRole('treeitem', { name: 'Ungrouped', exact: true }).click({ timeout: 20000 })
    const open = async (id) => {
      await row(id).click({ timeout: 20000 })
      await page.locator('[data-composer-input]').first().waitFor()
    }
    const card = page.getByRole('group', { name: 'Suggested follow-up', exact: true })
    const editor = page.locator('[data-composer-input]').first()
    await open(first)
    assert.equal(await card.count(), 0)
    assert.equal(await probe('send', { sessionId: first, text: 'Which route has less climbing?' }), 2)
    await card.getByText(expected, { exact: true }).waitFor()
    const result = await observed()
    assert.equal(result.requests.length, 1)
    assert.match(result.requests[0].text, /Which route has less climbing\?/u)
    assert.doesNotMatch(result.requests[0].text, /OTHER_CONVERSATION_FIXTURE/u)
    assert.equal(await generate(first, 2), expected)
    assert.equal(await generate(first, 1), null)
    const auditId = result.audits[0][0]
    const saved = await probe('audit', { id: auditId })
    assert.equal(saved.origin, 'subagent')
    assert.equal(saved.parent, first)
    assert.equal(saved.message, 'atlas-input-suggestion')
    assert.equal(saved.usage.inputTokens, 30)
    const native = await call(host, 'session/list', { _request: {} })
    assert.ok(native.items.some(row => row.sessionId === first))
    assert.ok(!native.items.some(row => row.sessionId === auditId))

    const commands = page.getByRole('button', { name: 'Add files or run commands', exact: true })
    const triggerMenu = page.getByRole('listbox', { name: 'Trigger suggestions', exact: true })
    await commands.click()
    await triggerMenu.waitFor()
    await editor.press('Escape')
    await triggerMenu.waitFor({ state: 'hidden' })
    await card.getByText(expected, { exact: true }).waitFor()

    await page.setViewportSize({ width: 390, height: 844 })
    const use = card.getByRole('button', { name: 'Use suggestion', exact: true })
    const dismiss = card.getByRole('button', { name: 'Dismiss suggestion', exact: true })
    await card.getByText(expected, { exact: true }).waitFor()
    await dismiss.waitFor()
    const bounds = await dismiss.boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390)
    assert.equal(await use.getAttribute('aria-keyshortcuts'), 'Tab')
    await editor.focus()
    await editor.evaluate(element => {
      const options = { bubbles: true, cancelable: true }
      element.dispatchEvent(new CompositionEvent('compositionstart', options))
      element.dispatchEvent(new KeyboardEvent('keydown', { ...options, key: 'Tab', isComposing: true }))
      element.dispatchEvent(new CompositionEvent('compositionend', options))
      element.dispatchEvent(new KeyboardEvent('keydown', { ...options, key: 'Escape' }))
    })
    await card.getByText(expected, { exact: true }).waitFor()
    assert.equal((await editor.innerText()).trim(), '')
    await editor.press('Shift+Tab')
    assert.equal(await editor.evaluate(element => element.ownerDocument.activeElement === element), false)
    await card.getByText(expected, { exact: true }).waitFor()
    await editor.press('Tab')
    await card.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 1280, height: 720 })
    assert.equal(await editor.evaluate(element => element.ownerDocument.activeElement === element), true)
    assert.equal((await editor.innerText()).trim(), expected)
    await editor.fill('Review the first walking route.')
    await editor.press('Tab')
    assert.equal(await editor.evaluate(element => element.ownerDocument.activeElement === element), false)
    assert.equal((await editor.innerText()).trim(), 'Review the first walking route.')
    const before = await call(host, 'session/events', { request: { address: { kind: 'session', sessionId: first }, maxMessages: 30 } })
    assert.doesNotMatch(JSON.stringify(before), /Review the first walking route|Can you compare the two trail routes/u)
    await probe('hold', { active: true })
    await editor.click()
    await editor.press('ControlOrMeta+A')
    await editor.press('Backspace')
    await page.getByRole('button', { name: 'Send message', exact: true }).and(page.locator('button:disabled')).waitFor()
    assert.equal(await probe('send', { sessionId: first, text: 'What about the weather?' }), 3)
    await wait(value => value.requests.some(row => row.turn === 3))
    await open(second)
    await wait(value => value.requests.some(row => row.turn === 3 && row.cancelled))
    assert.equal(await card.count(), 0)
    await probe('hold', { active: false })
    await open(first)
    await card.getByText(expected, { exact: true }).waitFor()
    await editor.press('Escape')
    await card.waitFor({ state: 'hidden' })
    assert.equal((await editor.innerText()).trim(), '')
    assert.equal(await editor.evaluate(element => element.ownerDocument.activeElement === element), true)
    console.log('Stock Chromium passed the composer keys, native menu priority, IME, and narrow layout checks.')
    const compacted = await probe('compact', { sessionId: first })
    assert.ok(compacted.command < compacted.summary && compacted.summary < compacted.completion)
    const rejected = await probe('rejectCompact', { sessionId: first })
    await page.getByRole('tab', { name: 'Trajectory', exact: true }).click()
    await page.getByRole('button', { name: /compaction/iu }).first().waitFor({ timeout: 15000 })
    await openAtlasTrajectory(page)
    const commandRows = page.locator('tr[data-kind="command"]')
    const success = page.getByRole('row', { name: 'Command, /compact', exact: true })
    const failure = page.getByRole('row', { name: 'Command, /compact invalid-range', exact: true })
    await success.waitFor()
    await failure.waitFor()
    assert.equal(await commandRows.count(), 2)
    assert.ok((await success.innerText()).includes(compacted.output))
    assert.ok((await failure.innerText()).includes(rejected))
    assert.equal(await failure.getAttribute('data-error'), 'true')
    await failure.click()
    const details = page.getByRole('tablist', { name: 'Event details', exact: true })
    await details.getByRole('tab', { name: 'Result', exact: true }).click()
    await page.getByRole('tabpanel').getByText(rejected, { exact: true }).waitFor()
    assert.deepEqual(errors, [])
    const removal = await call(host, 'pluginManager/removeBundle', { name: bundle })
    assert.ok(['applied', 'restart-required'].includes(removal.application), JSON.stringify(removal))
    if (removal.application === 'applied') {
      const afterRemoval = await request(host, 'atlasSuggestions/generate', { sessionId: first, turn: 3 })
      assert.ok(afterRemoval.status === 404 || afterRemoval.result?.error?.code === 'gateway/definition-unavailable',
        JSON.stringify(afterRemoval))
    }
    await page.close()
    await stop()
    assert.ok(!cli('--profile', 'web', '--dump-config').includes(bundle))
    host = await start(patch)
    const coldRemoval = await request(host, 'atlasSuggestions/generate', { sessionId: first, turn: 3 })
    assert.ok(coldRemoval.status === 404 || coldRemoval.result?.error?.code === 'gateway/definition-unavailable',
      JSON.stringify(coldRemoval))
    assert.equal((await probe('audit', { id: auditId })).parent, first)
    await stop()
    install()
    host = await start(patch)
    assert.equal(await generate(first, 3), expected)
    await stop()
    host = await start()
    await verifyColdTrajectory({ browser, host, first, call, request })
    console.log(JSON.stringify({ authenticatedRemote: true, twoTurnsRequired: true, browserEditableDraft: true, narrowKeyboardAcceptance: true,
      currentSessionOnly: true, passiveAuditAndUsage: true, discardedOnSwitch: true, escapedWithoutDraft: true,
      nativeCommandMenuHasEscapePriority: true, imeAndReverseFocusNavigationPreserved: true, tabNavigatesWithExistingDraft: true,
      nativeCommandAndCompactionLogged: true, nativeCompactionVisibleInTrajectory: true, atlasCommandRowsAndFailureDetails: true,
      codingViewPreferenceHonored: true, coldCommandHistoryAndNativeViewAfterRemoval: true,
      removalWithLiveAgents: removal.application, idleHotRemoval: 'applied',
      auditReadableAfterRemoval: true, generatedFromColdSessionAfterReinstall: true }, null, 2))
  } catch (error) {
    const ui = page.isClosed() ? '' : await page.locator('body').ariaSnapshot()
    throw new Error(redact(JSON.stringify(errors) + '\n' + ui + '\n' + host.diagnostics()), { cause: error })
  } finally { if (!page.isClosed()) await page.close() }
}
