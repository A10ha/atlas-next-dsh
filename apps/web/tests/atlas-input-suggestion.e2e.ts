/** 在 Atlas 聊天中继续一轮已录制的对话，检查追问建议和 Tab 填写。 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { MockAdapter, textResponse } from '../../../packages/core/agent-loop/tests/mock-adapter.ts'
import {
  assertFixtureInventory, compareOrRefreshGolden, launchWebScaffold, readPersistedEvents, seedSession,
  selectedSessionFixture, watchConsole, webSnapshotMode,
} from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const snapshots = fileURLToPath(new URL('../../../snapshots/web/atlas-input-suggestion', import.meta.url))
const model = { provider: 'deepseek-messages', model: 'deepseek-v4-flash' }
const question = 'Which checks should follow the readiness signal?'
const answer = 'Check the health endpoint and compare its response to the readiness signal.'
const suggestion = 'What should the health endpoint return when the app is ready?'

class SuggestionAdapter extends MockAdapter {
  override async listModels(provider: string) { return [{ provider, id: model.model, name: 'Fixture model' }] }
}

it.skipIf(webSnapshotMode() === 'record')('offers a contextual follow-up after two completed turns and accepts it as an editable draft', async () => {
  const scaffold = await launchWebScaffold({ deepSeekMissingCredential: true, profile: { packages: [
    { dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true },
  ] } })
  onTestFinished(() => scaffold.close())
  const adapter = new SuggestionAdapter([textResponse(answer), textResponse(suggestion)])
  const unregister = scaffold.ctx.llm.registerAdapter([model.provider], adapter)
  onTestFinished(unregister)
  await scaffold.ctx.agentDefaultModel.saveSelection(model)
  const seed = await selectedSessionFixture(join(snapshots, '../deepseek-messages-chat/session.v4.jsonl'))
  const id = await seedSession(scaffold, await readFile(seed, 'utf8'), 'atlas-input-suggestion')
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await newEnglishPage(browser)
  onTestFailed(() => saveFailureShot(page, 'atlas-input-suggestion'))
  const console = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl)
  const group = page.locator('[data-row-key^="workspace:"]').first()
  await group.waitFor()
  if (await group.getAttribute('aria-expanded') === 'false') await group.click()
  await page.locator(`[data-row-key="session:${id}"]`).click()
  await page.getByText('MESSAGES_WEB_READY', { exact: true }).waitFor()
  const composer = page.locator('[data-composer-input][contenteditable="true"]:visible')
  const preview = page.locator('[data-composer-follow-up]').getByText(suggestion, { exact: true })
  expect(await preview.isVisible()).toBe(false)
  await composer.fill(question)
  await composer.press('Enter')
  await page.getByText(answer, { exact: true }).waitFor()
  await preview.waitFor()
  expect(await composer.innerText()).toMatch(/^\s*$/u)
  const context = adapter.requests[1]?.messages.flatMap(message =>
    message.content.flatMap(part => part.type === 'text' ? [part.text] : [])).join('\n')
  for (const text of ['MESSAGES_WEB_READY', question, answer]) expect(context).toContain(text)
  const offered = await preview.innerText()
  if (process.env.ATLAS_INPUT_SUGGESTION_EVIDENCE) {
    await page.locator('[data-composer-card]').filter({ has: preview }).screenshot({ path: process.env.ATLAS_INPUT_SUGGESTION_EVIDENCE,
      animations: 'disabled' })
  }
  await composer.focus()
  await composer.press('Shift+Tab')
  expect(await composer.innerText()).toMatch(/^\s*$/u)
  expect(await composer.evaluate(node => node === document.activeElement)).toBe(false)
  await composer.focus()
  await composer.press('Tab')
  await expect.poll(() => composer.innerText()).toBe(suggestion)
  expect(await composer.evaluate(node => node === document.activeElement)).toBe(true)
  await page.keyboard.type(' Include an example.')
  const draft = await composer.innerText()
  expect(draft).toBe(`${suggestion} Include an example.`)
  const events = await readPersistedEvents(scaffold, id)
  const sent = events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user').length
  expect(sent).toBe(2)
  expect(await page.locator('[data-row-key^="session:"]').evaluateAll(rows =>
    rows.map(row => row.getAttribute('data-row-key')))).toEqual([`session:${id}`])
  expect(adapter.requests).toHaveLength(2)
  await compareOrRefreshGolden(join(snapshots, 'composer.expected.md'),
    `Suggestion: ${offered}\nEdited draft: ${draft}\nSent messages: ${sent}`, scaffold.mode)
  await assertFixtureInventory(snapshots, ['composer.expected.md'])
  expect(console.pageErrors).toEqual([])
})
