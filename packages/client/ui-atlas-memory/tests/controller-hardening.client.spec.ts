/** 目录、索引与实体读回分别隔离失败、迟到结果和卸载。 */
import { afterEach, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type {} from '@deepseek-ai/dsh-atlas-memory/remote'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { MemorySnapshot, MemoryGovernance, MemoryGraphQuery, MemoryEntityQuery, MemoryResult, AtlasEntityId, AtlasMemoryProposalId } from '@deepseek-ai/dsh-atlas-memory/types'
import { MemoryController } from '../src/client/controller.ts'

const controllers: MemoryController[] = []
afterEach(() => { for (const controller of controllers.splice(0)) controller.dispose() })
const scope = { kind: 'personal' as const }
const query: MemoryGraphQuery = { scope, includeCandidates: false }
const entityQuery: MemoryEntityQuery = { scope, offset: 20, limit: 20 }
const refusal = { ok: false as const, error: new RemoteError('gateway/internal', 'Controlled disconnection', {}) }
function fixture() {
  const governance: MemoryGovernance = { policyRevision: 0, exclusionRevision: 0, conversationsSince: null, materialsSince: null,
    temporarySessions: [], batches: [], changes: [], proposals: [], exclusions: [],
    learning: { mode: 'manual', paused: false, conversations: false, materials: false, model: { kind: 'current' } } }
  const catalog: MemorySnapshot & { governance: MemoryGovernance } = { revision: 1, entries: [], entities: [], relations: [],
    controls: { capture: true, recall: true, sessions: {} }, governance }
  const remote = {
    catalog: vi.fn<ClientRemote['atlasMemory']['catalog']>().mockResolvedValue({ ok: true, value: catalog }),
    graph: vi.fn<ClientRemote['atlasMemory']['graph']>().mockResolvedValue({ ok: true, value: { ok: true, value: {
      revision: 1, scope, entities: [], entries: [], relations: [], truncated: false,
    } } }),
    queryEntities: vi.fn<ClientRemote['atlasMemory']['queryEntities']>().mockResolvedValue({ ok: true, value: { ok: true, value: {
      revision: 1, scope, items: [], offset: 0, limit: 20, total: 0, hasMore: false,
    } } }),
    retrievalStatus: vi.fn<ClientRemote['atlasMemory']['retrievalStatus']>().mockResolvedValue({ ok: true, value: {
      revision: 1, state: 'ready', indexedEntries: 0, cachedVectors: 0, error: null,
    } }),
    rebuildIndex: vi.fn<ClientRemote['atlasMemory']['rebuildIndex']>().mockResolvedValue({ ok: true, value: {
      revision: 2, state: 'ready', indexedEntries: 0, cachedVectors: 0, error: null,
    } }),
  }
  const controller = new MemoryController(remote)
  controllers.push(controller)
  return { controller, remote, catalog }
}

it.each(['refusal', 'throw'] as const)('retains authoritative knowledge after a catalog %s', async (failure) => {
  const { controller, remote, catalog } = fixture()
  await controller.refresh()
  if (failure === 'refusal') remote.catalog.mockResolvedValueOnce(refusal)
  else remote.catalog.mockRejectedValueOnce(new Error('Controlled read failure'))
  await controller.refresh()
  expect(controller.getSnapshot()).toMatchObject({ catalog, loading: false, error: 'error.generic', graph: null })
})

it('ignores a superseded catalog rejection and performs no catalog work after disposal', async () => {
  const { controller, remote } = fixture()
  const older = Promise.withResolvers<Awaited<ReturnType<typeof remote.catalog>>>()
  remote.catalog.mockReturnValueOnce(older.promise)
  const pending = controller.refresh()
  await controller.refresh()
  const current = controller.getSnapshot()
  older.reject(new Error('Obsolete read failure')); await pending
  expect(controller.getSnapshot()).toBe(current)
  controller.dispose()
  await controller.refresh(); await controller.invalidate()
  expect(remote.catalog).toHaveBeenCalledTimes(2)
})

it.each(['carrier', 'business', 'throw'] as const)('drops unverified graph and entity pages after a %s failure', async (failure) => {
  const { controller, remote } = fixture()
  await controller.loadGraph(query); await controller.loadEntities(entityQuery)
  if (failure === 'carrier') {
    remote.graph.mockResolvedValueOnce(refusal); remote.queryEntities.mockResolvedValueOnce(refusal)
  } else if (failure === 'business') {
    remote.graph.mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'not-found' } })
    remote.queryEntities.mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'invalid' } })
  } else {
    remote.graph.mockRejectedValueOnce(new Error('Graph disconnected'))
    remote.queryEntities.mockRejectedValueOnce(new Error('Catalog disconnected'))
  }
  await controller.loadGraph(query); await controller.loadEntities(entityQuery)
  expect(controller.getSnapshot()).toMatchObject({ graph: null, entityPage: undefined,
    graphLoading: false, entitiesLoading: false, error: 'error.generic' })
})

it.each(['graph', 'entities', 'retrieval'] as const)('ignores an older rejected %s request after a newer request succeeds', async (kind) => {
  const { controller, remote } = fixture()
  const older = Promise.withResolvers<never>()
  const load = kind === 'graph' ? () => controller.loadGraph(query) : kind === 'entities' ?
    () => controller.loadEntities(entityQuery) : () => controller.readRetrieval()
  if (kind === 'graph') remote.graph.mockReturnValueOnce(older.promise)
  else if (kind === 'entities') remote.queryEntities.mockReturnValueOnce(older.promise)
  else remote.retrievalStatus.mockReturnValueOnce(older.promise)
  const pending = load(); await load()
  const current = controller.getSnapshot()
  older.reject(new Error('Obsolete request')); await pending
  expect(controller.getSnapshot()).toBe(current)
})

it.each(['entities', 'retrieval'] as const)('does not publish a late successful %s response after stream invalidation or disposal', async (kind) => {
  const { controller, remote } = fixture()
  const later = Promise.withResolvers<Awaited<ReturnType<typeof remote.queryEntities>>>()
  const retrieval = Promise.withResolvers<Awaited<ReturnType<typeof remote.retrievalStatus>>>()
  if (kind === 'entities') remote.queryEntities.mockReturnValueOnce(later.promise)
  else remote.retrievalStatus.mockReturnValueOnce(retrieval.promise)
  const pending = kind === 'entities' ? controller.loadEntities(entityQuery) : controller.readRetrieval()
  controller.unavailable()
  const invalid = controller.getSnapshot()
  later.resolve({ ok: true, value: { ok: true, value: { revision: 0, scope, items: [], offset: 0, limit: 20, total: 0, hasMore: false } } })
  retrieval.resolve({ ok: true, value: { revision: 0, state: 'closed', indexedEntries: 0, cachedVectors: 0, error: null } })
  await pending
  expect(controller.getSnapshot()).toBe(invalid)
  controller.dispose(); controller.reportUnconfirmed(); controller.unavailable()
  expect(controller.getSnapshot()).toBe(invalid)
})

it('preserves the last index status after failures and distinguishes an explicit local rebuild', async () => {
  const { controller, remote } = fixture()
  await controller.readRetrieval()
  const observed = controller.getSnapshot().retrieval
  remote.retrievalStatus.mockResolvedValueOnce(refusal)
  await controller.readRetrieval()
  expect(controller.getSnapshot()).toMatchObject({ retrieval: observed, retrievalFailed: true, retrievalLoading: false })
  remote.retrievalStatus.mockRejectedValueOnce(new Error('Index read disconnected'))
  await controller.readRetrieval()
  expect(controller.getSnapshot().retrievalFailed).toBe(true)
  await controller.readRetrieval(true)
  expect(remote.rebuildIndex).toHaveBeenCalledOnce()
  expect(controller.getSnapshot()).toMatchObject({ retrieval: { revision: 2 }, retrievalFailed: false, retrievalLoading: false })
})

it.each(['carrier', 'throw'] as const)('reports an unconfirmed %s write without inventing success', async (failure) => {
  const { controller, remote } = fixture()
  const operation = vi.fn(async (): Promise<{ ok: true; value: MemoryResult<boolean> } | { ok: false }> => {
    if (failure === 'throw') throw new Error('Write response lost')
    return { ok: false }
  })
  expect(await controller.run(operation)).toBe(false)
  expect(controller.getSnapshot()).toMatchObject({ busy: false, saved: false, error: 'error.generic', failureNotice: 'error.generic' })
  expect(remote.catalog).not.toHaveBeenCalled()
})

it.each(['cancelled', 'preparation-failed', 'conflict'] as const)('ends a %s operation and permits the next explicit attempt', async (code) => {
  const { controller, remote } = fixture()
  expect(await controller.run(async () => ({ ok: true, value: { ok: false, code } }))).toBe(false)
  expect(controller.getSnapshot()).toMatchObject({ busy: false, saved: false,
    error: code === 'cancelled' ? null : `error.${code}`,
    failureNotice: code === 'cancelled' ? undefined : `error.${code}` })
  expect(remote.catalog).not.toHaveBeenCalled()
  expect(await controller.run(async () => ({ ok: true, value: { ok: true, value: true } }))).toBe(true)
  expect(controller.getSnapshot()).toMatchObject({ busy: false, saved: true, error: null, failureNotice: undefined })
})

it('serializes writes, publishes readback and releases observers and draft workspaces', async () => {
  const { controller, remote } = fixture()
  const observer = vi.fn(); const unsubscribe = controller.subscribe(observer)
  const write = Promise.withResolvers<{ ok: true; value: MemoryResult<boolean> }>()
  const pending = controller.run(() => write.promise)
  const duplicate = vi.fn(async () => ({ ok: true as const, value: { ok: true as const, value: true } }))
  expect(await controller.run(duplicate)).toBe(false)
  expect(duplicate).not.toHaveBeenCalled()
  write.resolve({ ok: true, value: { ok: true, value: true } }); expect(await pending).toBe(true)
  expect(remote.catalog).toHaveBeenCalledOnce()
  expect(controller.getSnapshot()).toMatchObject({ saved: true, error: null })
  controller.reportUnconfirmed(); controller.confirmReadback(); controller.dismissSaved()
  controller.setReviewWorkspace({ id: 'review' as AtlasMemoryProposalId, draft: null })
  controller.setReviewWorkspace(undefined); controller.setMethodWorkspace(undefined)
  expect(controller.getSnapshot()).toMatchObject({ saved: false, error: null, failureNotice: undefined, reviewWorkspace: undefined })
  const calls = observer.mock.calls.length; unsubscribe(); controller.dismissSaved()
  expect(observer).toHaveBeenCalledTimes(calls)
  controller.dispose()
  expect(await controller.run(duplicate)).toBe(false)
})

it('preserves an existing focused identity and the current catalog page on background invalidation', async () => {
  const { controller, remote, catalog } = fixture()
  const id = 'current' as AtlasEntityId
  catalog.entities.push({ id: 'other' as AtlasEntityId, name: 'Other', aliases: [], scope },
    { id, name: 'Current', aliases: [], scope })
  await controller.loadGraph({ ...query, entityId: id }); await controller.loadEntities(entityQuery)
  await controller.invalidate()
  expect(remote.graph).toHaveBeenLastCalledWith({ ...query, entityId: id })
  expect(remote.queryEntities).toHaveBeenLastCalledWith(entityQuery)
  expect(controller.getSnapshot().error).toBeNull()
})

it('keeps an unconfirmed write notice even when an observer clears the current error', async () => {
  const { controller } = fixture()
  let acknowledged = false
  const stop = controller.subscribe(() => {
    if (!acknowledged && controller.getSnapshot().error !== null) { acknowledged = true; controller.confirmReadback() }
  })
  expect(await controller.run(async () => ({ ok: false }))).toBe(false)
  expect(controller.getSnapshot()).toMatchObject({ saved: false, failureNotice: 'error.generic' })
  stop()
})
