import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { describe, expect, it, vi } from 'vitest'
import type { SessionGroupSnapshot } from '../src/client/contract/session-groups.ts'
import { ordinarySessions, SessionGroups } from '../src/client/session-groups.ts'

const normal = 'normal' as SessionId
const bot = 'bot' as SessionId
const list: SessionListState = { phase: 'ready', ids: [normal, bot], projectionsBySession: {}, byId: {
  [normal]: { id: normal, title: 'Bot · ordinary title', displayTitle: 'normal', blank: false, running: false, updatedAt: 1, retainedBy: {} },
  [bot]: { id: bot, title: 'Renamed conversation', displayTitle: 'bot', blank: false, running: false, updatedAt: 2, retainedBy: {} },
} }

describe('Session display groups', () => {
  it('classifies exact identities reactively and restores the default display after disposal', () => {
    const groups = new SessionGroups()
    expect(ordinarySessions(list, groups.source.getSnapshot())).toBe(list)
    const source = createSnapshotStore<SessionGroupSnapshot>({ title: 'Bot', sessionIds: [bot], state: 'ready' })
    const notified = vi.fn()
    groups.source.subscribe(notified)
    const stop = groups.register({ id: 'bots', source })
    expect(ordinarySessions(list, groups.source.getSnapshot()).ids).toEqual([normal])
    expect(list.ids).toEqual([normal, bot])
    source.set({ title: 'Automations', sessionIds: [normal], state: 'ready' })
    expect(ordinarySessions(list, groups.source.getSnapshot()).ids).toEqual([bot])
    expect(groups.source.getSnapshot().groups[0]?.title).toBe('Automations')
    stop()
    const count = notified.mock.calls.length
    stop()
    source.set({ title: 'ignored', sessionIds: [bot], state: 'ready' })
    expect(notified).toHaveBeenCalledTimes(count)
    expect(ordinarySessions(list, groups.source.getSnapshot())).toBe(list)
  })

  it('waits for initial classification and retains confirmed identities through reconnect errors', () => {
    const groups = new SessionGroups()
    const source = createSnapshotStore<SessionGroupSnapshot>({ title: 'Bot', sessionIds: [], state: 'loading' })
    groups.register({ id: 'bots', source })
    expect(groups.source.getSnapshot().ready).toBe(false)
    expect(ordinarySessions(list, groups.source.getSnapshot()).ids).toEqual([])
    source.set({ title: 'Bot', sessionIds: [], state: 'error', error: 'Unavailable' })
    expect(groups.source.getSnapshot().ready).toBe(false)
    source.set({ title: 'Bot', sessionIds: [bot], state: 'ready' })
    source.set({ title: 'Bot', sessionIds: [], state: 'loading' })
    expect(groups.source.getSnapshot().ready).toBe(true)
    expect(ordinarySessions(list, groups.source.getSnapshot()).ids).toEqual([normal])
    source.set({ title: 'Bot', sessionIds: [], state: 'error', error: 'Unavailable' })
    expect(groups.source.getSnapshot().groups[0]).toMatchObject({ state: 'error', sessionIds: [bot] })
    source.set({ title: 'Bot', sessionIds: [], state: 'ready' })
    expect(ordinarySessions(list, groups.source.getSnapshot())).toBe(list)
    groups.dispose()
  })

  it('rejects duplicate registrations and assigns overlapping members to the first live group', () => {
    const groups = new SessionGroups()
    const source = createSnapshotStore<SessionGroupSnapshot>({ title: 'Bot', sessionIds: [bot, bot], state: 'ready' })
    const stop = groups.register({ id: 'first', source })
    expect(() => groups.register({ id: 'first', source })).toThrow('duplicate Session group')
    groups.register({ id: 'second', source })
    expect(groups.source.getSnapshot().groups.map(group => group.sessionIds)).toEqual([[bot], []])
    stop()
    expect(groups.source.getSnapshot().groups[0]?.sessionIds).toEqual([bot])
    groups.dispose()
    expect(groups.source.getSnapshot()).toEqual({ groups: [], ready: true })
  })

  it('rolls back a failed subscription and ignores a callback retained after unregister', () => {
    const groups = new SessionGroups()
    const value: SessionGroupSnapshot = { title: 'Bot', sessionIds: [bot], state: 'ready' }
    expect(() => groups.register({ id: 'bots', source: { getSnapshot: () => value, subscribe: () => { throw new Error('unavailable') } } })).toThrow('unavailable')
    let callback = () => {}
    const unsubscribe = vi.fn()
    const stop = groups.register({ id: 'bots', source: { getSnapshot: () => value, subscribe: (listener) => { callback = listener; return unsubscribe } } })
    stop()
    const snapshot = groups.source.getSnapshot()
    callback()
    expect(groups.source.getSnapshot()).toBe(snapshot)
    expect(unsubscribe).toHaveBeenCalledOnce()
  })
})
