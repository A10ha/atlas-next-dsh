/** 角色生成复用真实 Agent 生命周期，目录名称转换不依赖外部模型。 @module */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionHeader } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import * as Json from '@deepseek-ai/dsh-storage-json'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import { expect, it, onTestFinished } from 'vitest'
import { AtlasRoles } from '../src/roles.ts'
import { Config } from '../src/config.ts'

class Adapter extends LlmAdapter {
  requests: GenerateOptions[] = []
  mcp = 'ida-pro-mcp'
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield { type: 'text-delta', index: 0, text: JSON.stringify({ name: '逆向工程师', description: '分析二进制',
      prompt: '使用 IDA 分析程序。', template: 'standard', capabilities: ['read'], skills: { mode: 'none', names: [] },
      mcp: { mode: 'selected', names: [this.mcp] }, delegates: [] }) }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function fixture(duplicate = false) {
  const root = await mkdtemp(join(tmpdir(), 'atlas-role-generation-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await mountAgentLoopTestDependencies(ctx)
  await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(Storage)
  await ctx.plugin(Json, { root })
  await ctx.plugin(Domain, { backend: 'json' })
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['controlled'], adapter)
  ctx.provide('agentPresets', { defaultId: 'standard', list: () => Promise.resolve([]),
    register: () => Promise.resolve(() => Promise.resolve()), resolve: (id: string) => Promise.resolve({ id }) })
  const server = { id: 'mcp-ida', name: 'ida-pro-mcp', enabled: true, envRefs: {}, headerRefs: {} }
  ctx.provide('atlasResources', { observe: () => () => {}, hasMcpRolePolicy: () => true,
    catalog: () => Promise.resolve({ skills: [], servers: duplicate ? [server, { ...server, id: 'mcp-other' }] : [server], catalogs: [] }) })
  ctx.provide('settings', {})
  ctx.provide('credentials', {})
  ctx.on('session/flush', () => {})
  const headers: SessionHeader[] = []
  ctx.on('session/created', (session) => { headers.push(session.header) })
  await ctx.plugin(AtlasRoles, Config({ managedSkillDirectory: join(root, 'skills') }))
  const generate = () => ctx.atlasRoles.generate({ instruction: '创建擅长 IDA 的逆向工程师', provider: 'controlled', model: 'role', base: null }, new AbortController().signal)
  return { generate, adapter, headers }
}

it('returns an editable draft using the unique MCP display name and keeps its audit session internal', async () => {
  const { generate, adapter, headers } = await fixture()
  expect(await generate()).toMatchObject({ name: '逆向工程师', mcp: { mode: 'selected', names: ['mcp-ida'] }, revision: 0 })
  expect(headers).toHaveLength(1)
  expect(headers[0]?.origin).toBe('subagent')
  expect(adapter.requests[0]?.tools ?? []).toEqual([])
})

it('rejects an ambiguous display name while accepting an exact MCP ID', async () => {
  const { generate, adapter } = await fixture(true)
  await expect(generate()).rejects.toThrow('invalid-generation')
  adapter.mcp = 'mcp-ida'
  expect(await generate()).toMatchObject({ mcp: { names: ['mcp-ida'] } })
})
