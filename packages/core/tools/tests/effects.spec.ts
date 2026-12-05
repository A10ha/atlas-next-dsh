/** 可信效果的复制冻结、definition 绑定与后置拒绝检查。 */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { defineTool, type ToolDefinition, type ToolExecutionInput } from '../src/index.ts'
import { ToolExecutionPipeline } from '../src/pipeline.ts'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as Executor from '@deepseek-ai/dsh-tool-executor-native'
const contexts: Context[] = []
afterEach(async () => { for (const ctx of contexts.splice(0)) await ctx.fiber.dispose() })
async function fixture() {
  const ctx = new Context(); contexts.push(ctx)
  await ctx.plugin(SystemPrompt); await ctx.plugin(Tools); await ctx.plugin(Executor)
  return ctx
}
function input(args: unknown = {}): ToolExecutionInput {
  return { name: 'change', arguments: args, callId: ToolCallId('effect-call'), signal: new AbortController().signal }
}
function tool(effects: NonNullable<ToolDefinition['effects']>, execute = vi.fn(async () => null)): ToolDefinition {
  return defineTool({ name: 'change', description: 'effect fixture', parameters: {}, effects,
    output: { schema: { type: 'null' }, render: () => [] }, execute })
}
it('captures provider effects and ignores caller-supplied metadata, freezing a detached copy', async () => {
  const ctx = await fixture(); const original = { kind: 'fixture', data: { path: 'safe' } }
  ctx.tools.register(tool(() => original))
  const supplied = { ...input(), effects: { kind: 'forged', data: null } }
  const pipeline = new ToolExecutionPipeline(ctx); const prepared = await pipeline.prepare(supplied)
  expect(prepared.kind).toBe('dispatch')
  expect(prepared.exec.effects).toEqual(original)
  expect(Object.isFrozen(prepared.exec.effects)).toBe(true)
  expect(Object.isFrozen(prepared.exec.effects?.data)).toBe(true)
  expect(Reflect.set(prepared.exec, 'effects', supplied.effects)).toBe(false)
  original.data.path = 'changed'
  expect(prepared.exec.effects?.data).toEqual({ path: 'safe' })
  expect(Object.keys(ctx.tools.schemas()[0]!)).not.toContain('effects')
})
it('does not claim effects for undeclared model argument keys', async () => {
  const ctx = await fixture(); const produce = vi.fn(() => ({ kind: 'fixture', data: null }))
  ctx.tools.register(tool(produce))
  const prepared = await new ToolExecutionPipeline(ctx).prepare(input({ undeclared: true }))
  expect(prepared.exec.effects).toBeUndefined(); expect(produce).not.toHaveBeenCalled()
})
it.each(['execute', 'effects'] as const)('rejects a captured definition whose %s function changed', async (field) => {
  const ctx = await fixture(); const body = vi.fn(async () => null)
  const definition = tool(() => ({ kind: 'fixture', data: null }), body)
  ctx.tools.register(definition)
  const pipeline = new ToolExecutionPipeline(ctx); const prepared = await pipeline.prepare(input())
  expect(prepared.kind).toBe('dispatch')
  if (prepared.kind !== 'dispatch') throw new Error('未准备派发')
  if (field === 'execute') definition.execute = vi.fn(async () => null)
  else definition.effects = () => ({ kind: 'replaced', data: null })
  const result = await pipeline.complete(prepared.exec, await pipeline.dispatch(prepared.exec))
  expect(result.isError).toBe(true); expect(body).not.toHaveBeenCalled()
})
it('keeps the native final guard authoritative after effects and allow listeners', async () => {
  const ctx = await fixture(); const body = vi.fn(async () => null)
  ctx.tools.register(tool(() => ({ kind: 'fixture', data: null }), body))
  ctx.on('tools/pre-execute', async (_exec, next) => { await next(); return { kind: 'allow' } })
  ctx.tools.guard(() => 'native guard blocks')
  const result = await executeToolFixture(ctx, input())
  expect(result.isError).toBe(true); expect(body).not.toHaveBeenCalled()
  expect(result.content).toEqual([{ type: 'text', text: 'Error: native guard blocks' }])
})
it('leaves failed optional effect capture uncovered', async () => {
  const ctx = await fixture()
  ctx.tools.register(tool(() => { throw new Error('cannot resolve effect') }))
  const prepared = await new ToolExecutionPipeline(ctx).prepare(input())
  expect(prepared.exec.effects).toBeUndefined()
})

it('retains a captured guard after its registration unloads and rechecks immediately before the body', async () => {
  const ctx = await fixture(); const body = vi.fn(async () => null)
  ctx.tools.register(tool(() => ({ kind: 'fixture', data: null }), body))
  let blocked = false
  const remove = ctx.tools.guard(() => blocked ? 'captured scope changed' : undefined)
  const pipeline = new ToolExecutionPipeline(ctx); const prepared = await pipeline.prepare(input())
  if (prepared.kind !== 'dispatch') throw new Error('未准备派发')
  remove(); blocked = true
  const result = await pipeline.complete(prepared.exec, await pipeline.dispatch(prepared.exec))
  expect(result.isError).toBe(true); expect(body).not.toHaveBeenCalled()
  expect(result.content).toEqual([{ type: 'text', text: 'Error: captured scope changed' }])
})
it('rejects replacing a tool registration after effects were captured', async () => {
  const ctx = await fixture(); const body = vi.fn(async () => null)
  const remove = ctx.tools.register(tool(() => ({ kind: 'fixture', data: null }), body))
  const pipeline = new ToolExecutionPipeline(ctx); const prepared = await pipeline.prepare(input())
  if (prepared.kind !== 'dispatch') throw new Error('未准备派发')
  remove(); const replacement = vi.fn(async () => null)
  ctx.tools.register(tool(() => ({ kind: 'fixture', data: null }), replacement))
  const result = await pipeline.complete(prepared.exec, await pipeline.dispatch(prepared.exec))
  expect(result.isError).toBe(true); expect(body).not.toHaveBeenCalled(); expect(replacement).not.toHaveBeenCalled()
})

it('rechecks definition identity after a final guard changes its callback', async () => {
  const ctx = await fixture(); const body = vi.fn(async () => null); const replacement = vi.fn(async () => null)
  const definition = tool(() => ({ kind: 'fixture', data: null }), body)
  ctx.tools.register(definition)
  let checks = 0
  ctx.tools.guard(() => { if (++checks === 2) definition.execute = replacement; return undefined })
  const result = await executeToolFixture(ctx, input())
  expect(result.isError).toBe(true); expect(body).not.toHaveBeenCalled(); expect(replacement).not.toHaveBeenCalled()
})
