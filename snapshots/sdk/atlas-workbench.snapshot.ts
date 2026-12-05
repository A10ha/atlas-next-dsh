/** 工作台的真实 SDK profile、原生 workflow 与子会话回放。 */
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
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

const dir = fileURLToPath(new URL('./atlas-workbench/', import.meta.url))
const author = process.env.DSH_ATLAS_AUTHOR === '1'

it('replays native workflows after ToolFlow retirement while preserving historical definitions', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'atlas-workbench-sdk-')))
  const home = join(cwd, '.dsh')
  const id = 'fixture-root-session'
  const manifest = parseSnapshotManifest(await readFile(join(dir, 'snapshot.yml'), 'utf8'))
  expect(manifest.recording).toBe('authored')
  const fixtures = author
    ? []
    : await Promise.all(sessionFixtureNames(await readdir(dir)).map((name) => readFile(join(dir, name), 'utf8')))
  const primary = fixtures[0]
  const tasks = author
    ? ['Run synthetic workflow', 'Reject synthetic workflow', 'Cancel synthetic workflow']
    : parseSessionLog(primary ?? '').flatMap((event) =>
        event.type === 'user/message' && event.data.source.kind === 'user'
          ? [event.data.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')]
          : [],
      )
  expect(tasks).toHaveLength(3)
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
    for (const [index, task] of tasks.entries()) {
      const result = await session.run(task)
      expect(result.finishReason).toBe(index === 2 ? 'aborted' : 'completed')
      if (index < 2) expect(result.finalResponse).toBe('Atlas workflow checked.')
    }
    await harness.close()
    const report: { runs: { flowId: string; status: string; output?: string; error?: string }[] } = JSON.parse(
      await readFile(join(home, 'atlas-workbench-report.json'), 'utf8'),
    )
    expect(report.runs).toEqual([])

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
    const parent = logs.filter((log) => log.header.parentSession === undefined)
    const children = logs
      .filter((log) => log.header.parentSession !== undefined)
      .sort((a, b) => a.header.createdAt - b.header.createdAt)
    expect(parent).toHaveLength(1)
    expect(children).toHaveLength(4)
    expect(children.every((log) => log.header.origin === 'subagent' && log.header.parentSession === id)).toBe(true)
    const ordered = [...parent, ...children]
    const childInputs = children.map((log) =>
      parseSessionLog(log.raw)
        .flatMap((event) =>
          event.type === 'user/message'
            ? event.data.content.flatMap((block) => (block.type === 'text' ? [block.text] : []))
            : [],
        )
        .join(''),
    )
    expect(childInputs.filter((text) => text.includes('SYNTHETIC_LOOP_TASK'))).toHaveLength(2)
    expect(childInputs.filter((text) => text.includes('SYNTHETIC_NESTED_TASK'))).toHaveLength(1)
    expect(childInputs.filter((text) => text.includes('SYNTHETIC_CANCEL_TASK'))).toHaveLength(1)
    expect(childInputs.some((text) => text.includes('SYNTHETIC_UNREACHABLE'))).toBe(false)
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
        ordered.map((log) => scrubSessionSnapshot(tokenizeSessionFixtureCwd(log.raw))),
      )
      for (const [index, log] of ordered.entries()) {
        await writeFile(
          join(dir, sessionFixtureName(index, sessionHeaderVersion(log.raw, 'Atlas workbench authored recording'))),
          normalized[index] ?? '',
        )
      }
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
        'version: 1\nscenario: atlas-workbench\nprofile: sdk\ncomposition: sdk-atlas-workbench\nrecording: authored\nheader:\n  class: sdk-atlas-workbench\n  pin: true\n' +
          (promptChildren.length === 0 ? '' : '  childSystemPrompts: [' + promptChildren.join(', ') + ']\n') +
          (schemaChildren.length === 0 ? '' : '  childToolSchemas: [' + schemaChildren.join(', ') + ']\n'),
      )
    } else {
      expect(
        normalizeSessionSnapshots(
          ordered.map((log) => log.raw),
          context,
        ),
      ).toEqual(normalizeSessionSnapshots(fixtures, { cwd: '{{cwd}}', sessionIds: [] }))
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
