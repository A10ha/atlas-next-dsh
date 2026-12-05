/** 真实 SDK profile 驱动已认证 Bot 输入、去重与可回放 Session。 */
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-atlas-channels'
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'
import { parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
import {
  assertPersistedSessionVersion, formatSystemPromptSnapshot, formatToolSchemasSnapshot,
  latestPersistedSessionPaths, materializeProfilePatch, normalizeSessionSnapshots,
  normalizedHeaders, normalizedSystemPrompts, normalizedToolSchemas, parseSnapshotManifest,
  redactSessionSnapshotIds, REPLAY_CREDENTIAL_ENV, scrubSessionSnapshot, sessionFixtureName,
  sessionHeaderVersion, tokenizeSessionFixtureCwd,
} from '@deepseek-ai/dsh-session-snapshot'

const dir = fileURLToPath(new URL('./atlas-channels/', import.meta.url))
const author = process.env.DSH_ATLAS_AUTHOR === '1'
it('replays authenticated Atlas Bot input and replies through the shipped SDK profile', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'atlas-channels-sdk-')))
  const home = join(cwd, '.dsh')
  const profile = 'sdk'
  const id = 'fixture-root-session'
  const manifest = parseSnapshotManifest(await readFile(join(dir, 'snapshot.yml'), 'utf8'))
  expect(manifest.recording).toBe('authored')
  const fixturePath = join(dir, sessionFixtureName(0, SESSION_FORMAT_VERSION))
  const fixture = author ? undefined : await readFile(fixturePath, 'utf8')
  const tasks = author ? ['Initialize Atlas channel scenario']
    : parseSessionLog(fixture ?? '').flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user'
      ? [event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')] : [])
  expect(tasks).toHaveLength(1)
  const patchRoot = join(cwd, '.patches')
  await mkdir(patchRoot)
  const patches = ['cordis.yml', author ? 'author.cordis.yml' : 'cordis.snapshot.yml']
    .map((name, index) => materializeProfilePatch(join(dir, name), cwd, profile, patchRoot, index))
  const replay = join(cwd, 'input-session.jsonl')
  if (fixture !== undefined) await writeFile(replay, fixture.replaceAll('{{cwd}}', cwd))
  const harness = new DeepSeekHarness({
    profile, patches, dshHome: home, processCwd: cwd, cwd, provider: 'atlas-controlled', model: 'atlas-test',
    initializeTimeoutMs: 110000, requestTimeoutMs: 110000,
    env: { ...REPLAY_CREDENTIAL_ENV, DSH_TELEMETRY_DISABLED: '1', DSH_AGENTS_HOME: join(cwd, '.agents'),
      DSH_SNAPSHOT: 'replay', DSH_SNAPSHOT_PROVIDER: 'atlas-controlled', DSH_SNAPSHOT_MODEL: 'atlas-test',
      ...(fixture === undefined ? {} : { DSH_SNAPSHOT_FILE: replay }),
    },
  })
  try {
    await harness.start()
    const session = harness.session(id)
    const result = await session.run(tasks[0] ?? '')
    expect(result.finishReason).toBe('completed')
    expect(result.finalResponse).toBe('Atlas channel initialized.')
    await vi.waitFor(async () => {
      const evidence = JSON.parse(await readFile(join(home, 'channels-evidence.json'), 'utf8')) as {
        statuses: string[]; replies: { text: string; replyTo: string }[]; sessionId: string; sessionIds: string[]; duplicateSuppressed: boolean; pausedRecorded: boolean; failures: string[]
      }
      expect(evidence).toMatchObject({ statuses: ['delivered', 'desktop', 'delivered', 'delivered'], sessionId: id, duplicateSuppressed: true, pausedRecorded: true, failures: [] })
      expect(evidence.sessionIds).toEqual([id])
      expect(evidence.replies).toEqual([
        { text: 'Which report format? Reply Summary or Full report.', replyTo: 'synthetic-message-1' },
        { text: expect.stringContaining('确认 '), replyTo: 'synthetic-message-2' },
        { text: 'Atlas channel reply verified.', replyTo: 'synthetic-message-4' },
      ])
    }, { timeout: 30000, interval: 100 })
    expect(await readFile(join(home, 'permission-effect.txt'), 'utf8')).toBe('approved')
    await harness.close()
    const sessionsRoot = join(home, 'sessions')
    const paths = latestPersistedSessionPaths(await readdir(sessionsRoot, { recursive: true })).map(path => join(sessionsRoot, path))
    const logs = await Promise.all(paths.map(async path => ({ path, content: await readFile(path, 'utf8') })))
    const selected = logs.find(log => (JSON.parse(log.content.split('\n')[0] ?? '{}') as { id?: string }).id === id)
    if (selected === undefined) throw new Error('SDK did not persist the channel Session')
    const raw = selected.content
    assertPersistedSessionVersion(basename(selected.path), raw)
    const events = parseSessionLog(raw)
    expect(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'atlas-channel')).toHaveLength(2)
    expect(events.filter(event => event.type === 'assistant/message')).toHaveLength(5)
    expect(events.find(event => event.type === 'approval/decided')?.data).toMatchObject({ outcome: 'allowed-once' })
    const questionResult = events.find(event => event.type === 'tool/result' && event.data.error?.code === 'CHANNEL_INTERACTION_UNAVAILABLE')
    expect(questionResult?.data).toMatchObject({ message: { isError: true }, error: { code: 'CHANNEL_INTERACTION_UNAVAILABLE' } })
    const context = { sessionIds: [id], cwd }
    const prompts = normalizedSystemPrompts(raw, context)
    const schemas = normalizedToolSchemas(raw, context)
    const promptText = formatSystemPromptSnapshot(prompts[0] ?? '', prompts.slice(1))
    const schemaText = formatToolSchemasSnapshot(schemas[0] ?? [], schemas.slice(1))
    if (author) {
      const normalized = redactSessionSnapshotIds([scrubSessionSnapshot(tokenizeSessionFixtureCwd(raw))])[0]
      if (normalized === undefined) throw new Error('No authored channel Session')
      await writeFile(join(dir, sessionFixtureName(0, sessionHeaderVersion(raw, 'Atlas channel authored recording'))), normalized)
      await writeFile(join(dir, 'system-prompt.expected.md'), promptText)
      await writeFile(join(dir, 'tool-schemas.expected.json'), schemaText)
      await writeFile(join(dir, 'snapshot.yml'), `version: 1\nscenario: atlas-channels\nprofile: sdk\ncomposition: sdk-atlas-channels\nrecording: authored\nheader:\n  class: sdk-atlas-channels\n  pin: true\n  changes: ${normalizedHeaders(raw, context).length - 1}\n  promptChanges: ${prompts.length - 1}\n`)
    } else {
      expect(normalizeSessionSnapshots([raw], context)).toEqual(normalizeSessionSnapshots([fixture ?? ''], { cwd: '{{cwd}}', sessionIds: ['{{session:1}}'] }))
      expect(promptText).toBe(await readFile(join(dir, 'system-prompt.expected.md'), 'utf8'))
      expect(schemaText).toBe(await readFile(join(dir, 'tool-schemas.expected.json'), 'utf8'))
    }
  } finally { await harness.close(); await rm(cwd, { recursive: true, force: true }) }
}, 120000)
