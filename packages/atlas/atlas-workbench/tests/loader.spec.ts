import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Llm, { LlmAdapter } from '@deepseek-ai/dsh-llm'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import AttachmentLocal from '@deepseek-ai/dsh-attachment-local'
import SessionQuerySqlite from '@deepseek-ai/dsh-session-query-sqlite'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { NoteId } from '../src/types.ts'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import Subprocess from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import Ptc from '@deepseek-ai/dsh-ptc-runtime-node'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import Storage from '@deepseek-ai/dsh-storage'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import Approval from '@deepseek-ai/dsh-user-approval'
import Workflow from '@deepseek-ai/dsh-workflow-ptc'
import AtlasWorkbench from '../src/index.ts'
import { parseGraph } from '../src/graph.ts'

const contexts: Context[] = []
const roots: string[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

class ControlledAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  hang = false
  blocks: ContentBlock[] = [{ type: 'text', text: 'yes: task completed' }]
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    if (this.hang) {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      await new Promise<void>((resolve) => {
        if (options.signal?.aborted) resolve()
        else
          options.signal?.addEventListener(
            'abort',
            () => {
              resolve()
            },
            { once: true },
          )
      })
      return
    }
    for (const [index, block] of this.blocks.entries()) {
      yield { type: 'block-start', index, blockType: block.type }
      yield { type: 'block-end', index, block }
    }
    yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function load(root: string) {
  const ctx = new Context()
  contexts.push(ctx)
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const entries: [string, unknown][] = [
    ['llm', Llm],
    ['session', SessionStore],
    ['projection', SessionProjections],
    ['persistence', Persistence],
    ['attachments', AttachmentLocal],
    ['session-query', SessionQuerySqlite],
    ['system', SystemPrompt],
    ['tools', Tools],
    ['native-executor', NativeExecutor],
    ['agents', AgentRegistry],
    ['fs', FsLocal],
    ['directory', WorkingDirectory],
    ['subprocess', Subprocess],
    ['sandbox', Sandbox],
    ['sandbox-policy', SandboxPolicy],
    ['ptc', Ptc],
    ['loop', AgentLoop],
    ['subagents', Subagents],
    ['spawn', Spawn],
    ['storage', Storage],
    ['json', JsonStorage],
    ['domain', Domain],
    ['approval', Approval],
    ['workflow', Workflow],
    ['atlas', AtlasWorkbench],
  ]
  Object.assign(ctx.loader.builtins, Object.fromEntries(entries))
  const configs: Record<string, object> = {
    directory: { defaultDirectory: root },
    persistence: { root: join(root, 'sessions'), compression: 'none' },
    attachments: { dshHome: root },
    'session-query': { path: ':memory:' },
    'sandbox-policy': { mode: 'danger-full-access', workspaceRoot: root },
    json: { root: join(root, 'storage') },
    domain: { backend: 'json' },
    loop: { agents: [] },
    workflow: { provider: 'spawn' },
    ptc: { graceMs: 50 },
  }
  const configPath = join(root, 'cordis.yml')
  await writeFile(
    configPath,
    entries.map(([name]) => `- name: cordis:${name}\n  config: ${JSON.stringify(configs[name] ?? {})}`).join('\n'),
  )
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  expect(
    [...ctx.loader.entries()]
      .filter(entry => entry.fiber === undefined && !entry.disabled)
      .map(entry => entry.options.name),
  ).toEqual([])
  const adapter = new ControlledAdapter()
  ctx.llm.registerAdapter(['fixture'], adapter)
  return { ctx, adapter }
}

async function temporary() {
  const root = await mkdtemp(join(tmpdir(), 'atlas-workbench-'))
  roots.push(root)
  return root
}

describe('Atlas materials and retained historical data', () => {
  it('captures native answer images and immutable sources through edits, copies and cold backup reads', async () => {
    const root = await temporary()
    const { ctx, adapter } = await load(root)
    const image = await ctx.attachments.saveImage({ mediaType: 'image/png', data: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC', 'base64') })
    adapter.blocks = [{ type: 'text', text: '**Review checklist**\n\n- [x] Read the source\n- [ ] Verify the result' }, { type: 'image', attachment: image }]
    const owner = await ctx.agents.create({ sessionId: SessionId('capture-answer'), agentOptions: { provider: 'fixture', model: 'controlled' } })
    owner.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Prepare a review note' }] }))
    await owner.agent.whenIdle()
    using observation = await ctx.sessionQuery.observeSession(owner.agent.id, { projectionMode: 'none' })
    const event = observation.events.find(value => value.type === 'assistant/message')
    if (event?.type !== 'assistant/message') throw new Error('Fixture did not produce an answer')
    const id = brandString<NoteId>('answer-note')
    const note = await ctx.atlasWorkbench.captureAnswer(owner.agent.id, event.data.message.id, id, new AbortController().signal)
    expect(note.images).toEqual([image])
    expect(note.source).toMatchObject({ sessionId: owner.agent.id, messageId: event.data.message.id, text: note.text })
    await expect(ctx.atlasWorkbench.sourceAnswerSeq(owner.agent.id, event.data.message.id, new AbortController().signal))
      .resolves.toBe(event.seq)
    expect(note.text).toContain(`atlas-image:${image.attachmentId}`)
    expect(await ctx.atlasWorkbench.captureAnswer(owner.agent.id, event.data.message.id, id, new AbortController().signal)).toEqual(note)
    await expect(async () => ctx.atlasWorkbench.imagePreview(id, brandString<AttachmentId>('not-owned'), new AbortController().signal)).rejects.toMatchObject({ code: 'atlas-material/invalid' })
    const edited = await ctx.atlasWorkbench.saveNote({ id, ifVersion: note.version, title: 'Reviewed source', text: 'Edited material', color: 'blue', pinned: true, assets: [] })
    expect(edited).toMatchObject({ images: [image], source: note.source, text: 'Edited material' })
    const copy = await ctx.atlasWorkbench.saveNote({ copyFrom: id, ifVersion: null, title: 'Retained draft', text: note.text, color: 'green', pinned: false, assets: [] })
    expect(copy).toMatchObject({ images: [image], source: note.source })
    const preview = await ctx.atlasWorkbench.imagePreview(id, image.attachmentId, new AbortController().signal)
    const backup = ctx.atlasWorkbench.exportBackup()
    await owner.dispose()
    await ctx.fiber.dispose()
    await rm(join(root, 'sessions'), { recursive: true, force: true })
    const restored = await load(root)
    expect(restored.ctx.atlasWorkbench.exportBackup()).toBe(backup)
    await expect(restored.ctx.atlasWorkbench.sourceAnswerSeq(owner.agent.id, event.data.message.id, new AbortController().signal))
      .rejects.toThrow()
    expect(await restored.ctx.atlasWorkbench.imagePreview(copy.id, image.attachmentId, new AbortController().signal)).toBe(preview)
  })

  it('preserves note conflicts, historical definitions and running records across a cold restart', async () => {
    const root = await temporary()
    const { ctx } = await load(root)
    const note = await ctx.atlasWorkbench.saveNote({ ifVersion: null, title: 'Note', text: 'Survives restart', color: 'blue', pinned: true, assets: ['report.md'] })
    await expect(ctx.atlasWorkbench.saveNote({ ...note, ifVersion: null })).rejects.toThrow('version conflict')
    const settled = await Promise.allSettled([
      ctx.atlasWorkbench.saveNote({ ...note, text: 'first', ifVersion: note.version }),
      ctx.atlasWorkbench.saveNote({ ...note, text: 'second', ifVersion: note.version }),
    ])
    expect(settled.map(result => result.status)).toEqual(['fulfilled', 'rejected'])
    const backup = z.record(z.string(), z.unknown()).parse(JSON.parse(ctx.atlasWorkbench.exportBackup()))
    const flow = { id: 'historical-flow', version: 2, name: 'Retained definition', description: 'Archived', document: '[]', reviewed: true, updatedAt: 1 }
    const run = { id: 'historical-run', flowId: flow.id, flowVersion: 2, sessionId: 'old-session', definition: 'return null', status: 'completed', startedAt: 1, endedAt: 2, output: 'kept' }
    await ctx.atlasWorkbench.restoreBackup(JSON.stringify({ ...backup, flows: [flow], runs: [run] }))
    await ctx.fiber.dispose()
    const medium = join(root, 'storage', 'atlas_workbench.json')
    const stored = z.object({ unit: z.looseObject({}), global: z.unknown(), tables: z.record(z.string(), z.record(z.string(), z.unknown())) }).parse(JSON.parse(await readFile(medium, 'utf8')))
    stored.tables.runs = { [run.id]: run, orphan: { ...run, id: 'orphan', status: 'running' } }
    await writeFile(medium, JSON.stringify(stored))
    const { ctx: restored } = await load(root)
    expect(restored.atlasWorkbench.catalog().notes[0]).toMatchObject({ id: note.id, text: 'first', pinned: true, assets: ['report.md'] })
    expect(restored.atlasWorkbench.catalog().flows).toEqual([flow])
    expect(restored.atlasWorkbench.catalog().runs).toContainEqual(run)
    expect(restored.atlasWorkbench.catalog().runs).toContainEqual(expect.objectContaining({ id: 'orphan', status: 'interrupted', definition: run.definition }))
    const destination = await load(await temporary())
    const restoredBackup = restored.atlasWorkbench.exportBackup()
    await destination.ctx.atlasWorkbench.restoreBackup(restoredBackup)
    await destination.ctx.atlasWorkbench.restoreBackup(restoredBackup)
    expect(destination.ctx.atlasWorkbench.exportBackup()).toBe(restoredBackup)
  })

  it('does not register ToolFlow tools, a provider or definition mutations', async () => {
    const { ctx } = await load(await temporary())
    for (const name of ['atlas_toolflow_list', 'atlas_toolflow_draft', 'atlas_toolflow_run']) expect(ctx.tools.get(name)).toBeUndefined()
    expect(ctx.subagents.getProvider('atlas-flow-step')).toBeUndefined()
    for (const name of ['saveFlow', 'reviewFlow', 'deleteFlow', 'runFlow', 'cancelRun']) expect(Reflect.get(ctx.atlasWorkbench, name)).toBeUndefined()
    const fiber = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:atlas')?.fiber
    await fiber?.dispose()
    expect(ctx.get('atlasWorkbench')).toBeUndefined()
  })

  it('keeps native workflow execution and cancellation available without an Atlas run ledger', async () => {
    const { ctx, adapter } = await load(await temporary())
    const parent = await ctx.agentLoop.create(SessionId('native-workflow-parent'), { provider: 'fixture', model: 'controlled' })
    const run = ctx.workflowEngine.start({ script: 'return await agent("Read the synthetic report")', meta: { name: 'fixture', description: 'Controlled native workflow' }, parent, subagentProvider: 'spawn' })
    expect(await run.result).toMatchObject({ stopReason: 'completed' })
    await run.dispose()
    adapter.hang = true
    const controller = new AbortController()
    const cancelled = ctx.workflowEngine.start({ script: 'return await agent("Wait until cancelled")', meta: { name: 'fixture-cancel', description: 'Controlled native cancellation' }, parent, signal: controller.signal, subagentProvider: 'spawn' })
    await vi.waitFor(() => { expect(adapter.requests).toHaveLength(2) }, { timeout: 30000 })
    controller.abort()
    expect(await cancelled.result).toMatchObject({ stopReason: 'cancelled' })
    await cancelled.dispose()
    expect(ctx.atlasWorkbench.catalog().runs).toEqual([])
    expect(ctx.agents.list()).toEqual([parent])
  }, 60000)

  it('preserves backup validation and rejects conflicting restore without changing notes', async () => {
    const first = await load(await temporary())
    await first.ctx.atlasWorkbench.saveNote({ ifVersion: null, title: 'Backup note', text: 'kept', color: 'green', pinned: false, assets: [] })
    const backup = first.ctx.atlasWorkbench.exportBackup()
    const second = await load(await temporary())
    second.ctx.atlasWorkbench.validateBackup(backup)
    await second.ctx.atlasWorkbench.restoreBackup(backup)
    const note = second.ctx.atlasWorkbench.catalog().notes[0]!
    await second.ctx.atlasWorkbench.saveNote({ ...note, ifVersion: note.version, text: 'newer' })
    await expect(second.ctx.atlasWorkbench.restoreBackup(backup)).rejects.toThrow('conflicts')
    expect(second.ctx.atlasWorkbench.catalog().notes[0]?.text).toBe('newer')
    await expect(second.ctx.atlasWorkbench.deleteNote({ id: note.id, ifVersion: note.version })).rejects.toThrow('version conflict')
    expect(() => { second.ctx.atlasWorkbench.validateBackup('{"version":99}') }).toThrow()
    expect(() => parseGraph('[{"id":"x","kind":"task","prompt":"a"},{"id":"x","kind":"task","prompt":"b"}]')).toThrow('unique')
    expect(() => parseGraph(JSON.stringify([{ id: 'loop', kind: 'loop', times: 101, body: [] }]))).toThrow()
  })
})
