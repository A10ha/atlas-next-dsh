/** 准入事实必须绑定持久请求的版本、问题和阈值。 */
import { expect, it } from 'vitest'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import { decisionId, type DecisionAudit } from '@deepseek-ai/dsh-atlas-decision/types'
import { admissionFromAudit } from '../src/admission.ts'
import { KNOWLEDGE_POLICY_VERSION, KNOWLEDGE_QUESTIONS } from '../src/questions.ts'

function audit(): DecisionAudit {
  const choices: Record<string, string> = { value: 'durable', support: 'supported', relation: 'new', scope: 'same', impact: 'ordinary' }
  return { sessionId: SessionId('audit-session'), requestSeq: SessionSeq(1), settledSeq: SessionSeq(2), request: {
    id: decisionId('audit-decision'), purpose: 'knowledge', policyVersion: KNOWLEDGE_POLICY_VERSION,
    connection: { endpoint: 'https://api.typesafe.ai/v1/systemone', model: 'jev-1.14.0', revision: 3 },
    state: JSON.stringify({ proposalId: 'proposal', policyRevision: 2, exclusionRevision: 1, minimumProbability: 0.98 }),
    questions: KNOWLEDGE_QUESTIONS,
  }, result: { ok: true, model: 'jev-1.14.0', usage: { inputTokens: 20, outputTokens: 10 },
    answers: Object.fromEntries(Object.entries(KNOWLEDGE_QUESTIONS).map(([key, question]) => {
      const choice = choices[key] ?? 'abstain'
      return [key, { type: 'choice' as const, choice, confidence: 1,
        probabilities: Object.fromEntries(Object.keys(question.criteria).map(label => [label, label === choice ? 1 : 0])) }]
    })) } }
}

it('rebuilds finite knowledge facts from the exact audited questions and connection', () => {
  const result = admissionFromAudit(audit(), 0.98, 3)
  expect(result).toMatchObject({ proposalId: 'proposal', policyRevision: 2, minimumProbability: 0.98,
    value: { choice: 'durable', probability: 1 }, impact: { choice: 'ordinary', probability: 1 } })
})

it('keeps uncalibrated, changed-connection and changed-question results out of automatic admission', () => {
  expect(admissionFromAudit(audit(), undefined, 3)).toBeNull()
  expect(admissionFromAudit(audit(), 0.99, 3)).toBeNull()
  expect(admissionFromAudit(audit(), 0.98, 4)).toBeNull()
  const changed = audit()
  changed.request.questions = { ...KNOWLEDGE_QUESTIONS, impact: { ...KNOWLEDGE_QUESTIONS.impact, instructions: 'Different question.' } }
  expect(admissionFromAudit(changed, 0.98, 3)).toBeNull()
})
