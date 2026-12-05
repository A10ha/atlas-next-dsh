import { describe, expect, it, vi } from 'vitest'
import type { ChannelCatalog } from '@deepseek-ai/dsh-atlas-channels/types'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { ChannelCatalogSource } from '../src/client/catalog.ts'
import { BotSessionGroupSource } from '../src/client/session-group.ts'

const botId = 'native-bot-session' as SessionId
const catalog = (sessionIds: SessionId[] = []): ChannelCatalog => ({
  nodes: [], routes: [], bindings: [], deliveries: [], statuses: [], authorizations: [], credentialPresence: {}, sessionIds,
})

describe('Bot sidebar identity source', () => {
  it('retains confirmed identities during a disconnect and follows locale changes', () => {
    const remote = new ChannelCatalogSource({ catalog: async () => ({ ok: true, value: catalog() }) })
    const locale = createSnapshotStore('zh')
    const group = new BotSessionGroupSource(remote.source, locale, () => locale.getSnapshot(), () => 'unavailable')
    expect(group.source.getSnapshot()).toMatchObject({ state: 'loading', sessionIds: [] })
    remote.accept(catalog([botId]))
    const confirmed = group.source.getSnapshot()
    remote.report(true, 'committed')
    expect(group.source.getSnapshot()).toBe(confirmed)
    remote.disconnected()
    expect(group.source.getSnapshot()).toMatchObject({ state: 'error', sessionIds: [botId], error: 'unavailable' })
    locale.set('en')
    expect(group.source.getSnapshot()).toMatchObject({ title: 'en', sessionIds: [botId] })
    remote.accept(catalog([botId]))
    expect(group.source.getSnapshot().state).toBe('ready')
    group.dispose()
    remote.dispose()
  })

  it('releases both subscriptions without accepting later catalog or locale values', () => {
    const remote = new ChannelCatalogSource({ catalog: async () => ({ ok: true, value: catalog() }) })
    const locale = createSnapshotStore('zh')
    const group = new BotSessionGroupSource(remote.source, locale, () => locale.getSnapshot(), () => 'unavailable')
    const changed = vi.fn()
    group.source.subscribe(changed)
    const before = group.source.getSnapshot()
    group.dispose()
    remote.accept(catalog([botId]))
    locale.set('en')
    expect(group.source.getSnapshot()).toBe(before)
    expect(changed).not.toHaveBeenCalled()
    remote.dispose()
  })
})
