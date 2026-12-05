// @vitest-environment jsdom
/** 默认快捷键必须通过原生跨平台注册校验。 */
import { expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Shortcuts from '@deepseek-ai/dsh-client-shortcuts/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { captureCommand } from '../src/client/capture-command.ts'

it('registers all supported defaults and blocks unrelated dialogs', async () => {
  const ctx = new Context()
  ctx.provide('locale', new LocaleRuntime(ctx))
  await ctx.plugin(Shortcuts)
  const registry = ctx.shortcuts
  const open = vi.fn(); const command = captureCommand(() => 'Quick note', open)
  const dispose = registry.register(command)
  expect(registry.catalog.getSnapshot().map(entry => entry.id)).toContain('atlas.capture')
  const handled = command.resolve({ modal: 'settings', region: 'page', target: null })
  expect(handled.status).toBe('handled')
  if (handled.status === 'handled') handled.run()
  expect(open).toHaveBeenCalledTimes(1)
  expect(command.resolve({ modal: 'other', region: 'editable', target: null }).status).toBe('blocked')
  const disabled = captureCommand(() => 'Quick note', open, () => false)
  expect(disabled.resolve({ modal: null, region: 'page', target: null })).toEqual({ status: 'blocked', reason: 'disabled' })
  dispose()
  expect(registry.catalog.getSnapshot()).toEqual([])
  await ctx.fiber.dispose()
})
