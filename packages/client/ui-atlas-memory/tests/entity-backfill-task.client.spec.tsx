// @vitest-environment jsdom
/** 持续分类任务提供确切身份控制，重进页面仍可读回进度。 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AtlasEntityId, AtlasEntityClassificationId, EntityClassificationStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import { EntityBackfillPanel } from '../src/client/EntityBackfillPanel.tsx'
import type { MemoryView } from '../src/client/controller.ts'
import type { ClassificationView } from '../src/client/classification-controller.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const scope = { kind: 'personal' as const }
function task(): EntityClassificationStatus {
  return { id: 'task' as AtlasEntityClassificationId, scope, provider: 'controlled', revision: 1, state: 'running',
    total: 43, done: 11, applied: 7, skipped: 4, failed: 0, inFlight: 3, startedAt: 1, updatedAt: 1, error: null }
}
function mount(status: EntityClassificationStatus | null = null) {
  const memory = createSnapshotStore<MemoryView>({ catalog: { revision: 1, entries: [], relations: [],
    entities: ['one', 'two'].map(id => ({ id: id as AtlasEntityId, name: id, scope, aliases: [], revision: 1 })),
    controls: { recall: true, capture: true, sessions: {} } }, graph: null, graphLoading: false,
  graphQuery: { scope, includeCandidates: false }, loading: false, busy: false, error: null, saved: false })
  const state = createSnapshotStore<ClassificationView>({ status, verified: true, busy: false, error: null })
  const onStartClassification = vi.fn(async () => { state.set({ ...state.getSnapshot(), status: task() }) })
  const onControlClassification = vi.fn(async () => {})
  const onReadClassification = vi.fn(async () => {})
  const props = { scope, useMemory: bindSnapshotSelector(memory), useClassification: bindSnapshotSelector(state),
    useModels: <T,>(select: (value: { status: 'ready'; partial: boolean; items: { provider: string; model: string; label: string }[] }) => T) =>
      select({ status: 'ready', partial: false, items: [{ provider: 'controlled', model: 'deepseek-flash', label: 'Controlled / Flash' }] }),
    onLoadModels: vi.fn(async () => {}), onStartClassification, onControlClassification, onReadClassification, t: makeTranslate(en) }
  const page = render(<EntityBackfillPanel {...props} />)
  return { state, onStartClassification, onControlClassification, onReadClassification, page,
    remount: () => { page.unmount(); return render(<EntityBackfillPanel {...props} />) } }
}
function expand() { fireEvent.click(screen.getByRole('button', { name: /Classify unclassified entities/ })) }

it('offers pause and stop while classification is pending and addresses the observed task', async () => {
  const f = mount(); expand()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['backfill.run'] })) })
  expect(screen.getByRole('button', { name: 'Pause' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Stop' })).toBeDefined()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Pause' })) })
  expect(f.onControlClassification).toHaveBeenCalledWith({ id: 'task', action: 'pause' })
  act(() => { f.state.set({ ...f.state.getSnapshot(), status: { ...task(), state: 'paused', inFlight: 0 } }) })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Resume' })) })
  expect(f.onControlClassification).toHaveBeenLastCalledWith({ id: 'task', action: 'resume' })
})

it('keeps progress on remount without starting a second task and displays applied counts', async () => {
  const f = mount(task()); f.remount()
  expect(screen.getByRole('status').textContent).toContain('11/43 reviewed')
  expect(screen.getByRole('status').textContent).toContain('Applied 7')
  expect(f.onStartClassification).not.toHaveBeenCalled()
  expand()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop' })) })
  expect(f.onControlClassification).toHaveBeenCalledWith({ id: 'task', action: 'stop' })
})

it('retains last progress after disconnection and requires a refresh before task control', async () => {
  const f = mount(task()); expand()
  act(() => { f.state.set({ ...f.state.getSnapshot(), verified: false, error: 'read' }) })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Pause' }).disabled).toBe(true)
  expect(screen.getByRole('alert').textContent).toContain(en['backfill.readFailed'])
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.refresh })) })
  expect(f.onReadClassification).toHaveBeenCalledOnce()
  expect(screen.getByRole('status').textContent).toContain('11/43')
})
