/** 无工具角色生成与原子保存的真实 SDK 回放。 */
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

const dir = fileURLToPath(new URL('./atlas-role-generation/', import.meta.url))
const author = process.env.DSH_ATLAS_AUTHOR === '1'

it('replays tool-free AI role generation and explicit publication through a shipped SDK profile', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'atlas-role-generation-sdk-')))
  const home = join(cwd, '.dsh')
  const id = 'fixture-root-session'
  const manifest = parseSnapshotManifest(await readFile(join(dir, 'snapshot.yml'), 'utf8'))
  expect(manifest.recording).toBe('authored')
  const fixtures = author
    ? []
    : await Promise.all(sessionFixtureNames(await readdir(dir)).map((name) => readFile(join(dir, name), 'utf8')))
  const primary = fixtures[0]
  const tasks = author
    ? ['Warm up synthetic role session', 'Generate the synthetic evidence role']
    : parseSessionLog(primary ?? '').flatMap((event) =>
        event.type === 'user/message' && event.data.source.kind === 'user'
          ? [event.data.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')]
          : [],
      )
  expect(tasks).toHaveLength(2)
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
    initializeTimeoutMs: 15000,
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
    try { await harness.start() }
    catch (error) {
      let names: string[]
      try { names = await readdir(join(home, 'logs')) }
      catch (diagnosticError) {
        if (!(diagnosticError instanceof Error) || !('code' in diagnosticError) || diagnosticError.code !== 'ENOENT') throw diagnosticError
        throw error
      }
      const log = names.find(name => name.startsWith('startup-'))
      if (log === undefined) throw error
      throw new Error(await readFile(join(home, 'logs', log), 'utf8'), { cause: error })
    }
    for (const task of tasks) {
      const result = await harness.session(id).run(task)
      expect(result.finishReason).toBe('completed')
      expect(result.finalResponse).toBe('Atlas role checked.')
    }
    await harness.close()
    const report = JSON.parse(await readFile(join(home, 'role-report.json'), 'utf8'))
    expect(report).toEqual({ name: 'Synthetic evidence analyst', prompt: 'SYNTHETIC_REVIEW: cite sources and never change files.',
      revision: 2, capabilities: ['read', 'web'], skills: { mode: 'none', names: [] }, mcp: { mode: 'none', names: [] } })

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
    expect(logs).toHaveLength(2)
    expect(logs.every(log => log.header.parentSession === undefined)).toBe(true)
    const ordered = logs.sort((a, b) => Number(b.header.id === id) - Number(a.header.id === id))
    expect(ordered[0]?.header.id).toBe(id)
    const generation = ordered[1]
    expect(generation?.raw).toContain('ATLAS_ROLE_GENERATION')
    expect(generation?.raw).toContain('atlas-role-generation')
    const generationSchemas = normalizedToolSchemas(generation?.raw ?? '', { sessionIds: ordered.map(log => log.header.id), cwd })
    expect(generationSchemas.flat()).toEqual([])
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
          join(dir, sessionFixtureName(index, sessionHeaderVersion(log.raw, 'Atlas role generation authored recording'))),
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
        'version: 1\nscenario: atlas-role-generation\nprofile: sdk\ncomposition: sdk-atlas-role-generation\nrecording: authored\nheader:\n  class: sdk-atlas-role-generation\n  pin: true\n' +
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
