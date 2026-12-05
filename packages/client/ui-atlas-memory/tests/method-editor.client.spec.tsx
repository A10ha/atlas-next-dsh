// @vitest-environment jsdom
/** 方法工作区通过真实表单覆盖生成、取消、独立检查与保存版本。 */
import { useSyncExternalStore, type ComponentProps } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasMemoryId, AtlasPreparationId, AtlasValidationId, MemoryEntry, MemorySnapshot } from '@deepseek-ai/dsh-atlas-memory/types'
import { MethodEditor } from '../src/client/MethodEditor.tsx'
import type { MemoryView } from '../src/client/controller.ts'
import type { MemoryModelChoices } from '../src/client/model-choices.ts'
import type { MethodWorkspace } from '../src/client/method-draft.ts'
import type { MemoryInjected } from '../src/client/MemoryPage.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const t = makeTranslate(en)
const plan = { preparationId: 'preparation' as AtlasPreparationId, instruction: 'Classify HTTP errors', purpose: 'Classify statuses',
  steps: ['Read status', 'Assign category'], boundaries: ['Text only'], task: 'Input status 408', expectedJson: '{"category":"timeout"}' }
const empty: MemorySnapshot = { revision: 0, entries: [], entities: [], relations: [],
  controls: { recall: true, capture: true, sessions: {} } }
function memory(overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  return { id: 'method' as AtlasMemoryId, title: 'HTTP classification', kind: 'method', text: plan.instruction,
    methodPlan: plan, scope: { kind: 'personal' }, source: { text: 'Classify HTTP errors', label: 'User' },
    revision: 1, version: 'v1', status: 'candidate', enabled: true, entities: [], validations: [], history: [],
    reusedSessions: [], createdAt: 1, updatedAt: 1, ...overrides }
}
function deferred<T>() {
  let resolve: (value: T) => void = () => { throw new Error('Promise is not initialized') }
  const promise = new Promise<T>((complete) => { resolve = complete })
  return { promise, resolve }
}
function mount(options: {
  entry?: MemoryEntry | null
  workspace?: Partial<MethodWorkspace>
  models?: MemoryModelChoices
  catalog?: MemorySnapshot | null
  busy?: boolean
  error?: string | null
} = {}) {
  const entry = options.entry ?? null
  const workspace: MethodWorkspace = { id: entry?.id ?? 'new-method' as AtlasMemoryId, entry,
    instruction: entry?.methodPlan?.instruction ?? entry?.text ?? '', scope: { kind: 'personal' }, route: '', draft: null, attempt: null,
    ...options.workspace }
  const catalog = options.catalog === undefined ? { ...empty, entries: entry === null ? [] : [entry] } : options.catalog
  const state = createSnapshotStore<MemoryView>({ catalog,
    graph: null, graphQuery: { scope: { kind: 'personal' }, includeCandidates: false }, graphLoading: false, busy: false,
    loading: false, error: null, saved: false })
  const models = createSnapshotStore<MemoryModelChoices>(options.models ?? { status: 'ready', partial: false,
    selection: { provider: 'local', model: 'review' }, items: [{ provider: 'local', model: 'review', label: 'Local review' },
      { provider: 'remote', model: 'alternate', label: 'Alternate review' }] })
  const actions = {
    useMemory: select => useSyncExternalStore(listener => state.subscribe(listener), () => select(state.getSnapshot())),
    useModels: select => useSyncExternalStore(listener => models.subscribe(listener), () => select(models.getSnapshot())),
    useLearning: select => select({ status: null, reading: false, busy: false, error: null }),
    onRefresh: vi.fn(async () => {}), onLoadModels: vi.fn(async () => {}), onGraph: vi.fn(async () => {}),
    onCandidate: vi.fn(async () => 'saved' as const), onCreate: vi.fn(async () => true),
    onEdit: vi.fn<MemoryInjected['onEdit']>(async () => true), onControls: vi.fn(async () => true), onLearning: vi.fn(async () => true),
    onTemporary: vi.fn(async () => true), onReview: vi.fn(async () => true), onReviewWorkspace: vi.fn(),
    onReadLearning: vi.fn(async () => {}), onCancelLearning: vi.fn(async () => {}), onRetryLearning: vi.fn(async () => {}),
    onEntity: vi.fn(async () => true), onEntityCommand: vi.fn(async () => true), onQueryEntities: vi.fn(async () => {}),
    onRetrievalStatus: vi.fn(async () => {}), onRebuildIndex: vi.fn(async () => {}), onRelate: vi.fn(async () => true),
    onMethodWorkspace: vi.fn<MemoryInjected['onMethodWorkspace']>(),
    onMaterialEditing: vi.fn<MemoryInjected['onMaterialEditing']>(),
    onPrepare: vi.fn<MemoryInjected['onPrepare']>(async () => null), onCancelPreparation: vi.fn<MemoryInjected['onCancelPreparation']>(async () => true),
    onValidate: vi.fn<MemoryInjected['onValidate']>(async () => true), onCancelValidation: vi.fn<MemoryInjected['onCancelValidation']>(async () => {}),
  } satisfies ComponentProps<typeof MethodEditor>['actions']
  const props: ComponentProps<typeof MethodEditor> = { workspace, actions, t, busy: options.busy ?? false,
    error: options.error ?? null, onClose: vi.fn(), renderFactorySlot: (_name, input) => {
      const scope = input as Pick<FactoryComponentPropsOf<'atlas.memory.scope'>, 'onChange'>
      return <button type="button" onClick={() => { scope.onChange({ kind: 'project', key: '/synthetic-project' }) }}>Project fixture</button>
    } }
  const view = render(<MethodEditor {...props} />)
  return { props, actions, state, models, view }
}
function instruction(value: string): void { fireEvent.change(screen.getByRole('textbox', { name: en.methodInstruction }), { target: { value } }) }
function submitComposer(): void { fireEvent.submit(screen.getByRole('textbox', { name: en.methodInstruction }).closest('form')!) }

it('shows empty, loading and incomplete model catalogs and refreshes without losing the instruction', () => {
  const f = mount({ models: { status: 'ready', partial: false, items: [] } })
  expect(screen.getByRole('status').textContent).toBe(en.noModels)
  instruction('Retained instruction')
  fireEvent.click(screen.getByRole('button', { name: en.refresh }))
  expect(f.actions.onLoadModels).toHaveBeenCalledOnce()
  act(() => { f.models.set({ status: 'loading', partial: false, items: [] }) })
  expect(screen.getByRole('combobox', { name: en.model }).textContent).toContain(en.loadingModels)
  submitComposer(); expect(f.actions.onPrepare).not.toHaveBeenCalled()
  act(() => { f.models.set({ status: 'error', partial: false, items: [] }) })
  expect(screen.getByRole('alert').textContent).toBe(en.modelCatalogFailed)
  act(() => { f.models.set({ status: 'ready', partial: true, items: [] }) })
  expect(screen.getByRole('alert').textContent).toBe(en.modelCatalogFailed)
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.methodInstruction }).value).toBe('Retained instruction')
})

it('keeps one idempotency attempt for retries and replaces it when the instruction or selected model changes', async () => {
  const f = mount(); instruction('Classify transport failures')
  fireEvent.click(screen.getByRole('button', { name: 'Project fixture' }))
  submitComposer(); await waitFor(() => { expect(f.actions.onPrepare).toHaveBeenCalledOnce() })
  await waitFor(() => { expect(screen.queryByRole('button', { name: en.cancel })).toBeNull() })
  const first = f.actions.onPrepare.mock.calls[0]?.[0]
  expect(first).toEqual(expect.objectContaining({ id: f.props.workspace.id, ifVersion: null, instruction: 'Classify transport failures',
    scope: { kind: 'project', key: '/synthetic-project' }, provider: 'local', model: 'review' }))
  submitComposer(); await waitFor(() => { expect(f.actions.onPrepare).toHaveBeenCalledTimes(2) })
  expect(f.actions.onPrepare.mock.calls[1]?.[0].preparationId).toBe(first?.preparationId)
  await waitFor(() => { expect(screen.queryByRole('button', { name: en.cancel })).toBeNull() })
  instruction('Classify application failures')
  fireEvent.click(screen.getByRole('combobox', { name: en.model }))
  fireEvent.click(screen.getByRole('option', { name: 'Alternate review' }))
  submitComposer(); await waitFor(() => { expect(f.actions.onPrepare).toHaveBeenCalledTimes(3) })
  expect(f.actions.onPrepare.mock.calls[2]?.[0]).toEqual(expect.objectContaining({ provider: 'remote', model: 'alternate' }))
  expect(f.actions.onPrepare.mock.calls[2]?.[0].preparationId).not.toBe(first?.preparationId)
})

it('retains preparation outcomes until a newer authoritative revision arrives and validates the selected model', async () => {
  const f = mount({ entry: memory({ methodPlan: undefined }) })
  f.actions.onPrepare.mockResolvedValueOnce(memory({ version: 'v2', revision: 2 }))
  submitComposer()
  await waitFor(() => { expect(screen.getByText(plan.purpose)).toBeDefined() })
  expect(f.actions.onPrepare).toHaveBeenCalledWith(expect.objectContaining({ ifVersion: 'v1', scope: { kind: 'personal' } }))
  fireEvent.click(screen.getByRole('button', { name: en.validate }))
  expect(f.actions.onValidate).toHaveBeenCalledWith({ id: f.props.workspace.id, ifVersion: 'v2', format: 'json', provider: 'local', model: 'review' })
  act(() => { f.state.set({ ...f.state.getSnapshot(), catalog: { ...empty, entries: [memory({ revision: 3, version: 'v3',
    title: 'New authoritative plan', methodPlan: { ...plan, boundaries: [] } })] } }) })
  expect(screen.getByRole('heading', { name: 'New authoritative plan' })).toBeDefined()
  expect(screen.queryByText(en.methodBoundaries)).toBeNull()
})

it('cancels an active preparation, reports an unconfirmed cancellation and ignores a result after unmount', async () => {
  const f = mount(); const result = deferred<MemoryEntry | null>(); f.actions.onPrepare.mockReturnValueOnce(result.promise)
  f.actions.onCancelPreparation.mockResolvedValueOnce(false)
  instruction('Classify HTTP errors'); submitComposer()
  expect(screen.getByRole('button', { name: en.preparingMethod }).hasAttribute('disabled')).toBe(true)
  submitComposer(); expect(f.actions.onPrepare).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(en['error.generic']) })
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  await waitFor(() => { expect(f.actions.onCancelPreparation).toHaveBeenCalledTimes(2) })
  f.view.unmount(); expect(f.actions.onCancelPreparation).toHaveBeenCalledTimes(2)
  await act(async () => { result.resolve(memory()); await result.promise })
})

it('retains an active preparation after its cancellation response is lost and permits retry after settlement', async () => {
  const f = mount()
  const result = deferred<MemoryEntry | null>()
  f.actions.onPrepare.mockReturnValueOnce(result.promise)
  f.actions.onCancelPreparation.mockRejectedValueOnce(new Error('Cancellation response lost'))
  instruction('Keep this preparation instruction'); submitComposer()
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(en['error.generic']) })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.preparingMethod }).disabled).toBe(true)
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.methodInstruction }).value).toBe('Keep this preparation instruction')
  expect(f.props.onClose).not.toHaveBeenCalled()
  submitComposer(); expect(f.actions.onPrepare).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  await waitFor(() => { expect(f.actions.onCancelPreparation).toHaveBeenCalledTimes(2) })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.preparingMethod }).disabled).toBe(true)
  await act(async () => { result.resolve(null); await result.promise })
  await waitFor(() => { expect(screen.queryByRole('button', { name: en.cancel })).toBeNull() })
  expect(screen.queryByRole('alert')).toBeNull()
  f.view.rerender(<MethodEditor {...f.props} error={en['error.preparation-failed']} />)
  expect(screen.getByRole('alert').textContent).toBe(en['error.preparation-failed'])
  f.view.rerender(<MethodEditor {...f.props} />)
  submitComposer()
  await waitFor(() => { expect(f.actions.onPrepare).toHaveBeenCalledTimes(2) })
  expect(screen.queryByRole('alert')).toBeNull()
})

it.each(['idle', 'retry'] as const)('ignores an obsolete cancellation rejection while the workspace is %s', async (phase) => {
  const f = mount()
  const first = deferred<MemoryEntry | null>(), second = deferred<MemoryEntry | null>()
  const cancelled = Promise.withResolvers<boolean>()
  f.actions.onPrepare.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  f.actions.onCancelPreparation.mockReturnValueOnce(cancelled.promise)
  instruction('Reuse the same preparation identity'); submitComposer()
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  await act(async () => { first.resolve(null); await first.promise })
  await waitFor(() => { expect(screen.queryByRole('button', { name: en.cancel })).toBeNull() })
  if (phase === 'retry') {
    submitComposer()
    expect(f.actions.onPrepare).toHaveBeenCalledTimes(2)
    expect(f.actions.onPrepare.mock.calls[1]?.[0].preparationId).toBe(f.actions.onPrepare.mock.calls[0]?.[0].preparationId)
  }
  await act(async () => { cancelled.reject(new Error('Obsolete cancellation response')); await Promise.allSettled([cancelled.promise]) })
  expect(screen.queryByRole('alert')).toBeNull()
  if (phase === 'retry') expect(screen.getByRole<HTMLButtonElement>('button', { name: en.preparingMethod }).disabled).toBe(true)
  await act(async () => { second.resolve(null); await second.promise })
})

it.each(['refused', 'rejected'] as const)('does not report a late %s cancellation after the workspace was closed', async (outcome) => {
  const f = mount(); const result = deferred<MemoryEntry | null>(); const cancelled = Promise.withResolvers<boolean>()
  f.actions.onPrepare.mockReturnValueOnce(result.promise); f.actions.onCancelPreparation.mockReturnValueOnce(cancelled.promise)
  instruction('Prepare a candidate'); submitComposer(); fireEvent.click(screen.getByRole('button', { name: en.cancel })); f.view.unmount()
  await act(async () => {
    if (outcome === 'refused') cancelled.resolve(false)
    else cancelled.reject(new Error('Late cancellation response lost'))
    result.resolve(null)
    await Promise.allSettled([cancelled.promise, result.promise])
  })
})

it('keeps invalid JSON drafts visible and saves edits against the original observed version', async () => {
  const original = memory(); const f = mount({ entry: original })
  fireEvent.click(screen.getByRole('button', { name: en.edit }))
  const fields = [[en.titleField, 'Revised title'], [en.methodPurpose, 'Revised purpose'], [en.methodSteps, ' Read input \n\n Classify error '],
    [en.methodBoundaries, ' No network \n '], [en.methodExample, 'Input 500'], [en.methodExpectedJson, '{invalid']] as const
  for (const [name, value] of fields) fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: en.revise }))
  expect(screen.getByRole('alert').textContent).toBe(en['error.invalid']); expect(f.actions.onEdit).not.toHaveBeenCalled()
  fireEvent.change(screen.getByRole('textbox', { name: en.methodExpectedJson }), { target: { value: ' { "category": "server" } ' } })
  f.actions.onEdit.mockResolvedValueOnce(false)
  fireEvent.click(screen.getByRole('button', { name: en.revise }))
  await waitFor(() => { expect(f.actions.onEdit).toHaveBeenCalledWith({ id: original.id, ifVersion: 'v1', action: 'revise', title: 'Revised title',
    text: 'Revised purpose\n1. Read input\n2. Classify error\nNo network', source: original.source,
    methodPlan: { ...plan, purpose: 'Revised purpose', steps: ['Read input', 'Classify error'], boundaries: ['No network'],
      task: 'Input 500', expectedJson: '{"category":"server"}' } }) })
  expect(screen.getByRole('textbox', { name: en.titleField })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.revise }))
  await waitFor(() => { expect(screen.queryByRole('textbox', { name: en.titleField })).toBeNull() })
})

it('preserves a restored draft without a live entry and lets the user cancel it or discard the workspace', () => {
  const original = memory()
  const draft = { title: original.title, purpose: plan.purpose, steps: plan.steps.join('\n'), boundaries: '', task: plan.task,
    expectedJson: plan.expectedJson, baseVersion: original.version, baseSource: original.source, basePlan: plan }
  const f = mount({ workspace: { draft }, catalog: null })
  submitComposer(); expect(f.actions.onPrepare).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.back }))
  let dialog = screen.getByRole('dialog', { name: en.discardTitle })
  fireEvent.click(within(dialog).getByRole('button', { name: en.close }))
  fireEvent.click(screen.getByRole('button', { name: en.back }))
  dialog = screen.getByRole('dialog', { name: en.discardTitle })
  fireEvent.click(within(dialog).getByRole('button', { name: en.keepEditing }))
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  expect(screen.getByText(en.methodPlanMissing)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.back }))
  expect(f.props.onClose).toHaveBeenCalledOnce()
  instruction('Unsaved instruction'); fireEvent.click(screen.getByRole('button', { name: en.back }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.discard }))
  expect(f.props.onClose).toHaveBeenCalledTimes(2)
})

it('shows only the current revision check, cancels a running check and closes only after successful adoption', async () => {
  const validation = { id: 'validation' as AtlasValidationId, sessionId: 'check-session' as import('@deepseek-ai/dsh-session/types').SessionId,
    revision: 1, prompt: 'Check', expected: '{}', status: 'running' as const, output: 'Working', inputTokens: 1, outputTokens: 2, at: 1 }
  const current = memory({ validations: [validation] }); const f = mount({ entry: current })
  fireEvent.click(screen.getByRole('button', { name: en.cancelProbe }))
  expect(f.actions.onCancelValidation).toHaveBeenCalledWith(validation.id)
  act(() => { f.state.set({ ...f.state.getSnapshot(), catalog: { ...empty, entries: [memory({ validations: [{ ...validation, status: 'passed', output: '{"ok":true}' }] })] } }) })
  f.actions.onEdit.mockResolvedValueOnce(false)
  fireEvent.click(screen.getByRole('button', { name: en.adopt }))
  await waitFor(() => { expect(f.actions.onEdit).toHaveBeenCalledOnce() }); expect(f.props.onClose).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.adopt }))
  await waitFor(() => { expect(f.props.onClose).toHaveBeenCalledOnce() })
  act(() => { f.state.set({ ...f.state.getSnapshot(), catalog: { ...empty, entries: [memory({ status: 'confirmed',
    validations: [{ ...validation, revision: 0 }] })] } }) })
  expect(screen.queryByText('Working')).toBeNull(); expect(screen.queryByRole('button', { name: en.adopt })).toBeNull()
})

it('refreshes a retained failure and rejects form submission while another operation is busy', () => {
  const f = mount({ entry: memory(), error: en['error.conflict'], busy: true })
  expect(screen.getByRole('alert').textContent).toBe(en['error.conflict'])
  submitComposer(); expect(f.actions.onPrepare).not.toHaveBeenCalled()
  f.view.rerender(<MethodEditor {...f.props} busy={false} />)
  fireEvent.click(screen.getAllByRole('button', { name: en.refresh }).at(-1)!)
  expect(f.actions.onRefresh).toHaveBeenCalledOnce()
})

it('checks an independent owner example on the current revision without preparing another plan', () => {
  const f = mount({ entry: memory({ methodPlan: undefined }) })
  fireEvent.click(screen.getByText(en.methodOwnExample))
  fireEvent.change(screen.getByLabelText(en.methodExample), { target: { value: 'Classify status 404' } })
  fireEvent.change(screen.getByLabelText(en.methodExpectedJson), { target: { value: '{"category":"missing"}' } })
  fireEvent.click(screen.getByRole('button', { name: en.methodRunExample }))
  expect(f.actions.onValidate).toHaveBeenCalledWith({ id: 'method', ifVersion: 'v1', format: 'json', provider: 'local', model: 'review',
    sample: { task: 'Classify status 404', expectedJson: '{"category":"missing"}' } })
  expect(f.actions.onPrepare).not.toHaveBeenCalled()
})
