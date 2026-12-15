/** Atlas 的真实 SDK profile recording 与可回放持久请求。 */
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'
import { parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
import {
  assertPersistedSessionVersion, formatSystemPromptSnapshot, formatToolSchemasSnapshot,
  latestPersistedSessionPaths, materializeProfilePatch, normalizeSessionSnapshots, normalizedSystemPrompts, normalizedToolSchemas,
  parseSnapshotManifest, redactSessionSnapshotIds, REPLAY_CREDENTIAL_ENV, scrubSessionSnapshot,
  sessionFixtureName, sessionHeaderVersion, tokenizeSessionFixtureCwd,
} from '@deepseek-ai/dsh-session-snapshot'

const dir = fileURLToPath(new URL('./atlas-memory/', import.meta.url))
const author = process.env.DSH_ATLAS_AUTHOR === '1'
it('replays Atlas memory correction, semantic recall and withdrawal through a shipped SDK profile', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'atlas-memory-sdk-')))
  const home = join(cwd, '.dsh')
  const profile = 'sdk'
  const id = 'fixture-root-session'
  const manifest = parseSnapshotManifest(await readFile(join(dir, 'snapshot.yml'), 'utf8'))
  expect(manifest.recording).toBe('authored')
  const fixturePath = join(dir, sessionFixtureName(0, SESSION_FORMAT_VERSION))
  const fixture = author ? undefined : await readFile(fixturePath, 'utf8')
  const tasks = author ? ['Check synthetic preference', 'Correct synthetic memory', 'Withdraw synthetic memory',
    '陈敏什么时候有空？\nA. 午餐后\nB. 深夜\nC. 不确定\n请按选项标号回答。',
    'Find an earlier route by meaning', 'Withdraw semantic memory', '查看陈敏实体。', '忘掉陈敏的关联知识。']
    : parseSessionLog(fixture ?? '').flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user'
      ? [event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')] : [])
  expect(tasks).toHaveLength(8)
  const patchRoot = join(cwd, '.patches')
  await mkdir(patchRoot)
  const materialized = ['cordis.yml', author ? 'author.cordis.yml' : 'cordis.snapshot.yml']
    .map((name, index) => materializeProfilePatch(join(dir, name), cwd, profile, patchRoot, index))
  const composition = materialized[0]
  const modelPatch = materialized[1]
  if (composition === undefined || modelPatch === undefined) throw new Error('Missing scenario patch')
  const profileDir = join(home, 'profiles', profile)
  await mkdir(profileDir, { recursive: true })
  // 用户设置必须写入 profile 层；命令行覆盖层按原生规则只读。
  await writeFile(join(profileDir, 'cordis.patch.yml'), await readFile(composition, 'utf8'))
  const replay = join(cwd, 'input-session.jsonl')
  if (fixture !== undefined) await writeFile(replay, fixture.replaceAll('{{cwd}}', cwd))
  const harness = new DeepSeekHarness({
    profile, patches: [modelPatch], dshHome: home, processCwd: cwd, cwd, provider: 'atlas-controlled', model: 'atlas-test',
    initializeTimeoutMs: 110000, requestTimeoutMs: 110000,
    env: { ...REPLAY_CREDENTIAL_ENV, DSH_TELEMETRY_DISABLED: '1', DSH_AGENTS_HOME: join(cwd, '.agents'),
      DSH_SNAPSHOT: 'replay', DSH_SNAPSHOT_PROVIDER: 'atlas-controlled', DSH_SNAPSHOT_MODEL: 'atlas-test',
      ...(fixture === undefined ? {} : { DSH_SNAPSHOT_FILE: replay }),
    },
  })
  try {
    await harness.start()
    const session = harness.session(id)
    const expectedMemory = ['SYNTHETIC_BLACK', 'SYNTHETIC_GREEN', '', 'ENTITY_AVAILABILITY_EVIDENCE', 'SYNTHETIC_TRAIL_ROUTE', '',
      '合成项目负责人', '']
    for (const [index, task] of tasks.entries()) {
      const result = await session.run(task)
      expect(result.finishReason, `${task}: ${result.finalResponse}`).toBe('completed')
      expect(result.finalResponse).toBe('Atlas memory checked.')
      const recalled = result.events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'atlas-memory'
        ? event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []) : [])
      const expected = expectedMemory[index]
      if (expected === undefined) throw new Error('Missing memory expectation for a scenario turn')
      if (expected === '') expect(recalled.every(text => text === ''), task).toBe(true)
      else expect(recalled.some(text => text.includes(expected)), `Missing current memory after ${task}: ${JSON.stringify(result.events.filter(event =>
        event.type === 'user/message' || event.type === 'turn/end'))}`).toBe(true)
    }
    await harness.close()
    const sessionsRoot = join(home, 'sessions')
    const paths = latestPersistedSessionPaths(await readdir(sessionsRoot, { recursive: true }))
    expect(paths).toHaveLength(1)
    const filename = paths[0]
    if (filename === undefined) throw new Error('SDK did not persist its Session')
    const raw = await readFile(join(sessionsRoot, filename), 'utf8')
    expect(parseSessionLog(raw).some(event => event.type === 'user/message' && event.data.source.kind === 'atlas-memory')).toBe(true)
    assertPersistedSessionVersion(basename(filename), raw)
    const context = { sessionIds: [id], cwd }
    const prompts = normalizedSystemPrompts(raw, context)
    const schemas = normalizedToolSchemas(raw, context)
    const promptText = formatSystemPromptSnapshot(prompts[0] ?? '', prompts.slice(1))
    const schemaText = formatToolSchemasSnapshot(schemas[0] ?? [], schemas.slice(1))
    if (author) {
      const normalized = redactSessionSnapshotIds([scrubSessionSnapshot(tokenizeSessionFixtureCwd(raw))])[0]
      if (normalized === undefined) throw new Error('No authored Session')
      await writeFile(join(dir, sessionFixtureName(0, sessionHeaderVersion(raw, 'Atlas authored recording'))), normalized)
      await writeFile(join(dir, 'system-prompt.expected.md'), promptText)
      await writeFile(join(dir, 'tool-schemas.expected.json'), schemaText)
    } else {
      expect(normalizeSessionSnapshots([raw], context)).toEqual(normalizeSessionSnapshots([fixture ?? ''], { cwd: '{{cwd}}', sessionIds: ['{{session:1}}'] }))
      expect(promptText).toBe(await readFile(join(dir, 'system-prompt.expected.md'), 'utf8'))
      expect(schemaText).toBe(await readFile(join(dir, 'tool-schemas.expected.json'), 'utf8'))
    }
  } finally { await harness.close(); await rm(cwd, { recursive: true, force: true }) }
}, 120000)
