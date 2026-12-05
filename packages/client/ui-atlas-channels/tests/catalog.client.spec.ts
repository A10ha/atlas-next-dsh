import { describe, expect, it, vi } from 'vitest'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { ChannelCatalog, ChannelMutationResult } from '@deepseek-ai/dsh-atlas-channels/types'
import { ChannelCatalogSource } from '../src/client/catalog.ts'

const empty = (): ChannelCatalog => ({
  nodes: [], routes: [], bindings: [], deliveries: [], statuses: [], authorizations: [], credentialPresence: {}, sessionIds: [],
})

describe('Bot live catalog ownership', () => {
  it('keeps a live update newer than an outstanding read and retains it during a carrier failure', async () => {
    const read = Promise.withResolvers<RemoteResult<ChannelCatalog>>()
    const source = new ChannelCatalogSource({ catalog: () => read.promise })
    const pending = source.refresh()
    const live = { ...empty(), credentialPresence: { bot: { bot_token: true } } }
    source.accept(live)
    read.resolve({ ok: true, value: empty() })
    await pending
    expect(source.source.getSnapshot().catalog).toBe(live)
    source.disconnected()
    expect(source.source.getSnapshot()).toMatchObject({ status: 'error', catalog: live })
    source.dispose()
  })

  it('retains a refused check result and stops publishing after unload', async () => {
    const source = new ChannelCatalogSource({ catalog: async () => ({ ok: true, value: empty() }) })
    const changed = vi.fn()
    source.source.subscribe(changed)
    expect(await source.mutate(async () => ({ ok: true, value: { ok: false, code: 'missing-credential' } }), 'bot')).toBe(false)
    expect(source.source.getSnapshot()).toMatchObject({ notice: { ok: false, code: 'missing-credential' }, checks: { bot: { ok: false, code: 'missing-credential' } } })
    const result = Promise.withResolvers<RemoteResult<ChannelMutationResult>>()
    const pending = source.mutate(() => result.promise)
    source.dispose()
    const calls = changed.mock.calls.length
    result.resolve({ ok: true, value: { ok: true, code: 'committed' } })
    expect(await pending).toBe(false)
    source.accept(empty())
    expect(changed).toHaveBeenCalledTimes(calls)
  })

  it('keeps the form busy until the post-save catalog read settles', async () => {
    const read = Promise.withResolvers<RemoteResult<ChannelCatalog>>()
    const reading = Promise.withResolvers<undefined>()
    const source = new ChannelCatalogSource({ catalog: () => { reading.resolve(undefined); return read.promise } })
    const pending = source.mutate(async () => ({ ok: true, value: { ok: true, code: 'committed' } }))
    await reading.promise
    expect(source.source.getSnapshot().busy).toBe(true)
    const duplicate = vi.fn(async () => ({ ok: true as const, value: { ok: true, code: 'committed' } }))
    expect(await source.mutate(duplicate)).toBe(false)
    expect(duplicate).not.toHaveBeenCalled()
    read.resolve({ ok: true, value: empty() })
    expect(await pending).toBe(true)
    expect(source.source.getSnapshot().busy).toBe(false)
    source.dispose()
  })
})
