// @vitest-environment jsdom
/** 全局完成提示不占用底栏，也不会抢走输入焦点。 */
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasEmbeddingIndexId } from '@deepseek-ai/dsh-atlas-memory/types'
import { EmbeddingActivityNotice } from '../src/client/EmbeddingActivity.tsx'
import type { EmbeddingActivityView } from '../src/client/embedding-index.ts'
import { en, zh } from '../src/client/locales.ts'

afterEach(() => { cleanup(); vi.useRealTimers() })

it('announces terminal results without taking focus or reserving footer space', async () => {
  vi.useFakeTimers()
  const id = 'global-task' as AtlasEmbeddingIndexId
  const output = []
  for (const [language, dictionary] of [['en', en], ['zh', zh]] as const) {
    const source = createSnapshotStore<EmbeddingActivityView>({ status: null, notice: null })
    const dismiss = vi.fn()
    const ui = render(<><input aria-label="Draft"/><EmbeddingActivityNotice {...({} as GlobalStandardProps)}
      useEmbeddingActivity={bindSnapshotSelector(source)} dismissEmbeddingActivityNotice={dismiss} t={makeTranslate(dictionary)} /></>)
    const input = screen.getByRole('textbox')
    input.focus()
    expect(screen.queryByRole('alert')).toBeNull()
    for (const state of ['completed', 'cancelled', 'interrupted', 'failed'] as const) {
      act(() => { source.set({ status: null, notice: { id, state } }) })
      output.push({ language, state, notice: screen.getByRole('alert').textContent })
      expect(document.activeElement).toBe(input)
      expect(screen.queryByRole('region')).toBeNull()
      act(() => { vi.advanceTimersByTime(4000) })
      expect(dismiss).toHaveBeenCalledWith(id)
      act(() => { source.set({ status: null, notice: null }) })
    }
    ui.unmount()
  }
  await expect(`${JSON.stringify(output, null, 2)}\n`).toMatchFileSnapshot('./expected/semantic-main-activity.expected.json')
})
