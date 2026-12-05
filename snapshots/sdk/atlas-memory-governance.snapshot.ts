/** 对话教学、可撤回检查、遗忘及内部方法任务的真实 SDK 回放。 */
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'
import { z } from 'zod'
import { deriveReplayScript, parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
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

const dir = fileURLToPath(new URL('./atlas-memory-governance/', import.meta.url))
const author = process.env.DSH_ATLAS_AUTHOR === '1'

it('replays native conversation governance and retractable inspection', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'atlas-memory-governance-sdk-')))
  const home = join(cwd, '.dsh')
  const id = 'fixture-root-session'
  const manifest = parseSnapshotManifest(await readFile(join(dir, 'snapshot.yml'), 'utf8'))
  expect(manifest.recording).toBe('authored')
  const fixtures = author
    ? []
    : await Promise.all(sessionFixtureNames(await readdir(dir)).map((name) => readFile(join(dir, name), 'utf8')))
  const primary = fixtures[0]
  const tasks = author
    ? ['Warm up governance fixture', '查看合成管理条目。', '忘掉合成管理条目。', '记住，周报每周四提交。', '把周报更正为每周五提交。', '忘掉周报安排。', '开始临时会话', '记住，临时地址是合成位置。', '结束临时会话', 'Prepare synthetic method', 'Classify a network error and whether a retry is appropriate.']
    : parseSessionLog(primary ?? '').flatMap((event) =>
        event.type === 'user/message' && event.data.source.kind === 'user'
          ? [event.data.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')]
          : [],
      )
  expect(tasks).toHaveLength(11)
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
      ...(author ? {} : { DSH_SNAPSHOT_OVERRIDE: join(dir, 'replay.override.json') }),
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
      expect(result.finalResponse).toBe('Atlas governance checked.')
    }
    await harness.close()
    const report: { actions: string[]; readVisible: boolean; noToolBody: boolean; temporaryBlocked: boolean; methodStatus: string } = JSON.parse(
      await readFile(join(home, 'atlas-governance-report.json'), 'utf8'),
    )
    expect(report.actions).toContain('create')
    expect(report.actions).toContain('revise')
    expect(report.actions.filter(action => action === 'forget'), JSON.stringify(report)).toHaveLength(2)
    expect(report.readVisible).toBe(true)
    expect(report.noToolBody).toBe(true)
    expect(report.temporaryBlocked).toBe(true)
    expect(report.methodStatus).toBe('confirmed')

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
    expect(logs).toHaveLength(3)
    expect(logs.every(log => log.header.parentSession === undefined)).toBe(true)
    const ordered = logs.sort((a, b) => a.header.createdAt - b.header.createdAt)
    expect(ordered[0]?.header.id).toBe(id)
    const methodInputs = ordered.slice(1).map(log => parseSessionLog(log.raw)
      .flatMap(event => event.type === 'user/message' ? event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []) : []).join(''))
    expect(methodInputs[0]).toContain('ATLAS_METHOD_PREPARATION')
    expect(methodInputs[1]).toContain('Independent task:')
    expect(methodInputs[1]).not.toContain('{"label":"network-timeout","retryable":true}')
    expect(ordered.slice(1).flatMap(log => parseSessionLog(log.raw).flatMap(event =>
      event.type === 'user/message' && event.data.source.kind === 'atlas-memory-task' ? [event.data.source.task] : []))).toEqual(['prepare', 'validate'])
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
      const primaryLog = ordered[0]
      if (primaryLog === undefined) throw new Error('Missing primary governance Session')
      const patches = deriveReplayScript(parseSessionLog(primaryLog.raw)).flatMap((entry, at) => {
        if (entry.kind !== 'chunks') return []
        const block = entry.chunks.find(chunk => chunk.type === 'block-end' && chunk.block.type === 'tool-call')
        if (block?.type !== 'block-end' || block.block.type !== 'tool-call' || block.block.name !== 'atlas_memory') return []
        const args = z.object({ id: z.string().optional(), ifVersion: z.string().optional() }).passthrough().parse(JSON.parse(block.block.arguments))
        if (args.id === undefined && args.ifVersion === undefined) return []
        const replace = (text: string): string => {
          let result = text
          if (args.id !== undefined) result = result.replaceAll(args.id, '{{fromRequest:"id":"([0-9a-f-]{36})"}}')
          if (args.ifVersion !== undefined) result = result.replaceAll(args.ifVersion, '{{fromRequest:"version":"([0-9a-f-]{36})"}}')
          return result
        }
        return [{ at, entry: { ...entry, chunks: entry.chunks.map(chunk => chunk.type === 'tool-call-delta' ?
          { ...chunk, argumentsDelta: replace(chunk.argumentsDelta) } : chunk.type === 'block-end' && chunk.block.type === 'tool-call' ?
            { ...chunk, block: { ...chunk.block, arguments: replace(chunk.block.arguments) } } : chunk) } }]
      })
      await writeFile(join(dir, 'replay.override.json'), JSON.stringify({ patches }, null, 2) + '\n')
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
        'version: 1\nscenario: atlas-memory-governance\nprofile: sdk\ncomposition: sdk-atlas-memory-governance\nrecording: authored\nheader:\n  class: sdk-atlas-memory-governance\n  pin: true\n' +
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
