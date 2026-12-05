/** 当前读取方保留新来源，缺少必读决策标签的读取方安全拒绝。 */
import { expect, it } from 'vitest'
import { KNOWN_SESSION_EVENT_TYPES, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type { SessionFormatArtifact } from '@deepseek-ai/dsh-session-format'
import { restoreReleasedV4Artifact } from '@deepseek-ai/dsh-session-format-v3-to-v4'

const artifact: SessionFormatArtifact = {
  header: { version: SESSION_FORMAT_VERSION, id: 'learning-reader', createdAt: 0, isSeeded: false, delegationDepth: 0 },
  inheritedEventCount: 0,
  events: [
    { type: 'turn/start', seq: 0, time: 0, data: { turn: 1 } },
    { type: 'user/message', seq: 1, time: 0, surfaceOp: 'append', data: { id: 'source-learning', role: 'user',
      source: { kind: 'atlas-memory-learning', batchId: 'learning-batch' }, content: [{ type: 'text', text: 'Frozen source task' }] } },
    { type: 'atlas-decision/requested', seq: 2, time: 0, data: { id: 'decision', purpose: 'knowledge', policyVersion: 'review-v1',
      connection: { endpoint: 'https://api.typesafe.ai/v1/systemone', model: 'jev-1.14.0', revision: 1 }, state: 'Synthetic evidence',
      questions: { support: { instructions: 'Supported?', criteria: { yes: 'Supported', abstain: 'Unknown' } } } } },
    { type: 'atlas-decision/settled', seq: 3, time: 0, data: { id: 'decision', outcome: { ok: false, code: 'cancelled', httpStatus: null } } },
    { type: 'atlas-approval/configured', seq: 4, time: 0, data: { selection: { mode: 'shadow', tools: ['write'], scope: 'workspace' },
      revision: 1, policyVersion: 'confined-native-fs-v1' } },
    { type: 'atlas-approval/observed', seq: 5, time: 0, data: { tool: 'write', callId: 'write-call', outcome: 'shadow',
      reason: 'uncertain', decisionId: 'decision', revision: 1, policyVersion: 'confined-native-fs-v1' } },
    { type: 'user/message', seq: 6, time: 0, surfaceOp: 'append', data: { id: 'source-method', role: 'user',
      source: { kind: 'atlas-memory-task', task: 'validate', memoryId: 'method' }, content: [{ type: 'text', text: 'Independent task' }] } },
    { type: 'turn/end', seq: 7, time: 0, data: { turn: 1, reason: { kind: 'completed' } } },
  ],
}

it('retains decision facts and internal learning sources with the current catalog', () => {
  const bytes = JSON.stringify(artifact)
  expect(restoreReleasedV4Artifact(artifact, KNOWN_SESSION_EVENT_TYPES)).toEqual(artifact)
  expect(JSON.stringify(artifact)).toBe(bytes)
})
it.each(['atlas-decision/requested', 'atlas-decision/settled', 'atlas-approval/configured', 'atlas-approval/observed'])(
  'refuses required %s facts when the reader does not recognize the discriminator', (type) => {
    const older = new Set([...KNOWN_SESSION_EVENT_TYPES].filter(value => value !== type))
    const bytes = JSON.stringify(artifact)
    expect(() => restoreReleasedV4Artifact(artifact, older)).toThrow(`unknown event type "${type}"`)
    expect(JSON.stringify(artifact)).toBe(bytes)
  })
