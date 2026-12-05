/** 范围切换与失效期间，旧响应不能复活来源。 */
import { expect, it, vi } from 'vitest'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { AtlasEntityId, MemoryGraphQuery, MemoryEntityQuery, MemoryGraphSnapshot, MemoryResult, MemorySnapshot, MemoryGovernance, AtlasMemoryProposalId } from '@deepseek-ai/dsh-atlas-memory/types'
import { MemoryController } from '../src/client/controller.ts'

function searchRemote() {
  const status = { state: 'ready' as const, revision: 1, indexedEntries: 0, cachedVectors: 0, error: null }
  return {
    queryEntities: vi.fn(async (query: MemoryEntityQuery) => ({ ok: true as const,
      value: { ok: true as const, value: { revision: 1, scope: query.scope, items: [],
        offset: query.offset ?? 0, limit: query.limit ?? 20, total: 0, hasMore: false } } })),
    retrievalStatus: vi.fn(async () => ({ ok: true as const, value: status })),
    rebuildIndex: vi.fn(async () => ({ ok: true as const, value: status })),
  }
}

function governance(): MemoryGovernance {
  return { policyRevision: 0, exclusionRevision: 0, learning: { mode: 'manual', paused: false, conversations: false, materials: false, model: { kind: 'current' } },
    conversationsSince: null, materialsSince: null, temporarySessions: [], exclusions: [], changes: [], batches: [], proposals: [] }
}

it('drops superseded graph responses and clears evidence before a catalog refresh', async () => {
  const first = Promise.withResolvers<RemoteResult<MemoryResult<MemoryGraphSnapshot>>>()
  const second = Promise.withResolvers<RemoteResult<MemoryResult<MemoryGraphSnapshot>>>()
  const catalog = Promise.withResolvers<RemoteResult<MemorySnapshot & { governance: MemoryGovernance }>>()
  const graph = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const controller = new MemoryController({ ...searchRemote(), catalog: () => catalog.promise, graph })
  const older = controller.loadGraph({ scope: { kind: 'personal' }, includeCandidates: false })
  const newer = controller.loadGraph({ scope: { kind: 'project', key: '/project' }, includeCandidates: true })
  const value: MemoryGraphSnapshot = { revision: 9, scope: { kind: 'project', key: '/project' },
    entities: [], entries: [], relations: [], truncated: false }
  second.resolve({ ok: true, value: { ok: true, value } }); await newer
  first.resolve({ ok: true, value: { ok: true, value: { ...value, revision: 1, scope: { kind: 'personal' } } } }); await older
  expect(controller.getSnapshot().graph?.revision).toBe(9)
  void controller.refresh()
  expect(controller.getSnapshot().graph).toBeNull()
  controller.dispose()
  catalog.resolve({ ok: true, value: {
    revision: 10, entries: [], entities: [], relations: [],
    controls: { recall: true, capture: true, sessions: {} }, governance: governance(),
  } })
  await Promise.resolve()
  expect(controller.getSnapshot().graph).toBeNull()
})

it('reads background invalidations after a pending write without hiding its rejection', async () => {
  const write = Promise.withResolvers<RemoteResult<MemoryResult<boolean>>>()
  const snapshot: MemorySnapshot & { governance: MemoryGovernance } = { revision: 2, entries: [], entities: [], relations: [],
    controls: { recall: true, capture: true, sessions: {} }, governance: governance() }
  const catalog = vi.fn(async () => ({ ok: true as const, value: snapshot }))
  const graph = vi.fn(async (query: MemoryGraphQuery) => ({ ok: true as const, value: { ok: true as const,
    value: { revision: 2, scope: query.scope, entities: [], relations: [], entries: [], truncated: false } } }))
  const controller = new MemoryController({ ...searchRemote(), catalog, graph })
  const saving = controller.run(() => write.promise)
  await controller.invalidate()
  await controller.invalidate()
  expect(catalog).not.toHaveBeenCalled()
  write.resolve({ ok: true, value: { ok: false, code: 'source-unavailable' } })
  expect(await saving).toBe(false)
  expect(catalog).toHaveBeenCalledOnce()
  expect(controller.getSnapshot()).toMatchObject({ catalog: snapshot, busy: false, error: 'error.source-unavailable', saved: false })
  controller.dispose()
})

it('retains the proposal workspace across an authoritative refresh and drops late reads after stream failure', async () => {
  const first = Promise.withResolvers<RemoteResult<MemorySnapshot & { governance: MemoryGovernance }>>()
  const controller = new MemoryController({ ...searchRemote(), catalog: () => first.promise, graph: vi.fn() })
  const workspace = { id: 'proposal' as AtlasMemoryProposalId, draft: { title: 'Draft', text: 'Retain me', scope: { kind: 'personal' as const } } }
  controller.setReviewWorkspace(workspace)
  const reading = controller.refresh()
  controller.unavailable()
  first.resolve({ ok: true, value: { revision: 1, entries: [], entities: [], relations: [],
    controls: { recall: true, capture: true, sessions: {} }, governance: governance() } })
  await reading
  expect(controller.getSnapshot()).toMatchObject({ catalog: null, loading: false, error: 'error.generic', reviewWorkspace: workspace })
  controller.dispose()
})

it('returns to the scoped graph after the selected entity is removed', async () => {
  const catalog = vi.fn(async () => ({ ok: true as const, value: { revision: 3, entries: [], entities: [], relations: [],
    controls: { recall: true, capture: true, sessions: {} }, governance: governance() } }))
  const graph = vi.fn(async (query: MemoryGraphQuery) => ({ ok: true as const, value: { ok: true as const,
    value: { revision: 3, scope: query.scope, entities: [], relations: [], entries: [], truncated: false } } }))
  const controller = new MemoryController({ ...searchRemote(), catalog, graph })
  await controller.loadGraph({ scope: { kind: 'personal' }, includeCandidates: false, entityId: 'gone' as AtlasEntityId })
  await controller.refresh()
  expect(graph).toHaveBeenLastCalledWith({ scope: { kind: 'personal' }, includeCandidates: false })
  expect(controller.getSnapshot().error).toBeNull()
  controller.dispose()
})
