/** 一句话方法配置、独立 JSON 检查与采纳的真实 SDK 回放。 */
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type { MemorySnapshot } from '@deepseek-ai/dsh-atlas-memory/types'
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'
import { parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
import {
  assertPersistedSessionVersion,
  formatSystemPromptSnapshot,
  formatToolSchemasSnapshot,
  latestPersistedSessionPaths,
  materializeProfilePatch,
  normalizeSessionSnapshots,
  normalizedSystemPrompts,
  normalizedToolSchemas,
  parseSnapshotManifest,
  redactSessionSnapshotIds,
  REPLAY_CREDENTIAL_ENV,
  scrubSessionSnapshot,
  sessionFixtureName,
  sessionFixtureNames,
  sessionHeaderVersion,
  tokenizeSessionFixtureCwd,
} from '@deepseek-ai/dsh-session-snapshot'

const dir = fileURLToPath(new URL('./atlas-method-configuration/', import.meta.url))
const author = process.env.DSH_ATLAS_AUTHOR === '1'
const refresh = process.env.DSH_SNAPSHOT === 'refresh'

it('replays AI method preparation, independent checking and explicit adoption', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'atlas-method-configuration-sdk-')))
  const home = join(cwd, '.dsh')
  const id = 'fixture-root-session'
  const manifest = parseSnapshotManifest(await readFile(join(dir, 'snapshot.yml'), 'utf8'))
  expect(manifest.recording).toBe('authored')
  const fixtures = author
    ? []
    : await Promise.all(sessionFixtureNames(await readdir(dir)).map((name) => readFile(join(dir, name), 'utf8')))
  const primary = fixtures[0]
  const tasks = author
    ? ['Warm up synthetic method session', 'Prepare synthetic method', 'Reuse synthetic method: classify a network error',
        'Describe a synthetic procedure.', 'Remember the previous answer as a procedure for this project.']
    : parseSessionLog(primary ?? '').flatMap((event) =>
        event.type === 'user/message' && event.data.source.kind === 'user'
          ? [event.data.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')]
          : [],
      )
  expect(tasks).toHaveLength(5)
  const patchRoot = join(cwd, '.patches')
  await mkdir(patchRoot)
  const patches = ['cordis.yml', author ? 'author.cordis.yml' : 'cordis.snapshot.yml'].map((name, index) =>
    materializeProfilePatch(join(dir, name), cwd, 'sdk', patchRoot, index),
  )
  const replay = await Promise.all(
    fixtures.map(async (fixture, index) => {
      const path = join(cwd, 'input-session-' + index + '.jsonl')
      await writeFile(path, fixture.replaceAll('{{cwd}}', cwd))
      return path
    }),
  )
  const harness = new DeepSeekHarness({
    profile: 'sdk',
    patches,
    dshHome: home,
    processCwd: cwd,
    cwd,
    provider: 'atlas-controlled',
    model: 'atlas-test',
    initializeTimeoutMs: 110000,
    requestTimeoutMs: 110000,
    env: {
      ...REPLAY_CREDENTIAL_ENV,
      DSH_TELEMETRY_DISABLED: '1',
      DSH_AGENTS_HOME: join(cwd, '.agents'),
      DSH_SNAPSHOT: 'replay',
      DSH_SNAPSHOT_PROVIDER: 'atlas-controlled',
      DSH_SNAPSHOT_MODEL: 'atlas-test',
      ...(replay[0] === undefined
        ? {}
        : { DSH_SNAPSHOT_FILE: replay[0], DSH_SNAPSHOT_CHILD_FILES: replay.slice(1).join(delimiter) }),
    },
  })
  try {
    await harness.start()
    const session = harness.session(id)
    for (const task of tasks) {
      const result = await session.run(task)
      expect(result.finishReason, `${task}: ${JSON.stringify(result)}`).toBe('completed')
      expect(result.finalResponse).toBe(task === 'Describe a synthetic procedure.'
        ? '**When** reviewing a report:\n1. Retain each source ID.\n2. Check each conclusion against its source.' : 'Atlas method checked.')
      if (task === 'Remember the previous answer as a procedure for this project.') {
        const calls = result.events.filter(event => event.type === 'tool/call')
        expect(calls).toHaveLength(1)
        expect(calls[0]?.data.arguments).toBe('{"action":"remember-answer"}')
        const results = result.events.filter(event => event.type === 'tool/result')
        expect(results[0]?.data.message).toMatchObject({ isError: false,
          content: [{ type: 'text', text: expect.stringContaining('"status":"candidate"') }] })
      }
    }
    await harness.close()
    const stored: { global: MemorySnapshot } = JSON.parse(await readFile(join(home, 'storages', 'atlas_memory.json'), 'utf8'))
    const original = '**When** reviewing a report:\n1. Retain each source ID.\n2. Check each conclusion against its source.'
    const captured = stored.global.entries.find(entry => entry.text === original)
    expect(captured).toMatchObject({ kind: 'method', status: 'candidate', scope: { kind: 'project', key: cwd },
      source: { text: original }, validations: [] })
    expect(captured?.source.refs).toHaveLength(3)
    expect(captured?.methodAdoption).toBeUndefined()
    const report: { status: string; validation: string; expectedHidden: boolean; task: string; steps: string[]; withoutChecks: { status: string; origin: string; checks: number } } = JSON.parse(
      await readFile(join(home, 'atlas-method-report.json'), 'utf8'),
    )
    expect(report.withoutChecks).toEqual({ status: 'confirmed', origin: 'review', checks: 0 })
    expect(report.status).toBe('confirmed')
    expect(report.validation).toBe('passed')
    expect(report.expectedHidden).toBe(true)
    expect(report.task).toContain('ETIMEDOUT')
    expect(report.steps.length).toBeGreaterThan(0)

    const sessionsRoot = join(home, 'sessions')
    const logs = await Promise.all(
      latestPersistedSessionPaths(await readdir(sessionsRoot, { recursive: true })).map(async (filename) => {
        const raw = await readFile(join(sessionsRoot, filename), 'utf8')
        assertPersistedSessionVersion(basename(filename), raw)
        const header: { id: string; parentSession?: string; origin?: string; createdAt: number } = JSON.parse(
          raw.split('\n')[0] ?? '{}',
        )
        return { raw, header }
      }),
    )
    expect(logs).toHaveLength(4)
    expect(logs.every(log => log.header.parentSession === undefined)).toBe(true)
    const ordered = logs.sort((a, b) => a.header.createdAt - b.header.createdAt)
    expect(ordered[0]?.header.id).toBe(id)
    const methodInputs = ordered.slice(1).map(log => parseSessionLog(log.raw)
      .flatMap(event => event.type === 'user/message' ? event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []) : []).join(''))
    expect(methodInputs[0]).toContain('ATLAS_METHOD_PREPARATION')
    expect(methodInputs[1]).toContain('Independent task:')
    expect(methodInputs[1]).not.toContain('{"label":"network-timeout","retryable":true}')
    const context = { sessionIds: ordered.map((log) => log.header.id), cwd }
    const prompts = ordered.map((log) => {
      const values = normalizedSystemPrompts(log.raw, context)
      return formatSystemPromptSnapshot(values[0] ?? '', values.slice(1))
    })
    const schemas = ordered.map((log) => {
      const values = normalizedToolSchemas(log.raw, context)
      return formatToolSchemasSnapshot(values[0] ?? [], values.slice(1))
    })
    if (author) {
      const normalized = redactSessionSnapshotIds(
        ordered.map((log, index) => scrubSessionSnapshot(index === 0 ? tokenizeSessionFixtureCwd(log.raw) : log.raw.replaceAll(cwd, '{{cwd}}'))),
      )
      for (const [index, log] of ordered.entries()) {
        await writeFile(
          join(dir, sessionFixtureName(index, sessionHeaderVersion(log.raw, 'Atlas method configuration authored recording'))),
          normalized[index] ?? '',
        )
      }
    } else {
      expect(
        normalizeSessionSnapshots(
          ordered.map((log) => log.raw),
          context,
        ),
      ).toEqual(normalizeSessionSnapshots(fixtures, { cwd: '{{cwd}}', sessionIds: [] }))
    }
    if (author || refresh) {
      const promptChildren: number[] = []
      const schemaChildren: number[] = []
      for (const [index, value] of prompts.entries()) {
        if (index === 0 || value !== prompts[0]) {
          await writeFile(
            join(dir, index === 0 ? 'system-prompt.expected.md' : 'system-prompt.' + index + '.expected.md'),
            value,
          )
          if (index > 0) promptChildren.push(index)
        }
      }
      for (const [index, value] of schemas.entries()) {
        if (index === 0 || value !== schemas[0]) {
          await writeFile(
            join(dir, index === 0 ? 'tool-schemas.expected.json' : 'tool-schemas.' + index + '.expected.json'),
            value,
          )
          if (index > 0) schemaChildren.push(index)
        }
      }
      await writeFile(
        join(dir, 'snapshot.yml'),
        'version: 1\nscenario: atlas-method-configuration\nprofile: sdk\ncomposition: sdk-atlas-method-configuration\nrecording: authored\nheader:\n  class: sdk-atlas-method-configuration\n  pin: true\n' +
          (promptChildren.length === 0 ? '' : '  childSystemPrompts: [' + promptChildren.join(', ') + ']\n') +
          (schemaChildren.length === 0 ? '' : '  childToolSchemas: [' + schemaChildren.join(', ') + ']\n'),
      )
    } else {
      for (const [index, value] of prompts.entries())
        expect(value).toBe(
          await readFile(
            join(
              dir,
              manifest.header?.childSystemPrompts?.includes(index)
                ? 'system-prompt.' + index + '.expected.md'
                : 'system-prompt.expected.md',
            ),
            'utf8',
          ),
        )
      for (const [index, value] of schemas.entries())
        expect(value).toBe(
          await readFile(
            join(
              dir,
              manifest.header?.childToolSchemas?.includes(index)
                ? 'tool-schemas.' + index + '.expected.json'
                : 'tool-schemas.expected.json',
            ),
            'utf8',
          ),
        )
    }
  } finally {
    await harness.close()
    await rm(cwd, { recursive: true, force: true })
  }
}, 120000)
