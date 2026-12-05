/** 来源呈现注册的可观测性、重复拒绝与贡献者生命周期。 */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import { UserMessageSourceRegistry } from '../src/client/conversation/user-source-registry.ts'

it('keeps user built in and publishes registration and idempotent removal', () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  const sources = new UserMessageSourceRegistry(ctx)
  const changed = vi.fn()
  const unsubscribe = sources.subscribe(changed)
  expect(sources.has('user')).toBe(true)
  expect(sources.has('external-person')).toBe(false)
  const dispose = sources.register('external-person')
  expect(sources.has('external-person')).toBe(true)
  expect(changed).toHaveBeenCalledTimes(1)
  expect(() => sources.register('external-person')).toThrow(/already registered/)
  dispose()
  expect(sources.has('external-person')).toBe(false)
  expect(sources.has('user')).toBe(true)
  expect(changed).toHaveBeenCalledTimes(2)
  dispose()
  unsubscribe()
  sources.register('another-person')
  expect(changed).toHaveBeenCalledTimes(2)
})

it.each(['', '  ', 'user'])('rejects reserved or empty source %j without publishing', (kind) => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  const sources = new UserMessageSourceRegistry(ctx)
  const changed = vi.fn()
  sources.subscribe(changed)
  expect(() => sources.register(kind)).toThrow(/nonempty/)
  expect(changed).not.toHaveBeenCalled()
})
