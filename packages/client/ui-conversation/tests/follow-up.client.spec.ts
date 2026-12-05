// @vitest-environment jsdom
import { act, renderHook, cleanup } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { followUpTurn, useFollowUp } from '../src/client/skeleton/use-follow-up.ts'

afterEach(cleanup)

it('requires a complete human exchange at the tail and one earlier exchange', () => {
  const entry = (turn: number, prompt: string, response: string) => ({ turn, seq: turn as SessionSeq, prompt, response })
  const automated = entry(1, '', 'scheduled response')
  const first = entry(2, 'Why?', 'Because…')
  const open = entry(3, 'How?', '')
  const second = entry(3, 'How?', 'Like this.')
  expect(followUpTurn(undefined)).toBeUndefined()
  expect(followUpTurn([automated, first])).toBeUndefined()
  expect(followUpTurn([first, open])).toBeUndefined()
  expect(followUpTurn([first, automated, second])).toBe(3)
  expect(followUpTurn([first, second, entry(4, '', 'automated')])).toBeUndefined()
})

it('discards a late reply from the previous session, even with the same turn number', async () => {
  const oldSession = 'old' as SessionId, currentSession = 'current' as SessionId
  const stale = Promise.withResolvers<string>()
  const fresh = Promise.withResolvers<string>()
  const request = vi.fn((id: SessionId, _turn: number, _signal: AbortSignal) => id === oldSession ? stale.promise : fresh.promise)
  const view = renderHook(({ id, turn }: { id: SessionId; turn?: number }) => useFollowUp(id, turn, request), {
    initialProps: { id: oldSession, turn: 2 },
  })
  view.rerender({ id: currentSession, turn: 2 })
  expect(request.mock.calls[0]?.[2].aborted).toBe(true)
  await act(async () => { fresh.resolve('How do we verify the result?'); await fresh.promise })
  await act(async () => { stale.resolve('Wrong conversation'); await stale.promise })
  expect(view.result.current?.text).toBe('How do we verify the result?')
  view.rerender({ id: currentSession, turn: 2 })
  expect(request).toHaveBeenCalledTimes(2)
  view.rerender({ id: currentSession, turn: 3 })
  expect(view.result.current).toBeUndefined()
  view.unmount()
  expect(request.mock.calls[2]?.[2].aborted).toBe(true)
})
