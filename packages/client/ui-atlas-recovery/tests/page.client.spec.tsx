// @vitest-environment jsdom
/** 备份策略、精确文件确认与失败后的可恢复交互。 @module */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '../src/client/index.ts'
import { RecoveryPage, RecoveryNotice } from '../src/client/Page.tsx'
import { RecoveryModel, type RecoveryState } from '../src/client/model.ts'
import { en } from '../src/client/locales.ts'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { BackupPreview, RecoveryStatus, RestoreResult } from '@deepseek-ai/dsh-atlas-recovery/types'

afterEach(cleanup)
const report: RecoveryStatus = { preferences: { directory: '/local/backups', automatic: false, intervalHours: 24, keepCount: 7 },
  maxBackupBytes: 1000, revision: 'v1', records: [], lastBackupAt: null, nextBackupAt: null, automaticState: 'off', pendingRestore: false }
const preview: BackupPreview = { digest: 'confirmed-file', createdAt: 0, appVersion: 'current', files: 4, bytes: 8, sessions: 1, categories: [{ name: 'sessions', files: 1, bytes: 8 }], settings: [], secretsOmitted: [] }
function mount() {
  const source = createSnapshotStore<RecoveryState>({ status: 'ready', report, busy: false, notice: null })
  const actions = { close: vi.fn(), backup: vi.fn(async () => {}), preview: vi.fn(async () => preview),
    restore: vi.fn<() => Promise<RestoreResult | null>>(async () => ({ restartRequired: true, safetyBackup: 'safety.json' })),
    configure: vi.fn(async () => report), refresh: vi.fn(async () => {}), download: vi.fn(async () => {}),
    cancelRestore: vi.fn(async () => {}), dismissNotice: vi.fn(),
    t: makeTranslate(en), useRecovery: bindSnapshotSelector(source) }
  const ui = render(<RecoveryPage {...({} as GlobalStandardProps)} {...actions} />)
  return { source, actions, ui }
}
async function selectFile(text: string, name = 'current.json'): Promise<void> {
  const file = new File([text], name, { type: 'application/json' })
  Object.defineProperty(file, 'text', { value: async () => text })
  fireEvent.change(screen.getByLabelText(en.file), { target: { files: [file] } })
  await screen.findByRole('dialog', { name: en.previewTitle })
}

it('previews uploaded current-state backups and requires a separate confirmation for the exact document', async () => {
  const { actions } = mount()
  await selectFile('first')
  expect(actions.preview).toHaveBeenCalledExactlyOnceWith({ document: 'first' })
  expect(screen.getByRole('button', { name: en.restore }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: en.confirm }))
  fireEvent.click(screen.getByRole('button', { name: en.restore }))
  await waitFor(() => { expect(actions.restore).toHaveBeenCalledExactlyOnceWith({ document: 'first' }, 'confirmed-file') })
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  await selectFile('second', 'next.json')
  expect(screen.getByRole('button', { name: en.restore }).hasAttribute('disabled')).toBe(true)
})

it('keeps the preview after an unconfirmed restore and requires fresh confirmation before retry', async () => {
  const { actions } = mount(); actions.restore.mockResolvedValueOnce(null)
  await selectFile('same-document')
  fireEvent.click(screen.getByRole('checkbox', { name: en.confirm }))
  fireEvent.click(screen.getByRole('button', { name: en.restore }))
  await waitFor(() => { expect(actions.restore).toHaveBeenCalledOnce() })
  expect(screen.getByRole('dialog')).toBeDefined()
  expect(screen.getByRole('button', { name: en.restore }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: en.confirm }))
  fireEvent.click(screen.getByRole('button', { name: en.restore }))
  await waitFor(() => { expect(actions.restore).toHaveBeenCalledTimes(2) })
})

it('saves the directory and automatic policy through shared controls without losing the draft on query failure', async () => {
  const { source, actions } = mount()
  fireEvent.change(screen.getByLabelText(en.directory), { target: { value: '/another/backup' } })
  expect(screen.queryByRole('combobox', { name: en.interval })).toBeNull()
  fireEvent.click(screen.getByRole('switch', { name: en.automatic }))
  fireEvent.click(screen.getByRole('combobox', { name: en.interval }))
  fireEvent.click(screen.getByRole('option', { name: 'Every 6 hours' }))
  act(() => { source.set({ ...source.getSnapshot(), status: 'error' }) })
  expect(screen.getByLabelText(en.directory).getAttribute('value')).toBe('/another/backup')
  fireEvent.click(screen.getByRole('button', { name: en.save }))
  await waitFor(() => { expect(actions.configure).toHaveBeenCalledWith({ directory: '/another/backup', automatic: true, intervalHours: 6, keepCount: 7 }, 'v1') })
})

it('keeps pending restore visible and rejects oversized files before reading them', async () => {
  const { source, actions } = mount()
  const file = new File(['x'.repeat(1001)], 'large.json'); const read = vi.fn()
  Object.defineProperty(file, 'text', { value: read })
  fireEvent.change(screen.getByLabelText(en.file), { target: { files: [file] } })
  expect(screen.getByRole('alert').textContent).toBe(en['error.too-large'])
  expect(read).not.toHaveBeenCalled(); expect(actions.preview).not.toHaveBeenCalled()
  act(() => { source.set({ ...source.getSnapshot(), report: { ...report, pendingRestore: true } }) })
  expect(screen.getByRole('status').textContent).toContain(en.pending)
  expect(screen.getByRole('button', { name: en.create }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en.cancelPending }))
  expect(actions.cancelRestore).toHaveBeenCalledOnce()
})

it('reports structured failure in the global notification and retains the last known directory state', async () => {
  const model = new RecoveryModel(async () => ({ ok: true, value: report }))
  render(<RecoveryNotice {...({} as GlobalStandardProps)} useRecovery={bindSnapshotSelector(model.store)}
    dismissNotice={() => { model.dismiss() }} t={makeTranslate(en)}
    {...{ refresh: vi.fn(), configure: vi.fn(), backup: vi.fn(), download: vi.fn(),
      preview: vi.fn(), restore: vi.fn(), cancelRestore: vi.fn() }} />)
  await act(async () => {
    await model.perform(async () => ({ ok: false, error: new RemoteError('atlas-recovery/failed', 'busy', { code: 'busy' }) }))
  })
  expect(screen.getByText(en['error.busy'])).toBeDefined()
  expect(model.store.getSnapshot().report).toEqual(report)
  model.dispose()
})
