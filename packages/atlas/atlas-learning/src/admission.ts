/** 自动准入只从已落盘、问题与版本完全匹配的判断重建。 @module */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AtlasMemoryDecisionId, AtlasMemoryProposalId, MemoryAdmissionDecision } from '@deepseek-ai/dsh-atlas-memory/types'
import type { DecisionAudit } from '@deepseek-ai/dsh-atlas-decision/types'
import { KNOWLEDGE_POLICY_VERSION, KNOWLEDGE_QUESTIONS } from './questions.ts'

const binding = z.looseObject({ proposalId: z.string().min(1), policyRevision: z.number().int().nonnegative(),
  exclusionRevision: z.number().int().nonnegative(), minimumProbability: z.number().positive().max(1) })

function chosen<T extends string>(value: string, allowed: readonly T[]): T | 'uncertain' {
  return allowed.find(option => option === value) ?? 'uncertain'
}

/**
 * 将正式审计转换为知识服务的有限准入事实，不消费调用方自报的概率。
 * @param audit 由决策服务从持久 Session 读回的成功配对。
 * @param minimumProbability 当前已明确配置的业务阈值；缺省表示尚未校准。
 * @param connectionRevision 当前决策连接版本，变更使旧结果失效。
 * @returns 可复核的判断事实或不可用于准入的空值。
 */
export function admissionFromAudit(audit: DecisionAudit, minimumProbability: number | undefined,
  connectionRevision: number): MemoryAdmissionDecision | null {
  if (minimumProbability === undefined || audit.request.purpose !== 'knowledge' ||
    audit.request.policyVersion !== KNOWLEDGE_POLICY_VERSION || audit.request.connection.revision !== connectionRevision ||
    JSON.stringify(audit.request.questions) !== JSON.stringify(KNOWLEDGE_QUESTIONS)) return null
  let state: z.infer<typeof binding>
  try { state = binding.parse(JSON.parse(audit.request.state)) }
  catch (_error) { return null }
  if (state.minimumProbability !== minimumProbability) return null
  const answers = audit.result.answers
  const value = answers['value']; const support = answers['support']; const relation = answers['relation']
  const scope = answers['scope']; const impact = answers['impact']
  if (value === undefined || support === undefined || relation === undefined || scope === undefined || impact === undefined) return null
  return { id: brandString<AtlasMemoryDecisionId>(audit.request.id), sessionId: audit.sessionId,
    policyRevision: state.policyRevision, proposalId: brandString<AtlasMemoryProposalId>(state.proposalId),
    model: audit.result.model, questionVersion: KNOWLEDGE_POLICY_VERSION, minimumProbability,
    value: { choice: chosen(value.choice, ['durable', 'temporary', 'none']), probability: value.probabilities[value.choice] ?? 0 },
    support: { choice: chosen(support.choice, ['supported', 'partial', 'unsupported']), probability: support.probabilities[support.choice] ?? 0 },
    relation: { choice: chosen(relation.choice, ['new', 'duplicate', 'support', 'conflict']), probability: relation.probabilities[relation.choice] ?? 0 },
    scope: { choice: chosen(scope.choice, ['same', 'promotion']), probability: scope.probabilities[scope.choice] ?? 0 },
    impact: { choice: chosen(impact.choice, ['ordinary', 'sensitive', 'identity', 'broad']), probability: impact.probabilities[impact.choice] ?? 0 } }
}
