/** 真实 Loader、存储和 AgentLoop 的无密钥机制验证。 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { type Server } from 'node:http'
import { afterEach, expect } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import s from '@deepseek-ai/schemastery'
import Group from '@deepseek-ai/cordis-plugin-group'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import AgentPreset from '@deepseek-ai/dsh-agent-preset'
import * as PtcToolExecutor from '@deepseek-ai/dsh-tool-executor-ptc'
import { PtcRuntime, type PtcRunRequest, type PtcRunSpec, type PtcRunResult } from '@deepseek-ai/dsh-ptc-runtime'
import LlmRuntime, { LlmAdapter, ToolCallId, createUserMessage, type GenerateOptions, type StreamChunk, type LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import MessageFeedback from '@deepseek-ai/dsh-message-feedback'
import AtlasMemory, { type Config as AtlasMemoryConfig } from '../src/index.ts'
import AtlasCompaction from '../src/compaction.ts'
import * as TimeContext from '@deepseek-ai/dsh-time-context'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import type { MemoryEntry, MemoryResult } from '../src/types.ts'
import type { MemoryEmbeddingSettings } from '../src/types.ts'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { profileComposition } from '../../../settings/settings/tests/profile-composition.ts'

export const roots: string[] = []; export const contexts: Context[] = []
export const servers: Server[] = []
afterEach(async () =>
{ await Promise.all(contexts.splice(0).map(ctx =>
  ctx.fiber.dispose()))
await Promise.all(servers.splice(0).map(async (server) => {
  server.closeAllConnections()
  await new Promise<void>((resolve, reject) => { server.close((error) => { if (error) reject(error); else resolve() }) })
}))
await Promise.all(roots.splice(0).map(root =>
  rm(root,
    { recursive: true,
      force: true }))) })
export class ControlledProvider extends LlmAdapter {
  command: Record<string, unknown> | undefined
  commands: Record<string, unknown>[] = []
  feedbackOutput?: () => Promise<string>
  feedbackReview?: () => Promise<string>
  normalOutput?: string
  classificationOutput: string | undefined
  preparationOutput: string | undefined
  requests: GenerateOptions[] = []
  override resolveModel(provider: string,
    model: string): Promise<LlmResolvedModelInfo> { return Promise.resolve({ provider,
    id: model,
    name: model,
    context: { contextWindow: 1000000 } }) }
  override async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(request)
    const command = this.command ?? this.commands.shift()
    if (command !== undefined) {
      const args = JSON.stringify(command); this.command = undefined
      const id = ToolCallId('controlled-memory-command')
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: 'atlas_memory', argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'atlas_memory', arguments: args } }
      yield { type: 'usage', usage: { inputTokens: 7, outputTokens: 3 } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
    }
    const trigger = JSON.stringify(request.messages).includes('SEARCH_TRIGGER') || JSON.stringify(request.messages).includes('SEMANTIC_TRIGGER')
    if (trigger && !request.messages.some(message => message.role === 'tool')) {
      const args = JSON.stringify({ action: 'search', query: JSON.stringify(request.messages).includes('SEMANTIC_TRIGGER') ? 'LOOKUP_SEMANTIC' : 'OLDER_ONLY' })
      const id = ToolCallId('memory-search')
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: 'atlas_memory', argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'atlas_memory', arguments: args } }
      yield { type: 'usage', usage: { inputTokens: 7, outputTokens: 3 } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const hang = JSON.stringify(request.messages).includes('HANG_PROBE')
    const messages = JSON.stringify(request.messages)
    const preparation = messages.includes('ATLAS_METHOD_PREPARATION')
    const generated = messages.includes('UNSUPPORTED_METHOD') ? { kind: 'unsupported', reason: 'Needs command execution' } :
      { kind: 'json', title: 'Classify request failures', purpose: 'Classify errors from their numeric status.',
        steps: ['Read the status code.', 'Return category timeout for status 408, otherwise other.'], boundaries: ['Only classify supplied text.'],
        task: 'Classify this input: {"status":408}. Return an object with a category field.', expectedJson: '{"category":"timeout"}' }
    const text = messages.includes('ATLAS_ANSWER_REVIEW') ? await this.feedbackReview?.() ?? '{"approved":[]}' :
      messages.includes('ATLAS_ANSWER_LEARNING') && this.feedbackOutput ? await this.feedbackOutput() : messages.includes('ATLAS_ENTITY_CLASSIFICATION') ? this.classificationOutput ?? '' : preparation ? this.preparationOutput ?? (messages.includes('INVALID_METHOD') ? 'invalid-json' : JSON.stringify(generated)) :
        messages.includes('Return only valid JSON.') ? '{"category":"timeout"}' : request.purpose === 'compaction' ? 'SUMMARY_WITHOUT_MEMORY' : JSON.stringify(request.messages).includes('Independent task:') ? 'PROBE_PASS' : this.normalOutput ?? 'acknowledged'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    if (hang) await new Promise<void>((_resolve, reject) => {
      const abort = (): void => { reject(new Error('controlled cancellation')) }
      if (request.signal?.aborted) abort(); else request.signal?.addEventListener('abort', abort, { once: true })
    })
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 7, outputTokens: 3, cacheReadTokens: 2 } }
    yield { type: 'finish', reason: { kind: JSON.stringify(request.messages).includes('MAX_TOKENS_PROBE') ? 'max-tokens' : 'stop' } }
  }
}
export function memoryContext(request: GenerateOptions | undefined): string[] {
  return (request?.messages ?? []).filter(message => message.source?.kind === 'atlas-memory')
    .map(message => message.content.filter(block => block.type === 'text').map(block => block.text).join(''))
    .map(text => text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu, '<memory-id>'))
}
export function unwrap<T>(result: MemoryResult<T>): T { if (!result.ok) throw new Error(result.code); return result.value }
export type ExecutorTopology = 'root-native' | 'preset-native' | 'root-ptc'

/** 自定义组合可以只传领域 Config 的必填项，缺省策略仍由服务解释。 */
class MinimalMemoryConfig extends AtlasMemory {
  static override Config: s<AtlasMemoryConfig> = s.object({ maxRecallEntries: s.number().required(),
    maxRecallChars: s.number().required(), validationTimeoutMs: s.number().required() })
}

/** 此外部后端只用于真实 PTC 声明；验证若调用程序立即失败。 */
class UnusedProgramRuntime extends PtcRuntime {
  readonly language = 'typescript'
  readonly isolation = 'fixture'
  resolve(request: PtcRunRequest): PtcRunSpec { return { ...request, cwd: process.cwd(), timeoutMs: 1000 } }
  run(_spec: PtcRunSpec): Promise<PtcRunResult> { throw new Error('A tool-free method probe must not execute a program') }
}

export async function boot(root: string, compaction = false, topology: ExecutorTopology = 'root-native', maxRecallEntries = 64,
  embedding?: MemoryEmbeddingSettings,
  overrides: Partial<Omit<AtlasMemoryConfig, 'embedding'>> = {},
  minimalConfig = false,
  withSettings = false,
): Promise<{ ctx: Context; provider: ControlledProvider }> {
  const ctx = new Context(); contexts.push(ctx)
  const configured = embedding !== undefined || withSettings
  if (configured) ctx.baseUrl = pathToFileURL(root).href + '/'
  const provider = new ControlledProvider()
  await ctx.plugin(Loader, { baseUrl: pathToFileURL(root).href + '/' })
  Object.assign(ctx.loader.builtins,
    { include: Include,
      group: Group,
      presets: AgentPresets,
      preset: AgentPreset,
      ptcExecutor: PtcToolExecutor,
      programRuntime: UnusedProgramRuntime,
      llm: LlmRuntime,
      sessions: SessionStore,
      projections: SessionProjectionRegistry,
      prompt: SystemPrompt,
      tools: ToolRuntime,
      executor: NativeToolExecutor,
      agents: AgentRegistry,
      loop: AgentLoop,
      storage: Storage,
      json: StorageJson,
      domain: StorageDomain,
      jsonl: Jsonl,
      feedback: MessageFeedback,
      time: TimeContext,
      memory: minimalConfig ? MinimalMemoryConfig : AtlasMemory,
      credentials: Credentials,
      meter: TokenMeter,
      compaction: AtlasCompaction,
      provider: { inject: ['llm', 'systemPrompt'],
        apply(context: Context) { context.systemPrompt.context({ name: 'controlled-runtime', order: 1, text: 'Synthetic runtime context' }); context.llm.registerAdapter(['controlled'],
          provider) } } })
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    '- name: cordis:llm',
    '- name: cordis:sessions',
    '- name: cordis:projections',
    '- name: cordis:prompt',
    '- name: cordis:tools',
    ...(topology === 'root-native' ? ['- name: cordis:executor'] : topology === 'root-ptc' ? [
      '- name: cordis:programRuntime', '- name: cordis:ptcExecutor',
    ] : []),
    '- name: cordis:agents',
    '- name: cordis:loop',
    '  config:',
    '    agents: []',

    '- name: cordis:storage',
    '- name: cordis:json',
    '  config:',
    `    root: ${JSON.stringify(join(root,
      'storage'))}`, '- name: cordis:domain', '  config:', '    backend: json', '- name: cordis:jsonl', '  config:', `    root: ${JSON.stringify(join(root,
      'sessions'))}`, '    compression: none',
    '- name: cordis:feedback',
    '  config:',
    '    maxNoteBytes: 1000',
    '- name: cordis:memory',
    '  id: atlas-memory',
    '  config:',
    ...Object.entries({ maxRecallEntries, maxRecallChars: 24000, validationTimeoutMs: 10000, ...overrides })
      .filter(([, value]) => value !== undefined).map(([key, value]) => `    ${key}: ${JSON.stringify(value)}`),
    ...embedding === undefined ? [] : [`    embedding: ${JSON.stringify(embedding)}`],
    ...(!configured ? [] : [
      '- name: cordis:credentials', '  config:', `    path: ${JSON.stringify(join(root, 'credentials.yml'))}`,
      '    watch: false', '    debounceMs: 0',
    ]),
    '- name: cordis:provider', '- name: cordis:time', '  config:', '    timeZone: UTC', '    refreshIntervalMs: 0',
    ...(topology === 'preset-native' ? [
      '- name: cordis:presets', '  config:', '    default: standard',
      '- name: cordis:preset', '  config:', '    id: standard', '    plugins:',
      '      - id: executor', '        name: cordis:executor',
    ] : []),
    ...(compaction ? ['- name: cordis:meter',
      '- name: cordis:compaction',
      '  config:',
      '    auto: false',
      '    retainTokens: 64'] : []),
    '',

  ].join('\n'))
  if (!configured) await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  else await profileComposition(ctx, root, configPath)
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry =>
    !entry.disabled &&
    entry.fiber === undefined).map(entry =>
    entry.options.name)).toEqual([])
  expect(ctx.get('atlasMemory')).toBeDefined()
  return { ctx, provider }
}
export async function run(agent: Agent,
  text = 'Continue with the task'): Promise<void> { agent.followup(createUserMessage({ content: [{ type: 'text',
  text }],
source: { kind: 'user' } }))
await agent.whenIdle() }
export async function freshRoot(): Promise<string> { const root = await mkdtemp(join(tmpdir(), 'atlas-memory-')); roots.push(root); return root }
export async function remember(ctx: Context,
  text: string,
  extra: Partial<Parameters<typeof ctx.atlasMemory.create>[0]> = {}): Promise<MemoryEntry> { return unwrap(await ctx.atlasMemory.create({ kind: 'fact',
  scope: { kind: 'personal' },
  title: text,
  text,
  source: { text,
    label: 'Synthetic source' },
  candidate: extra.kind === 'method',
  ...extra })) }
