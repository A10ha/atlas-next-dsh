/** 轮次选择只使用用户和助手公开展示的正文。 @module */
import { describe, expect, it } from 'vitest'
import { createAssistantMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, SessionSeq, type SessionEvent, type TurnEndReason } from '@deepseek-ai/dsh-session'
import { suggestionContext } from '../src/suggestions.ts'

function exchange(turn: number, reason: TurnEndReason = { kind: 'completed' }): SessionEvent[] {
  const seq = SessionSeq(turn * 10)
  const meta = { seq, time: 1 }
  return [
    { ...meta, type: 'turn/start', data: { turn } },
    { ...meta, type: 'user/message', data: createUserMessage({
      source: { kind: 'user' }, content: [{ type: 'text', text: `question ${turn}` }],
    }), surfaceOp: 'append' },
    { ...meta, type: 'user/message', data: createUserMessage({
      source: { kind: 'atlas-input-suggestion', sessionId: SessionId('elsewhere'), turn },
      content: [{ type: 'text', text: 'internal input' }],
    }), surfaceOp: 'append' },
    { ...meta, type: 'assistant/message', data: { turn, step: 1, stream: [],
      message: createAssistantMessage({ source: { provider: 'local', model: 'selected' },
        content: [{ type: 'reasoning', text: 'private reasoning' }, { type: 'text', text: `answer ${turn}` }] }) }, surfaceOp: 'append' },
    { ...meta, type: 'turn/end', data: { turn, reason } },
  ]
}

describe('conversation input suggestions', () => {
  it('passes only the latest three completed exchanges and the selected route', () => {
    const events = [1, 2, 3, 4].flatMap(turn => exchange(turn))
    expect(suggestionContext(events, 4, 8)).toEqual({ provider: 'local', model: 'selected', exchanges: [
      { user: 'question', assistant: 'answer 2' }, { user: 'question', assistant: 'answer 3' },
      { user: 'question', assistant: 'answer 4' },
    ] })
    const selected: SessionEvent<'model/selection'> = { type: 'model/selection', seq: SessionSeq(50), time: 4,
      data: { provider: 'another', model: 'new' } }
    expect(suggestionContext([...events, selected], 4, 30)).toMatchObject({ provider: 'another', model: 'new',
      exchanges: [{ user: 'question 2' }, { user: 'question 3' }, { user: 'question 4' }] })
  })

  it('rejects too few answers and stale, unfinished or interrupted turns', () => {
    const first = exchange(1)
    expect(suggestionContext(first, 1, 80)).toBeNull()
    const second = exchange(2)
    expect(suggestionContext([...first, ...second], 1, 80)).toBeNull()
    expect(suggestionContext([...first, ...second.slice(0, -1)], 2, 80)).toBeNull()
    expect(suggestionContext([...first, ...exchange(2, { kind: 'aborted', reason: { kind: 'user' } })], 2, 80)).toBeNull()
    expect(suggestionContext([...first, ...exchange(2, { kind: 'max-tokens' }), ...exchange(3)], 3, 80)?.exchanges)
      .toEqual([{ user: 'question 1', assistant: 'answer 1' }, { user: 'question 3', assistant: 'answer 3' }])
  })
})
