/** 原生 SDK 用户命令、模型权限上下文与持久模式事件回放。 @module */
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'
import { parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
import type {} from '@deepseek-ai/dsh-atlas-agents/purge'
import {
  assertPersistedSessionVersion, formatSystemPromptSnapshot, formatToolSchemasSnapshot,
  latestPersistedSessionPaths, materializeProfilePatch, normalizeSessionSnapshots,
  normalizedSystemPrompts, normalizedToolSchemas, parseSnapshotManifest, redactSessionSnapshotIds,
  REPLAY_CREDENTIAL_ENV, scrubSessionSnapshot, sessionFixtureName, sessionFixtureNames,
  sessionHeaderVersion, tokenizeSessionFixtureCwd,
} from '@deepseek-ai/dsh-session-snapshot'

const dir = fileURLToPath(new URL('./atlas-purge/', import.meta.url))
const author = process.env.DSH_ATLAS_AUTHOR === '1'
const guidance = 'Purge 工作模式已由用户明确开启'

it('replays explicit Purge commands and exact permission restoration through the shipped SDK profile', async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'atlas-purge-sdk-')))
  const home = join(cwd, '.dsh'), id = 'fixture-root-session'
  const manifest = parseSnapshotManifest(await readFile(join(dir, 'snapshot.yml'), 'utf8'))
  expect(manifest.recording).toBe('authored')
  const filename = author ? undefined : sessionFixtureNames(await readdir(dir))[0]
  const fixture = author ? '' : await readFile(join(dir, filename ?? ''), 'utf8')
  const inputs = author ? ['Check policy before Purge.', '/purge on', 'Check the explicit Purge policy.', '/purge off', 'Check restored policy.']
    : parseSessionLog(fixture).flatMap(event => {
      if (event.type === 'command/run') return [`/${event.data.name}${event.data.args ?? ''}`]
      return event.type === 'user/message' && event.data.source.kind === 'user'
        ? [event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')] : []
    })
  expect(inputs).toHaveLength(5)
  const patchRoot = join(cwd, '.patches')
  await mkdir(patchRoot)
  const patches = ['runtime.cordis.yml', 'cordis.yml', author ? 'author.cordis.yml' : 'cordis.snapshot.yml']
    .map((name, index) => materializeProfilePatch(join(dir, name), cwd, 'sdk', patchRoot, index))
  const inputPath = join(cwd, 'input-session.jsonl')
  if (!author) await writeFile(inputPath, fixture.replaceAll('{{cwd}}', cwd))
  const harness = new DeepSeekHarness({
    profile: 'sdk', patches, dshHome: home, processCwd: cwd, cwd,
    provider: 'atlas-controlled', model: 'atlas-test', initializeTimeoutMs: 30000, requestTimeoutMs: 30000,
    env: { ...REPLAY_CREDENTIAL_ENV, DSH_PERMISSION_MODE: 'read-only', DSH_TELEMETRY_DISABLED: '1',
      DSH_AGENTS_HOME: join(cwd, '.agents'), DSH_SNAPSHOT: 'replay', DSH_SNAPSHOT_PROVIDER: 'atlas-controlled',
      DSH_SNAPSHOT_MODEL: 'atlas-test', ...(author ? {} : { DSH_SNAPSHOT_FILE: inputPath }) },
  })
  try {
    await harness.start()
    for (const input of inputs) {
      const result = await harness.session(id).run(input)
      expect(result.finishReason).toBe('completed')
      if (input.startsWith('/')) {
        expect(result.events.filter(event => event.type === 'atlas-purge/state').map(event => event.data), JSON.stringify(result)).toEqual([
          input === '/purge on'
            ? { active: true, previous: { sandbox: 'read-only', approval: 'ask', preset: 'read-only' } }
            : { active: false },
        ])
        expect(result.events.filter(event => event.type === 'command/done').map(event => event.data.kind)).toEqual(['success'])
        expect(result.events.some(event => event.type === 'turn/start')).toBe(false)
      } else expect(result.finalResponse).toBe('Purge policy checked.')
    }
    await harness.close()
    const requests: { messages: { source?: { kind: string }; content: unknown }[]; tools: unknown }[] =
      (await readFile(join(home, 'purge-requests.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    expect(requests).toHaveLength(3)
    for (const [index, request] of requests.entries()) {
      const context = JSON.stringify(request.messages.filter(message => message.source?.kind === 'runtime-context').at(-1))
      expect(context.includes(guidance)).toBe(index === 1)
      expect(context).toContain(`Current DSH file policy: ${index === 1 ? 'danger-full-access' : 'read-only'}.`)
      expect(request.tools).toEqual(requests[0]?.tools)
    }
    const root = join(home, 'sessions')
    const logs = latestPersistedSessionPaths(await readdir(root, { recursive: true }))
    expect(logs).toHaveLength(1)
    const outputName = logs[0]
    if (outputName === undefined) throw new Error('Purge recording has no Session')
    const raw = await readFile(join(root, outputName), 'utf8')
    assertPersistedSessionVersion(basename(outputName), raw)
    expect(parseSessionLog(raw).filter(event => event.type === 'atlas-purge/state').map(event => event.data.active)).toEqual([true, false])
    const context = { sessionIds: [id], cwd }
    const prompts = normalizedSystemPrompts(raw, context), schemas = normalizedToolSchemas(raw, context)
    const prompt = formatSystemPromptSnapshot(prompts[0] ?? '', prompts.slice(1))
    const schema = formatToolSchemasSnapshot(schemas[0] ?? [], schemas.slice(1))
    if (author) {
      const normalized = redactSessionSnapshotIds([scrubSessionSnapshot(tokenizeSessionFixtureCwd(raw))])[0] ?? ''
      await writeFile(join(dir, sessionFixtureName(0, sessionHeaderVersion(raw, 'Purge authored recording'))), normalized)
      await writeFile(join(dir, 'system-prompt.expected.md'), prompt)
      await writeFile(join(dir, 'tool-schemas.expected.json'), schema)
    } else {
      expect(normalizeSessionSnapshots([raw], context)).toEqual(normalizeSessionSnapshots([fixture], { cwd: '{{cwd}}', sessionIds: [] }))
      expect(prompt).toBe(await readFile(join(dir, 'system-prompt.expected.md'), 'utf8'))
      expect(schema).toBe(await readFile(join(dir, 'tool-schemas.expected.json'), 'utf8'))
    }
  } finally {
    await harness.close()
    await rm(cwd, { recursive: true, force: true })
  }
}, 120000)
