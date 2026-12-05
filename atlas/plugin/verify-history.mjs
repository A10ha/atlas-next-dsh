import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'
const endpoint = 'atlasHistory/searchMessages'
const keyword = '行程資料'
const initial = { query: keyword, kind: 'all', role: 'user' }

function dismissedNativeSidebarOpening(message) {
  return /^Sidebar Session opening failed: Error: Session reference "[^"\n]+" is released\n/u.test(message) &&
    message.includes('at ClientSessionReference.release (') && message.includes('at SidebarSessionView.dispose (')
}

/** 同一浏览器帧中检查短暂高亮的唯一性、消息身份和滚动位置。 */
function waitForFocusedUserMessage(page, sessionId, seq, text) {
  return page.waitForFunction(({ sessionId, seq, text }) => {
    const transcript = document.querySelector(`[data-conversation-session="${CSS.escape(sessionId)}"] [data-conversation-scroll]`)
    const marked = transcript?.querySelectorAll('[data-atlas-message-highlight]')
    if (marked?.length !== 1) return false
    const [row] = marked
    if (row.getAttribute('data-atlas-message-highlight') !== String(seq)) return false
    if (row.querySelector('[data-message-bubble]')?.textContent?.trim() !== text) return false
    const bounds = row.getBoundingClientRect()
    const scrollport = transcript.getBoundingClientRect()
    return bounds.bottom > scrollport.top && bounds.top < scrollport.bottom
  }, { sessionId, seq, text })
}

/** 从未安装时生成的原生历史验证冷索引、权限、分页和浏览器。 */
export async function verifyHistory({ browser, start, stop, cli, request, call, acknowledgePreview, tarball, runDirectory, redact }) {
  const patch = join(runDirectory, 'history.overlay.yml')
  await writeFile(patch, JSON.stringify([{ insert: [
    { id: 'atlas-history-probe', name: fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/history-probe.mjs', import.meta.url)) },
  ] }]), { flag: 'wx' })
  let host = await start(patch)
  const probe = (method, args) => call(host, 'atlasHistoryProbe/' + method, args)
  const seed = (kind, messages) => probe('seed', { kind, messages })
  const duplicate = '共享行程資料 重複'
  const first = await seed('first', [duplicate, ...Array.from({ length: 19 }, (_, i) => '共享行程資料 ' + (i + 1)), duplicate,
    ...Array.from({ length: 55 }, (_, i) => '分頁對照 ' + i)])
  first.matches = first.matches.filter(row => row.text.includes(keyword))
  const second = await seed('second', [
    '私有行程資料 https://example.invalid/route',
    '私有行程資料 ![地圖](./route.png)',
    '私有行程資料 [記錄](./route.md)',
  ])
  const audit = await seed('audit', ['內部行程資料'])
  await call(host, 'session/rename', { request: { sessionId: first.id, title: 'Trail fixture history' } })
  await call(host, 'workspace/create', { request: { path: first.cwd } })
  await stop()
  const install = () => cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  install()
  host = await start(patch)
  const search = overrides => call(host, endpoint, { request: { ...initial, ...overrides } })
  assert.equal(await probe('indexStatus'), 'undefined')
  assert.equal((await request(host, endpoint, { request: initial }, false)).status, 401)

  const firstPage = await search({ limit: 20 })
  assert.equal(firstPage.items.length, 20)
  assert.ok(firstPage.nextCursor)
  const next = await search({ limit: 20, cursor: firstPage.nextCursor })
  assert.equal(next.items.length, 4)
  const all = [...firstPage.items, ...next.items]
  assert.equal(new Set(all.map(row => row.sessionId + '/' + row.seq)).size, 24)
  assert.ok(!all.some(row => row.sessionId === audit.id))
  const firstRows = all.filter(row => row.sessionId === first.id)
  assert.deepEqual(firstRows.map(row => row.seq).sort((left, right) => left - right), first.matches.map(row => row.seq))
  assert.ok(firstRows.every(row => row.title === 'Trail fixture history'))
  assert.ok(firstRows[0].snippet.includes(keyword))
  const guest = await probe('guest', { sessionId: first.id, query: { ...initial, limit: 20 } })
  assert.ok(guest.items?.length === 20, JSON.stringify(guest))
  assert.ok(guest.items.every(row => row.sessionId === first.id))
  const tail = await probe('guest', { sessionId: first.id, query: { ...initial, limit: 20, cursor: guest.nextCursor } })
  assert.equal(tail.items.length, 1)
  assert.ok(tail.items.every(row => row.sessionId === first.id))
  assert.equal((await probe('guest', { sessionId: first.id, query: { ...initial, sessionIds: [second.id] } })).items.length, 0)

  for (const [kind, marker] of [['link', 'example.invalid'], ['image', '地圖'], ['file', '記錄']]) {
    const result = await search({ kind, cwd: second.cwd, query: '' })
    assert.equal(result.items.length, 1)
    assert.ok(result.items[0].kinds.includes(kind))
    assert.ok(result.items[0].snippet.includes(marker))
  }
  const startAt = Math.min(...first.matches.map(row => row.time)), endAt = Math.max(...first.matches.map(row => row.time))
  assert.equal((await search({ cwd: first.cwd, from: startAt, to: endAt, limit: 50 })).items.length, 21)
  const answers = await search({ role: 'assistant', sessionIds: [first.id], limit: 50 })
  assert.equal(answers.items.length, 21)
  assert.ok(answers.items.every(row => row.role === 'assistant'))
  const fixedScope = { ...initial, sessionIds: [first.id], limit: 20 }
  const fixedPage = await search(fixedScope)
  const changed = await seed('first', ['更新的行程資料'])
  assert.ok(changed.id !== first.id)
  const stale = await request(host, endpoint, { request: { ...fixedScope, cursor: fixedPage.nextCursor } })
  assert.equal(stale.result?.error?.details?.code, 'SESSION_QUERY_STALE_CURSOR')
  const changedScope = await request(host, endpoint, { request: { ...initial, limit: 20, cursor: firstPage.nextCursor } })
  assert.equal(changedScope.result?.error?.details?.code, 'SESSION_QUERY_INVALID_CURSOR')
  const materialSource = { sessionId: first.id, ...first.answers[0] }
  const { seq: sourceSeq, ...address } = materialSource
  const note = await call(host, 'atlasWorkbench/captureAnswer', { ...address, id: randomUUID() })
  assert.equal(note.source.messageId, materialSource.messageId)
  assert.equal(await call(host, 'atlasWorkbench/sourceAnswerSeq', address), sourceSeq)
  assert.equal((await request(host, 'atlasWorkbench/sourceAnswerSeq', address, false)).status, 401)
  assert.equal((await request(host, 'atlasWorkbench/sourceAnswerSeq', { ...address, messageId: randomUUID() })).result?.error?.details?.reason, 'missing-answer')
  assert.equal(await probe('sourceGuest', { visibleId: first.id, ...address }), sourceSeq)
  const denied = await request(host, 'atlasHistoryProbe/sourceGuest', { visibleId: second.id, ...address })
  assert.equal(denied.result?.error?.code, 'remote-access/denied')
  const [firstDuplicate, lastDuplicate] = first.matches.filter(row => row.text === duplicate)
  const createMemory = async (title, message, refSeq) => {
    const saved = await call(host, 'atlasMemory/create', { request: {
      kind: 'fact', scope: { kind: 'personal' }, title, text: title, candidate: false,
      source: { text: duplicate, label: 'Trail fixture source', sessionId: first.id, messageId: message.messageId,
        ...(refSeq === undefined ? {} : { refs: [{ kind: 'conversation', id: randomUUID(), version: 'fixture',
          sessionId: first.id, messageId: message.messageId, seq: refSeq }] }) },
    } })
    assert.equal(saved.ok, true, JSON.stringify(saved))
  }
  await createMemory('Saved source with sequence', firstDuplicate, firstDuplicate.seq)
  await createMemory('Saved source with legacy identity', lastDuplicate)
  await createMemory('Saved source with mismatched identity', firstDuplicate, lastDuplicate.seq)
  console.log('Cold history, result pagination, message identity and scoped Gateway reads passed.')

  await stop()
  host = await start()
  await acknowledgePreview(host)
  const errors = []
  const sourceDiagnostics = []
  let nativeSidebarReleasedViews = 0
  let browserReleasedDuringRemoval
  let clientPresentOnReload
  const openPage = async () => {
    const page = await browser.newPage({ locale: 'en-US' })
    page.on('pageerror', error => { errors.push(redact(error.message)) })
    page.on('console', message => {
      const content = message.text()
      if (message.type() === 'error' && dismissedNativeSidebarOpening(content)) nativeSidebarReleasedViews++
      else if (message.type() === 'error' || message.type() === 'warning') errors.push(redact(content))
      if (content.includes('could not open source')) sourceDiagnostics.push(redact(content))
    })
    return page
  }
  const visit = async page => {
    await page.goto(host.launchUrl)
    // 每个页面使用独立浏览器存储和无凭据的原版配置。先结束首次登录，避免弹窗在点击时接管页面。
    const onboarding = page.getByRole('dialog', { name: 'Get started', exact: true })
    await onboarding.getByRole('button', { name: 'Close', exact: true }).click()
    await onboarding.waitFor({ state: 'hidden' })
  }
  let page = await openPage()
  try {
    for (const [title, target] of [
      ['Saved source with sequence', firstDuplicate],
      ['Saved source with legacy identity', lastDuplicate],
      ['Saved source with mismatched identity', undefined],
    ]) {
      await visit(page)
      await page.getByRole('button', { name: 'Memory library', exact: true }).click()
      await page.getByRole('list', { name: 'Memory and materials', exact: true }).getByRole('button', { name: title }).click()
      await page.getByRole('button', { name: 'View source', exact: true }).click()
      const citation = page.getByRole('region', { name: 'View source', exact: true })
      const openSource = citation.getByRole('button', { name: 'Open source message', exact: true })
      const failure = page.getByText('The source message could not be opened. The saved excerpt is still available.', { exact: true })
      const transcript = page.locator(`[data-conversation-session="${first.id}"] [data-conversation-scroll]`)
      if (target === undefined) {
        await openSource.click()
        await failure.waitFor()
        await citation.getByText(duplicate, { exact: true }).waitFor()
        assert.equal(await transcript.count(), 0)
      } else {
        await Promise.all([openSource.click(), waitForFocusedUserMessage(page, first.id, target.seq, duplicate)])
        assert.equal(await failure.count(), 0, sourceDiagnostics.join(' '))
      }
      await page.close()
      page = await openPage()
    }
    console.log('Chromium opened sequenced and legacy memory sources and preserved a mismatched excerpt.')
    await visit(page)
    await page.getByRole('button', { name: 'Memory library', exact: true }).click()
    const collection = page.getByRole('region', { name: 'Memory and materials', exact: true })
    await collection.getByRole('button', { name: 'All', exact: true }).click()
    await collection.getByRole('button', { name: note.title }).click()
    const material = page.getByRole('complementary', { name: 'Material details', exact: true })
    await material.getByText('Original answer', { exact: true }).click()
    await material.getByRole('button', { name: 'Open source conversation', exact: true }).click()
    const sourceChat = page.locator(`[data-conversation-session="${first.id}"] [data-conversation-scroll]`)
    const markedSource = sourceChat.locator(`[data-atlas-message-highlight="${sourceSeq}"]`)
    const unavailable = page.getByText('The original answer could not be opened. You can still read the saved copy.', { exact: true })
    await markedSource.getByText(note.source.text, { exact: true }).or(unavailable).waitFor()
    assert.equal(await unavailable.count(), 0, `The browser rejected the saved source answer: ${sourceDiagnostics.join(' ')}`)
    assert.equal(await sourceChat.locator(`[data-atlas-message-highlight="${first.answers[1].seq}"]`).count(), 0)
    await page.close()
    page = await openPage()
    await visit(page)
    const sidebarSearch = page.getByRole('button', { name: 'Search chat history', exact: true })
    await sidebarSearch.waitFor()
    assert.equal(await sidebarSearch.count(), 1)
    assert.equal(await page.getByRole('button', { name: 'Search sessions', exact: true }).count(), 0)
    await sidebarSearch.click()
    const searchDialog = page.getByRole('dialog', { name: 'Search chat history', exact: true })
    await searchDialog.getByRole('button', { name: 'Find conversation names', exact: true }).click()
    await searchDialog.waitFor({ state: 'hidden' })
    const titleSearch = page.getByPlaceholder('Search session names', { exact: true })
    await titleSearch.waitFor()
    await titleSearch.press('Escape')
    const nativeRow = page.locator('[data-row-key="session:' + first.id + '"]')
    const ungrouped = page.getByRole('treeitem', { name: 'Ungrouped', exact: true })
    if (!(await nativeRow.isVisible())) await ungrouped.click({ timeout: 15000 })
    await nativeRow.waitFor()
    await nativeRow.click()
    const chat = page.locator(`[data-conversation-session="${first.id}"] [data-conversation-scroll]`)
    await chat.getByText('分頁對照 54', { exact: true }).waitFor()
    assert.equal(await chat.getByText(duplicate, { exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Search chat history', exact: true }).first().click({ timeout: 20000 })
    const dialog = page.getByRole('dialog', { name: 'Search chat history', exact: true })
    const input = dialog.getByRole('textbox', { name: 'Search message content', exact: true })
    await input.fill('共享行程資料')
    const rows = dialog.locator('[data-message-session="' + first.id + '"]')
    await rows.first().waitFor()
    await dialog.getByRole('button', { name: 'Load more', exact: true }).click()
    await rows.nth(20).waitFor()
    assert.equal(await rows.count(), 21)
    assert.equal(await dialog.locator('mark').first().textContent(), '共享行程資料')
    const duplicateRows = rows.filter({ hasText: duplicate })
    assert.equal(await duplicateRows.count(), 2)
    const oldest = first.matches[0].seq
    await Promise.all([
      dialog.locator(`[data-message-session="${first.id}"][data-message-seq="${oldest}"]`).click(),
      waitForFocusedUserMessage(page, first.id, oldest, duplicate),
    ])
    await dialog.waitFor({ state: 'hidden' })
    const trajectory = page.getByRole('tab', { name: 'Trajectory', exact: true })
    await trajectory.click()
    assert.equal(await trajectory.getAttribute('aria-selected'), 'true')
    await page.getByRole('button', { name: 'Search chat history', exact: true }).last().click()
    await dialog.getByRole('combobox', { name: 'Search scope', exact: true }).getByText('Current conversation', { exact: true }).waitFor()
    await input.fill(keyword)
    await dialog.getByRole('combobox', { name: 'Sender', exact: true }).click()
    await page.getByRole('option', { name: 'Assistant', exact: true }).click()
    const reply = answers.items[0]
    await dialog.locator(`[data-message-session="${first.id}"][data-message-seq="${reply.seq}"]`).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await page.getByRole('tab', { name: 'Chat', exact: true }).getAttribute('aria-selected'), 'true')
    await chat.locator(`[data-atlas-message-highlight="${reply.seq}"]`).getByText('受控模型回覆：行程資料已整理。', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Search chat history', exact: true }).last().click()
    await dialog.waitFor()
    const stylesheet = page.locator(`style[data-plugin="${bundle}"][data-plugin-css$="/MessageSearch.module.css"]`)
    const focusStyles = page.locator('style[data-atlas-history-focus]')
    await stylesheet.waitFor({ state: 'attached' })
    await focusStyles.waitFor({ state: 'attached' })
    assert.deepEqual(errors, [])
    console.log('Chromium focused an older duplicate user message and its exact assistant reply.')
    const removed = await call(host, 'pluginManager/removeBundle', { name: bundle })
    assert.equal(removed.application, 'applied')
    assert.equal((await request(host, endpoint, { request: initial })).result?.error?.code, 'gateway/definition-unavailable')
    assert.equal((await request(host, 'atlasWorkbench/sourceAnswerSeq', address)).result?.error?.code, 'gateway/definition-unavailable')
    const entries = page.getByRole('button', { name: 'Search chat history', exact: true })
    browserReleasedDuringRemoval = await stylesheet.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, error => {
      if (error.name !== 'TimeoutError') throw error
      return false
    })
    if (browserReleasedDuringRemoval) {
      assert.equal(await entries.count(), 0)
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await focusStyles.count(), 0)
      assert.equal(await page.locator('[data-atlas-message-highlight]').count(), 0)
    }
    await page.reload()
    const account = page.getByRole('button', { name: 'Account menu', exact: true })
    await account.waitFor()
    clientPresentOnReload = await page.evaluate(name => window.__DSH_BOOT__.entries.some(row => row.id === name), bundle)
    if (!clientPresentOnReload) assert.equal(await stylesheet.count(), 0)
  } catch (error) {
    throw new Error(redact(JSON.stringify([...errors, ...sourceDiagnostics]) + '\n' + await page.locator('body').ariaSnapshot() + '\n' + host.diagnostics()), { cause: error })
  } finally { await page.close() }

  await stop()
  assert.ok(!cli('--profile', 'web', '--dump-config').includes(bundle))
  host = await start()
  const restartedPage = await browser.newPage({ locale: 'en-US' })
  try {
    await restartedPage.goto(host.launchUrl)
    await restartedPage.getByRole('button', { name: 'Account menu', exact: true }).waitFor()
    assert.equal(await restartedPage.evaluate(name => window.__DSH_BOOT__.entries.some(row => row.id === name), bundle), false)
    assert.equal(await restartedPage.getByRole('button', { name: 'Search chat history', exact: true }).count(), 0)
    assert.equal(await restartedPage.locator(`style[data-plugin='${bundle}']`).count(), 0)
    assert.equal(await restartedPage.locator('style[data-atlas-history-focus]').count(), 0)
    assert.equal(await restartedPage.locator('[data-atlas-message-highlight]').count(), 0)
  } finally { await restartedPage.close() }

  await stop()
  install()
  host = await start()
  assert.equal((await search({ sessionIds: [first.id], limit: 50 })).items.length, 21)
  console.log(JSON.stringify({ coldNativeHistory: true, exactChineseAndKinds: true, senderTimeWorkspace: true,
    authorizedBeforePagination: true, auditHidden: true, stableSeq: true, rejectedStaleCursor: true,
    browserNativeNavigation: true, pagedToOlderHit: true, duplicateTextResolvedBySeq: true, assistantMessageFocused: true, switchedFromTrajectory: true,
    materialSourceOpenedExactAnswer: true, materialSourceAccessChecked: true,
    memorySourceOpenedBySequenceAndIdentity: true, legacyMemorySourceOpenedByIdentity: true, mismatchedMemorySourceKeptExcerpt: true,
    originalQueryServicePreserved: true, nativeSidebarReleasedViews, hotRemoval: 'applied', browserReleasedDuringRemoval, clientPresentOnReload,
    browserAndStylesReleasedAfterRestart: true, installAgain: true }, null, 2))
}
