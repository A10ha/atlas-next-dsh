/** 真实原生 Agent、来源存储和决策 HTTP 的端到端学习验证。 */
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import Settings from '@deepseek-ai/dsh-settings'
import Llm, { LlmAdapter, createUserMessage, createSystemMessage, type GenerateOptions, type StreamChunk, type LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Agents, { type AgentHandle } from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import * as Executor from '@deepseek-ai/dsh-tool-executor-native'
import Storage from '@deepseek-ai/dsh-storage'
import * as Json from '@deepseek-ai/dsh-storage-json'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Feedback from '@deepseek-ai/dsh-message-feedback'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import Memory from '@deepseek-ai/dsh-atlas-memory'
import Workbench from '@deepseek-ai/dsh-atlas-workbench'
import Decision from '@deepseek-ai/dsh-atlas-decision'
import type { MemoryFrozenBatch } from '@deepseek-ai/dsh-atlas-memory/types'
import Learning from '../src/index.ts'

const contexts: Context[] = []; const roots: string[] = []; const servers: Server[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
class Provider extends LlmAdapter {
  inputs: MemoryFrozenBatch[] = []
  prompts: string[] = []
  learningSignals: (AbortSignal | undefined)[] = []
  hold = false
  extractionBarrier?: Promise<void>
  recalled: string[] = []
  invalid = false
  mixedEvidence = false
  splitStatements = false
  kind: 'fact' | 'method' | 'profile' | 'original' = 'fact'
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, context: { contextWindow: 1000000 } })
  }
  override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    const input = request.messages.find(value => value.source?.kind === 'atlas-memory-learning')
    const feedback = request.messages.find(message => message.source?.kind === 'atlas-memory-task' && message.source.task === 'feedback')
    let text = 'Acknowledged'
    if (feedback) {
      const review = feedback.content.some(block => block.type === 'text' && block.text.includes('ATLAS_ANSWER_REVIEW'))
      text = review ? '{"approved":[]}' : '{"items":[{"index":0,"kind":"fact","title":"收货月台","entities":[]}]}'
    } else if (!input) {
      this.recalled = request.messages.filter(message => message.source?.kind === 'atlas-memory')
        .flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : []))
    }
    if (input !== undefined) {
      this.learningSignals.push(request.signal)
      const serialized = input.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
      const frozen = JSON.parse(serialized.split('Authorized frozen input:\n')[1]!) as Omit<MemoryFrozenBatch, 'sources'> & {
        sources: (MemoryFrozenBatch['sources'][number] & { spans: string[] })[]
      }
      this.prompts.push(serialized)
      this.inputs.push({ ...frozen, sources: frozen.sources.map(source => ({ ...source, text: source.spans.join(' ') })) })
      await this.extractionBarrier
      if (this.hold) await new Promise<void>((_resolve, reject) => {
        const abort = (): void => { reject(new Error('controlled extraction cancellation')) }
        if (request.signal?.aborted) abort(); else request.signal?.addEventListener('abort', abort, { once: true })
      })
      const source = frozen.sources[0]!
      const proposal = { change: 'create', kind: this.kind, title: 'Atlas release policy',
        text: source.spans.join(' '), citations: source.spans.map((_span, span) => ({
          sourceId: this.invalid ? 'invented-source' : source.ref.id, span,
        })),
        reason: 'Explicit reusable project fact.' }
      text = JSON.stringify({ proposals: this.mixedEvidence ? [
        { ...proposal, kind: 'unrecognized' },
        { ...proposal, title: 'Unverified owner', text: 'The release owner is Beatrice.',
          citations: [{ sourceId: source.ref.id, quote: 'Beatrice is the release owner.' }] },
        proposal,
      ] : this.splitStatements ? source.spans.map((text, span) => ({
        ...proposal, text, citations: [{ sourceId: source.ref.id, span }],
      })) : [proposal] })
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 10 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
async function fixture(options: { automatic?: boolean; calibrated?: boolean; decision?: boolean; maxLearningSources?: number } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'atlas-learning-')); roots.push(home)
  const provider = new Provider(); const requests: string[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8'); requests.push(body)
      const data = JSON.parse(body) as { model: string; questions: Record<string, { criteria: Record<string, string> }> }
      const choices: Record<string, string> = { value: 'durable', support: 'supported', relation: 'new', scope: 'same', impact: 'ordinary' }
      const answers = Object.fromEntries(Object.entries(data.questions).map(([key, question]) => {
        const choice = choices[key]!
        const labels = Object.keys(question.criteria)
        return [key, { type: 'choice', choice, confidence: (0.99 - 1 / labels.length) / (1 - 1 / labels.length), probabilities: Object.fromEntries(labels.map(label => [label, label === choice ? 0.99 : 0.01 / (labels.length - 1)])) }]
      }))
      response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ model: data.model, answers, usage: { input_tokens: 10, output_tokens: 0 } }))
    })
  })
  servers.push(server); server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('missing fixture port')
  const dir = join(home, 'profiles', 'test'); initProfile(dir, ['learning-fixture'])
  const bundle = join(dir, 'node_modules', 'learning-fixture'); await mkdir(bundle, { recursive: true })
  await writeFile(join(home, 'package.json'), '{"name":"learning-fixture"}\n')
  await writeFile(join(bundle, 'package.json'), JSON.stringify({ name: 'learning-fixture', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
  const row = (name: string, config?: object) => ({ id: name, name: `cordis:${name}`, ...config === undefined ? {} : { config } })
  await writeFile(join(bundle, 'cordis.patch.yml'), JSON.stringify([{ insert: [
    row('editor'), row('settings'), row('llm'), row('sessions'), row('projections'), row('prompt'), row('tools'), row('executor'), row('agents'), row('loop', { agents: [] }),
    row('storage'), row('json', { root: join(home, 'storage') }), row('domain', { backend: 'json' }),
    row('persistence', { root: join(home, 'sessions'), compression: 'none' }), row('feedback', { maxNoteBytes: 1000 }),
    row('credentials', { path: join(home, 'credentials.yml'), watch: false }), row('provider'), row('defaultModel', { provider: 'controlled', model: 'memory' }),
    row('memory', { maxRecallEntries: 64, maxRecallChars: 24000, validationTimeoutMs: 10000,
      ...options.maxLearningSources === undefined ? {} : { maxLearningSources: options.maxLearningSources } }), row('workbench'),
    row('decision', { connection: { enabled: options.decision ?? true, endpoint: `http://127.0.0.1:${address.port}/v1/systemone`, model: 'jev-1.14.0', credentialRef: 'LEARNING_FIXTURE_KEY', purposes: { knowledge: true, tool: false } } }),
    row('learning', { delayMs: 0, timeoutMs: 5000, ...options.calibrated ? { minimumProbability: 0.9 } : {} }),
  ] }]))
  await writeFile(join(dir, 'cordis.yml'), '[]\n')
  const profile: ProfileContext = { name: 'test', startedBundles: ['learning-fixture'], dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: join(home, 'package.json'), cwd: home, home, overlays: [], telemetryDisabledEnv: undefined }
  const start = async () => {
    const ctx = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', profile), (ctx) => {
      ctx.provide('profileContext', profile)
      Object.assign(ctx.loader.builtins, { editor: ConfigEditor, settings: Settings, llm: Llm, sessions: Sessions, projections: Projections,
        prompt: SystemPrompt, tools: Tools, executor: Executor, agents: Agents, loop: Loop, storage: Storage, json: Json,
        domain: Domain,
        persistence: Persistence, feedback: Feedback, credentials: Credentials, defaultModel: DefaultModel,
        memory: Memory, workbench: Workbench,
        decision: Decision, learning: Learning, provider: { inject: ['llm'], apply(child: Context) {
          child.effect(() => child.llm.registerAdapter(['controlled'], provider))
        } } })
    })
    contexts.push(ctx)
    await ctx.credentials.set(credentialRef('LEARNING_FIXTURE_KEY'), 'synthetic-learning-key')
    return ctx
  }
  const ctx = await start()
  const enable = async (mode: 'review' | 'automatic' = options.automatic ? 'automatic' : 'review') => {
    const governance = ctx.atlasMemory.catalog().governance
    const result = await ctx.atlasMemory.learningSettings({ ifPolicyRevision: governance.policyRevision,
      value: { mode, paused: false, conversations: true, materials: true, model: { kind: 'current' } } })
    expect(result.ok).toBe(true)
  }
  const send = async (text: string, cwd?: string) => {
    const handle = await ctx.agents.create({
      sessionId: SessionId(randomUUID()), ...(cwd === undefined ? {} : { meta: { cwd } }),
      agentOptions: { provider: 'controlled', model: 'memory' },
    })
    handle.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
    await handle.agent.whenIdle()
    return handle
  }
  return { ctx, provider, requests, start, enable, send }
}

it('ignores pre-consent history and keeps extracted knowledge pending until explicit review', async () => {
  const f = await fixture()
  await f.send('Historical source must stay outside future permission.')
  await f.enable()
  const owner = await f.send('Atlas release artifacts require a successful package verification.')
  await expect.poll(() => f.ctx.atlasMemory.catalog().governance.proposals.length, { timeout: 10000 }).toBe(1)
  await expect.poll(() => f.ctx.atlasLearning.status().active).toBeNull()
  const snapshot = f.ctx.atlasMemory.catalog(); const proposal = snapshot.governance.proposals[0]!
  expect(proposal.scope).toEqual(owner.agent.session.header.cwd ? { kind: 'project', key: owner.agent.session.header.cwd } : { kind: 'session', key: owner.agent.id })
  expect(snapshot.entries).toHaveLength(0)
  expect(f.provider.inputs).toHaveLength(1)
  expect(JSON.stringify(f.provider.inputs)).not.toContain('Historical source')
  expect(f.requests).toHaveLength(0)
  expect(await f.ctx.atlasMemory.reviewProposal({ id: proposal.id, ifPolicyRevision: snapshot.governance.policyRevision, action: 'accept' })).toMatchObject({ ok: true })
  expect(f.ctx.atlasMemory.catalog().entries[0]).toMatchObject({ status: 'confirmed', enabled: true, text: proposal.text })
})
it.each([false, true])('requires an explicit calibrated threshold before automatic admission: %s', async (calibrated) => {
  const f = await fixture({ automatic: true, calibrated })
  await f.enable(); await f.send('Atlas publishes release artifacts after verification.')
  await expect.poll(() => f.ctx.atlasMemory.catalog().governance.proposals.length, { timeout: 10000 }).toBe(1)
  await expect.poll(() => f.ctx.atlasLearning.status().active, { timeout: 10000 }).toBeNull()
  expect(f.ctx.atlasMemory.catalog().governance.proposals[0]?.status).toBe(calibrated ? 'accepted' : 'pending')
  expect(f.requests).toHaveLength(calibrated ? 1 : 0)
  expect(f.ctx.atlasMemory.catalog().entries).toHaveLength(calibrated ? 1 : 0)
  if (calibrated) {
    expect(await f.ctx.atlasLearning.cancel()).toMatchObject({ state: 'idle', active: null, error: null })
    expect(f.ctx.atlasMemory.catalog().governance.proposals[0]?.status).toBe('accepted')
    expect(f.ctx.atlasMemory.catalog().governance.batches[0]?.status).toBe('completed')
  }
})
it('rejects invented citations and never sends them to the decision model', async () => {
  const f = await fixture(); f.provider.invalid = true
  await f.enable(); await f.send('Atlas only retains source-backed facts.')
  await expect.poll(() => f.ctx.atlasLearning.status().error, { timeout: 10000 }).toBe('invalid-output')
  expect(f.ctx.atlasMemory.catalog().governance.proposals).toHaveLength(0)
  expect(f.requests).toHaveLength(0)
})

it('compares draft rules on the same evidence without capturing a source, and restores a published revision after restart', async () => {
  const f = await fixture({ automatic: true, calibrated: true })
  await f.enable()
  const memory = f.ctx.atlasMemory
  const before = memory.catalog().governance
  const guidance = 'Prefer project governance decisions.'
  const result = await f.ctx.atlasLearning.previewRules({ ifPolicyRevision: before.policyRevision, guidance,
    text: 'Release notes must include the compatibility summary.' })
  expect(result).toMatchObject({ ok: true,
    current: { proposals: [expect.objectContaining({ citations: [expect.objectContaining({
      quote: 'Release notes must include the compatibility summary.',
    })] })] },
    draft: { proposals: [expect.objectContaining({ kind: 'fact' })] } })
  expect(f.provider.prompts[0]).not.toContain(guidance)
  expect(f.provider.prompts[1]).toContain(guidance)
  expect(memory.catalog().governance).toEqual(before)
  expect(await memory.learningRules({ action: 'publish', ifPolicyRevision: before.policyRevision, guidance })).toMatchObject({ ok: true })
  expect(await memory.learningRules({ action: 'activate', ifPolicyRevision: before.policyRevision, revision: 0 }))
    .toEqual({ ok: false, code: 'conflict' })
  await f.send('Future Atlas releases always require a checklist.')
  await expect.poll(() => memory.catalog().governance.proposals[0]?.status, { timeout: 10000 }).toBe('pending')
  expect(memory.catalog().governance.batches[0]?.ruleRevision).toBe(1)
  expect(f.requests).toEqual([])
  await f.ctx.fiber.dispose()
  const restarted = await f.start()
  const policy = restarted.atlasMemory.catalog().governance
  expect(restarted.atlasMemory.learningGuidance()).toBe(guidance)
  expect(await restarted.atlasMemory.learningRules({ action: 'activate', ifPolicyRevision: policy.policyRevision, revision: 0 }))
    .toMatchObject({ ok: true })
  expect(restarted.atlasMemory.learningGuidance()).toBe('')
  expect(restarted.atlasMemory.catalog().governance.rules?.versions).toEqual([expect.objectContaining({ revision: 1, guidance })])
})

it('keeps an independently supported proposal beside malformed and unsupported items', async () => {
  const f = await fixture()
  f.provider.mixedEvidence = true
  await f.enable()
  const source = 'Atlas release notes always include the compatibility summary.'
  const cwd = '/synthetic-release-project'
  await f.send(source, cwd)
  const state = () => f.ctx.atlasMemory.catalog().governance
  await expect.poll(() => state().batches[0]?.status, { timeout: 10000 }).toBe('review')
  expect(state().proposals).toEqual([expect.objectContaining({ status: 'pending', text: source })])
  expect(f.provider.inputs).toHaveLength(1)
  const proposal = state().proposals[0]!
  expect(await f.ctx.atlasMemory.reviewProposal({
    id: proposal.id, action: 'accept', ifPolicyRevision: state().policyRevision,
  })).toMatchObject({ ok: true })
  expect(f.ctx.atlasMemory.catalog().entries.map(entry => entry.text)).toEqual([source])
  expect(await f.ctx.atlasMemory.learningSettings({
    ifPolicyRevision: state().policyRevision, value: { ...state().learning, paused: true },
  })).toMatchObject({ ok: true })
  await f.send('Atlas release notes compatibility summary', cwd)
  expect(f.provider.recalled.join('\n')).toContain(source)
  await f.send('Atlas release notes compatibility summary', '/unrelated-release-project')
  expect(f.provider.recalled.join('\n')).not.toContain(source)
})

it('uses cited evidence to review a reusable procedure as a method and skip a one-off reschedule', async () => {
  const f = await fixture({ automatic: true, calibrated: true })
  await f.enable()
  const procedure = '每次准备青禾月报时，先导出支付成功订单，再按订单号匹配退款明细，确认明细中每条退款都能对应订单后再汇总。'
  const temporary = '这周周会先临时改到周三，只改这一次，下周照旧。'
  const catalog = () => f.ctx.atlasMemory.catalog()
  await f.send(procedure, '/synthetic-procedure-project')
  await expect.poll(() => catalog().governance.batches[0]?.status, { timeout: 10000 }).toBe('review')
  expect(catalog().governance.proposals).toMatchObject([{ kind: 'method', text: procedure, status: 'pending' }])
  await f.send(temporary, '/synthetic-temporary-project')
  await expect.poll(() => catalog().governance.batches[1]?.status, { timeout: 10000 }).toBe('completed')
  expect(catalog().governance.batches[1]?.screenedOneOff).toBe(1)
  expect(f.provider.inputs).toHaveLength(1)
  expect(catalog().governance.proposals).toHaveLength(1)
  expect(catalog().entries).toHaveLength(0)
  expect(f.requests).toHaveLength(0)
  await f.enable('review')
  f.provider.splitStatements = true
  const usual = '青禾项目常规维护在周五；'
  await f.send(usual + '本周改成周二。只改这一次。', '/synthetic-usual-project')
  await expect.poll(() => catalog().governance.batches[2]?.status, { timeout: 10000 }).toBe('review')
  expect(catalog().governance.proposals.slice(1)).toMatchObject([{ kind: 'fact', text: usual, status: 'pending' }])
  expect(f.provider.inputs.at(-1)?.sources.map(source => source.text)).toEqual([usual])
})

it('explains a fully screened sample before either rule version calls the model', async () => {
  const f = await fixture()
  const before = f.ctx.atlasMemory.catalog().governance
  const result = await f.ctx.atlasLearning.previewRules({ ifPolicyRevision: before.policyRevision,
    text: 'The service desk moves to Bay 2 for this week only.', guidance: 'Prefer service desk assignments.' })
  expect(result).toMatchObject({ ok: true, screenedOneOff: 1, current: { proposals: [], rejected: 0 },
    draft: { proposals: [], rejected: 0 } })
  expect(f.provider.inputs).toEqual([])
  expect(f.ctx.atlasMemory.catalog().governance).toEqual(before)
})

it('routes an explicit standing owner preference to profile review even when labelled fact', async () => {
  const f = await fixture({ automatic: true, calibrated: true })
  await f.enable()
  const source = 'I prefer Next steps as the final section of my review every time.'
  await f.send(source, '/synthetic-preference-project')
  await expect.poll(() => f.ctx.atlasMemory.catalog().governance.proposals, { timeout: 10000 })
    .toMatchObject([{ kind: 'profile', text: source, status: 'pending' }])
  expect(f.requests).toEqual([])
})

it('retains an explicit standing rule through a malformed model response only under the built-in rule', async () => {
  const f = await fixture({ automatic: true, calibrated: true })
  f.provider.invalid = true
  await f.enable()
  const usual = '北栎展室的固定钥匙由杜白保管。'
  const temporary = '仅此一次由周楠借管，下次恢复。'
  const catalog = () => f.ctx.atlasMemory.catalog().governance
  await f.send(usual + temporary, '/synthetic-built-in-project')
  await expect.poll(() => catalog().batches[0]?.status, { timeout: 10000 }).toBe('review')
  expect(catalog().batches[0]?.screenedOneOff).toBe(1)
  expect(f.provider.inputs[0]?.sources.map(item => item.text)).toEqual([usual])
  expect(catalog().proposals).toMatchObject([{ text: usual, status: 'pending', kind: 'fact' }])
  expect(f.requests).toEqual([])
  const guidance = 'Do not retain custody assignments.'
  const comparison = await f.ctx.atlasLearning.previewRules({ ifPolicyRevision: catalog().policyRevision,
    text: usual + temporary, guidance })
  expect(comparison).toMatchObject({ ok: true, screenedOneOff: 1,
    current: { proposals: [{ text: usual }], fromOriginal: 1 },
    draft: { proposals: [], failure: 'invalid-output' } })
})

it('keeps a standing rule when the next sentence opens a new temporary arrangement with a comma', async () => {
  const f = await fixture()
  f.provider.invalid = true
  await f.enable()
  const usual = '竹岭工坊的固定装订地点是青砖室。'
  const temporary = '只改这一次，今天的装订挪到旧仓库。'
  const catalog = () => f.ctx.atlasMemory.catalog().governance
  await f.send(usual + temporary, '/synthetic-binding-project')
  await expect.poll(() => catalog().batches[0]?.status ?? 'waiting', { timeout: 3500 })
    .toMatch(/^(?:review|completed|failed)$/u)
  expect(catalog().batches[0]?.status).toBe('review')
  expect(catalog().batches[0]?.screenedOneOff).toBe(1)
  expect(catalog().proposals).toMatchObject([{ text: usual, status: 'pending', kind: 'fact' }])
})

it('keeps a subsequent check with the procedure in a single exact citation', async () => {
  const f = await fixture()
  f.provider.invalid = true
  await f.enable()
  const source = 'When filing a cedar docket, first open the gray log, then enter the seal code. Verify the code before closing the log.'
  const catalog = () => f.ctx.atlasMemory.catalog().governance
  await f.send(source, '/synthetic-docket-project')
  await expect.poll(() => catalog().batches[0]?.status ?? 'waiting', { timeout: 3500 })
    .toMatch(/^(?:review|completed|failed)$/u)
  expect(catalog().proposals).toMatchObject([{ text: source, kind: 'method', status: 'pending', citations: [{ quote: source }] }])
})

it('cancels in-flight extraction when learning is paused and restores it without replay', async () => {
  const f = await fixture(); f.provider.hold = true
  await f.enable(); await f.send('Atlas pauses background learning on owner request.')
  await expect.poll(() => f.provider.inputs.length, { timeout: 10000 }).toBe(1)
  const governance = f.ctx.atlasMemory.catalog().governance
  expect(await f.ctx.atlasMemory.learningSettings({ ifPolicyRevision: governance.policyRevision,
    value: { ...governance.learning, paused: true } })).toMatchObject({ ok: true })
  await expect.poll(() => f.ctx.atlasLearning.status().active).toBeNull()
  await f.ctx.fiber.dispose(); const restored = await f.start()
  expect(restored.atlasLearning.status().state).toBe('paused')
  expect(restored.atlasMemory.catalog().governance.proposals).toHaveLength(0)
  expect(f.provider.inputs).toHaveLength(1)
  expect(f.requests).toHaveLength(0)
})
it('cancels intake that is still reading sources before a batch is queued', async () => {
  const f = await fixture()
  await f.enable()
  const release = Promise.withResolvers<true>()
  let held = false
  const read = f.ctx.atlasMemory.pendingConversationSources.bind(f.ctx.atlasMemory)
  const spy = vi.spyOn(f.ctx.atlasMemory, 'pendingConversationSources').mockImplementation(async (sessionId, beforeSeq) => {
    const sources = await read(sessionId, beforeSeq)
    if (sources.length > 0) {
      held = true
      await release.promise
    }
    return sources
  })
  const sending = f.send('Atlas cancels pending source intake before extracting release policy.')
  try {
    await sending
    await expect.poll(() => held, { timeout: 10000 }).toBe(true)
    expect(f.ctx.atlasMemory.catalog().governance.batches).toHaveLength(0)
    expect(await f.ctx.atlasLearning.cancel()).toMatchObject({ active: null, queued: 0 })
    release.resolve(true)
    await expect.poll(() => f.ctx.atlasMemory.catalog().governance.batches.map(batch => batch.status),
      { timeout: 10000 }).toEqual(['paused'])
    expect(f.provider.inputs).toHaveLength(0)
    expect(f.requests).toHaveLength(0)
    expect(f.ctx.atlasMemory.catalog().governance.proposals).toHaveLength(0)
  } finally {
    release.resolve(true)
    spy.mockRestore()
    await sending
  }
})
it('aborts extraction before queued cancellation writes and accepts later sources without changing permission', async () => {
  const f = await fixture({ automatic: true, calibrated: true }); f.provider.hold = true
  await f.enable(); await f.send('The active Atlas release policy must stop immediately on cancellation.')
  await expect.poll(() => f.provider.inputs.length, { timeout: 10000 }).toBe(1)
  const policy = f.ctx.atlasMemory.learningPolicy()
  await f.send('The queued Atlas release policy must remain paused after cancellation.')
  await expect.poll(() => f.ctx.atlasLearning.status().queued, { timeout: 10000 }).toBe(1)
  const activeId = f.ctx.atlasLearning.status().active?.batchId
  const waiting = f.ctx.atlasMemory.catalog().governance.batches.find(batch => batch.id !== activeId)!
  const entered = Promise.withResolvers<true>(); const release = Promise.withResolvers<true>()
  const setState = f.ctx.atlasMemory.setBatchState.bind(f.ctx.atlasMemory)
  const spy = vi.spyOn(f.ctx.atlasMemory, 'setBatchState').mockImplementation(async (request) => {
    if (request.id === waiting.id && request.status === 'paused') { entered.resolve(true); await release.promise }
    return setState(request)
  })
  const cancelling = f.ctx.atlasLearning.cancel()
  try {
    await entered.promise
    expect(f.provider.learningSignals[0]?.aborted).toBe(true)
    expect(f.ctx.atlasMemory.catalog().entries).toHaveLength(0)
    expect(f.requests).toHaveLength(0)
    release.resolve(true)
    expect(await cancelling).toMatchObject({ state: 'idle', active: null, queued: 0, error: null })
    expect(f.ctx.atlasLearning.status()).toMatchObject({ state: 'idle', active: null, queued: 0, error: null })
    expect(f.ctx.atlasMemory.learningPolicy()).toEqual(policy)
    expect(f.ctx.atlasMemory.catalog().governance.batches.map(batch => batch.status)).toEqual(['paused', 'paused'])
    expect(f.ctx.atlasMemory.catalog().governance.proposals).toHaveLength(0)
    expect(f.ctx.atlasMemory.catalog().entries).toHaveLength(0)
    expect(f.requests).toHaveLength(0)
    f.provider.hold = false
    const text = 'A later Atlas release policy is extracted after the owner cancels earlier work.'
    await f.send(text)
    await expect.poll(() => f.ctx.atlasMemory.catalog().governance.proposals.length, { timeout: 10000 }).toBe(1)
    await expect.poll(() => f.ctx.atlasLearning.status()).toMatchObject({ state: 'idle', active: null, queued: 0, error: null })
    expect(f.provider.inputs.map(input => input.sources.map(source => source.text))).toEqual([
      ['The active Atlas release policy must stop immediately on cancellation.'], [text],
    ])
  } finally { release.resolve(true); await cancelling; spy.mockRestore() }
})
it('retains a durable source failure when stopping in-flight extraction and on later cancellation', async () => {
  const f = await fixture(); f.provider.hold = true
  await f.enable(); await f.send('Atlas is extracting release policy when durable source reads fail.')
  await expect.poll(() => f.provider.inputs.length, { timeout: 10000 }).toBe(1)
  const spy = vi.spyOn(f.ctx.atlasMemory, 'pendingConversationSources').mockRejectedValue(new Error('controlled durable source read failure'))
  try {
    await f.send('Atlas cannot safely read this newly saved release policy.')
    await expect.poll(() => f.ctx.atlasLearning.status().active).toBeNull()
    expect(f.ctx.atlasLearning.status()).toMatchObject({
      state: 'failed', active: null, queued: 0, error: 'audit-unavailable',
    })
    expect(f.provider.learningSignals[0]?.aborted).toBe(true)
    expect(await f.ctx.atlasLearning.cancel()).toMatchObject({ state: 'failed', active: null, error: 'audit-unavailable' })
    expect(f.ctx.atlasMemory.catalog().governance.proposals).toHaveLength(0)
    expect(f.requests).toHaveLength(0)
    spy.mockRestore(); f.provider.hold = false
    await f.send('Atlas must keep extraction halted until durable state is verified after restart.')
    expect(f.provider.inputs).toHaveLength(1)
    expect(f.ctx.atlasLearning.status()).toMatchObject({ state: 'failed', active: null, error: 'audit-unavailable' })
  } finally { spy.mockRestore() }
})
it('pauses every page of recovered owner messages and extracts only a later new message', async () => {
  const f = await fixture({ maxLearningSources: 1 })
  await f.enable()
  const since = f.ctx.atlasMemory.catalog().governance.conversationsSince
  if (since === null) throw new Error('Learning consent has no source watermark')
  await expect.poll(() => Date.now()).toBeGreaterThan(since)
  const session = f.ctx.sessions.prepare(SessionId(randomUUID()))
  const writer = await f.ctx.sessionPersistence.create(session.header)
  let leave: (() => void) | undefined
  let handle: AgentHandle | undefined
  try {
    leave = f.ctx.sessions.enter(session)
    f.ctx.sessions.announce(session)
    session.append('turn/start', { turn: 1 })
    session.append('step/start', { turn: 1, step: 1 })
    session.append('system/message', { turn: 1, step: 1,
      message: createSystemMessage('You are an AI agent powered by DeepSeek Harness.') }, { surfaceOp: 'append' })
    for (const text of ['Recovered release policy one.', 'Recovered release policy two.', 'Recovered release policy three.']) {
      session.append('user/message', createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }),
        { surfaceOp: 'append' })
    }
    expect(await f.ctx.sessions.flush(session)).toBe(true)
    await writer.close()
    leave(); leave = undefined
    handle = await f.ctx.agents.resume({ resumeSessionId: session.id, agentOptions: { provider: 'controlled', model: 'memory' } })
    await expect.poll(() => f.ctx.atlasMemory.catalog().governance.batches.map(batch => batch.status),
      { timeout: 10000 }).toEqual(['paused', 'paused', 'paused'])
    expect(f.provider.inputs).toHaveLength(0)
    const text = 'A new Atlas release policy is learned only after recovery finishes.'
    handle.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
    await handle.agent.whenIdle()
    await expect.poll(() => f.ctx.atlasMemory.catalog().governance.proposals.length, { timeout: 10000 }).toBe(1)
    await expect.poll(() => f.ctx.atlasLearning.status()).toMatchObject({ active: null, queued: 0 })
    expect(f.provider.inputs.map(input => input.sources.map(source => source.text))).toEqual([[text]])
    expect(f.ctx.atlasMemory.catalog().governance.batches.filter(batch => batch.status === 'paused')).toHaveLength(3)
  } finally {
    try { await handle?.dispose() }
    finally { try { await writer.close() } finally { leave?.() } }
  }
})
it('captures newly saved material and invalidates an older version before submission', async () => {
  const f = await fixture({ decision: false }); f.provider.hold = true
  await f.enable()
  const note = await f.ctx.atlasWorkbench.saveNote({ title: 'Release policy', text: 'Atlas verifies package integrity before release.', color: 'neutral', pinned: false, assets: [], ifVersion: null })
  await expect.poll(() => f.provider.inputs.length, { timeout: 10000 }).toBe(1)
  f.provider.hold = false
  await f.ctx.atlasWorkbench.saveNote({ ...note, text: 'Atlas verifies package integrity and signatures before release.', ifVersion: note.version })
  await expect.poll(() => f.ctx.atlasMemory.catalog().governance.proposals.length, { timeout: 10000 }).toBe(1)
  expect(f.ctx.atlasMemory.catalog().governance.proposals[0]?.text).toContain('and signatures')
  expect(f.ctx.atlasMemory.catalog().entries).toHaveLength(0)
})

it('reads saved learning mode and activity without copying the knowledge catalog or scheduling model work', async () => {
  const f = await fixture()
  const catalog = vi.spyOn(f.ctx.atlasMemory, 'catalog')
  const before = catalog.mock.calls.length
  const mode = f.ctx.atlasMemory.learningPolicy().mode
  expect(f.ctx.atlasLearning.activitySummary()).toMatchObject({ mode, active: null, queued: 0 })
  expect(catalog.mock.calls.length).toBe(before)
  expect(f.provider.inputs).toHaveLength(0)
  catalog.mockRestore()
})

it('keeps extracted procedures pending without asking the automatic admission model and adopts only on owner review', async () => {
  const f = await fixture({ automatic: true, calibrated: true })
  f.provider.kind = 'method'
  await f.enable()
  await f.send('处理反馈时先归组、合并时保留来源，最后逐项回查原文。')
  await expect.poll(() => f.ctx.atlasMemory.catalog().governance.proposals.length).toBe(1)
  const state = f.ctx.atlasMemory.catalog(), proposal = state.governance.proposals[0]!
  expect(proposal).toMatchObject({ kind: 'method', status: 'pending' })
  expect(state.entries).toEqual([])
  expect(f.requests).toEqual([])
  const accepted = await f.ctx.atlasMemory.reviewProposal({ id: proposal.id, action: 'accept', ifPolicyRevision: state.governance.policyRevision })
  expect(accepted.ok).toBe(true)
  expect(f.ctx.atlasMemory.catalog().entries[0]).toMatchObject({ kind: 'method', status: 'confirmed',
    methodAdoption: { origin: 'review', revision: 1 }, validations: [] })
})

it.each(['profile', 'original'] as const)('retains %s for owner review without sending evidence to Jev', async (kind) => {
  const f = await fixture({ automatic: true, calibrated: true })
  f.provider.kind = kind
  await f.enable()
  const finished = Promise.withResolvers<undefined>()
  const dispose = f.ctx.on('atlas-learning/status-changed', () => {
    const { active, queued, error } = f.ctx.atlasLearning.status()
    if (error !== null || (f.provider.inputs.length > 0 && active === null && queued === 0)) finished.resolve(undefined)
  })
  try {
    await f.send('我的季度评审材料统一使用中文标题。')
    await finished.promise
    expect(f.ctx.atlasLearning.status()).toMatchObject({ active: null, error: null })
    expect(f.ctx.atlasMemory.catalog().governance.proposals[0]).toMatchObject({ kind, status: 'pending' })
    expect(f.requests).toHaveLength(0)
  } finally { dispose() }
})

it('rejects zero as a deployment threshold and allows a calibrated positive probability', () => {
  expect(() => Learning.Config({ minimumProbability: 0 })).toThrow()
  expect(Learning.Config({ minimumProbability: 1 }).minimumProbability).toBe(1)
})

it.each(['feedback-first', 'background-first'] as const)('reconciles both learning orders and limits later recall: %s', async (order) => {
  const f = await fixture()
  const memory = f.ctx.atlasMemory
  const fact = 'The permanent Shoreleaf receiving dock is Bay 16.'
  let release!: () => void
  if (order === 'feedback-first') f.provider.extractionBarrier = new Promise((resolve) => { release = resolve })
  await f.enable()
  const owner = await f.send(fact)
  try {
    expect(await f.ctx.sessions.flush(owner.agent.session)).toBe(true)
    const log = await f.ctx.sessionPersistence.open(owner.agent.id, 'read')
    let events: Awaited<ReturnType<typeof log.read>>
    try { events = await log.read() }
    finally { await log.close() }
    const answer = events.events.find(event => event.type === 'assistant/message')
    if (answer?.type !== 'assistant/message') throw new Error('回答未落盘')
    const address = { sessionId: owner.agent.id, messageId: answer.data.message.id }
    const accept = async () => {
      await expect.poll(() => memory.catalog().governance.proposals.length, { timeout: 10000 }).toBe(1)
      const { proposals, policyRevision } = memory.catalog().governance
      expect(await memory.reviewProposal({ id: proposals[0]!.id, ifPolicyRevision: policyRevision, action: 'accept' })).toMatchObject({ ok: true })
    }
    if (order === 'background-first') await accept()
    expect(await f.ctx.atlasLearning.markAnswer({ ...address, action: 'positive', ifVersion: null })).toMatchObject({ ok: true })
    await expect.poll(() => memory.catalog().answerFeedback?.[0]?.state, { timeout: 10000 }).toBe('ready')
    if (order === 'feedback-first') { release(); await accept() }
    const mark = memory.catalog().answerFeedback![0]!
    expect(await f.ctx.atlasLearning.markAnswer({ ...address, action: 'clear', ifVersion: mark.version })).toMatchObject({ ok: true })
    const state = memory.catalog()
    expect(state.entries.map(entry => ({ status: entry.status, sameEntry: entry.id === state.governance.proposals[0]?.resultId,
      text: entry.text }))).toMatchInlineSnapshot(`
      [
        {
          "sameEntry": true,
          "status": "confirmed",
          "text": "The permanent Shoreleaf receiving dock is Bay 16.",
        },
      ]
    `)
    expect(await memory.learningSettings({ ifPolicyRevision: state.governance.policyRevision,
      value: { ...state.governance.learning, paused: true } })).toMatchObject({ ok: true })
    const query = 'Which Shoreleaf receiving dock is permanent?'
    owner.agent.followup(createUserMessage({ content: [{ type: 'text', text: query }], source: { kind: 'user' } }))
    await owner.agent.whenIdle()
    expect(f.provider.recalled.join('')).toContain(fact)
    const other = await f.ctx.agents.create({ sessionId: SessionId(randomUUID()), meta: { cwd: '/another-project' },
      agentOptions: { provider: 'controlled', model: 'memory' } })
    other.agent.followup(createUserMessage({ content: [{ type: 'text', text: query }], source: { kind: 'user' } }))
    await other.agent.whenIdle()
    expect(f.provider.recalled.join('')).not.toContain(fact)
    await other.dispose()
  } finally { release?.(); await owner.dispose() }
})
