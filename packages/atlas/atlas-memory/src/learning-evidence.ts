/** 自动提炼从准确引文识别有明确依据的做法及一次性安排。 @module */
import type { MemoryFrozenBatch, MemoryProposalDraft } from './governance-types.ts'

const oneOff = [
  /仅限本次|仅此一次|只(?:改|办|做|适用)?这一次|只(?:在)?本(?:周|月|次)(?:有效|适用)/u,
  /\bone[- ](?:off|time) (?:change|exception|arrangement|reschedule)\b/iu,
  /\b(?:this (?:week|month|time|run|release) only|only (?:for )?this (?:week|month|run|release))\b/iu,
]
const continuation = [
  /^(?:只(?:改|办|做|适用)?这一次|仅此一次|仅限本次)(?=$|[。；！？.!?;]|[，,]\s*(?:之后|以后|下(?:次|回|轮|周|月|一轮))[^。！？]{0,14}(?:照旧|照常|恢复))/u,
  /^(?:this is|it is) (?:a )?one[- ](?:off|time) (?:change|exception|arrangement|reschedule)(?=$|[,.!?;])/iu,
]
const situation = /每次|每当|每逢|(?:需要|准备|办理|遇到)[^。！？]{1,42}时|\b(?:before|whenever|when|each time|every time)\s+\S/iu
const order = /(?:^|[\s，、,；;：:])先[^。！？]{2,200}?(?:再|然后|随后)|\bfirst\s+[^.!?]{2,200}?\bthen\s+/iu
const verification = /(?:确认|核对|验证|检查|验明)[^。！？]{3,150}|\b(?:confirm|verify|check|make sure|ensure)\s+[^.!?]{3,150}/iu
const ownerPreference = [
  /(?:我(?:今后|以后|一直)(?:希望|偏好|想要)|我(?:希望|偏好)(?:今后|以后|每次))/u,
  /\bI (?:always (?:want|prefer)|(?:want|prefer) [^.!?]{1,120} (?:going forward|every time))\b/iu,
]
const stableMarker = /固定|常规|长期|每(?:周|月|季|年)|\b(?:regular|standing|permanent|standard)\b/iu
const establishedValue = /是|为|设在|位于|定在|由[^。；]{1,36}(?:负责|保管|管理)|\b(?:is|are|remains?|stays?|go(?:es)? (?:into|to))\b/iu
const unmadeDecision = /(?:尚未确定|还没(?:有)?定|仍未确定|尚待确认|尚未作出决定|\b(?:not (?:yet )?(?:decided|determined)|still undecided))[。！？.!?]?$/iu
const unresolved = [
  /未确定|没有定|尚未|待确认|不知道|可能|暂定|建议|拟定|计划|希望|偏好|[?？]/u,
  /\b(?:maybe|might|could|pending|uncertain|undecided|proposed|not (?:yet )?(?:decided|set|fixed))\b/iu,
]

/** 将明确的次数限定和带核查的可重复操作与其他内容分开。
 * @param quote 已核对的原句。
 * @param source 该引文所在原文，用于核对紧接引文的独立补充句。
 * @returns 有明确限定或操作证据时的判定。
 */
export function learningEvidence(quote: string, source: string = quote): 'one-off' | 'procedure' | undefined {
  const position = source.indexOf(quote)
  const following = position < 0 ? '' : source.slice(position + quote.length).replace(/^[\s。！？；.!?;]+/u, '')
  if (oneOff.some(pattern => pattern.test(quote)) || continuation.some(pattern => pattern.test(following))) return 'one-off'
  const trigger = situation.exec(quote)
  const steps = order.exec(quote)
  if (trigger !== null && steps !== null && trigger.index < steps.index &&
    verification.test(quote.slice(steps.index + steps[0].length))) return 'procedure'
  return undefined
}

/** 从明确原文中识别可提交的人审候选类型。
 * @param quote 已通过屏蔽的一段原文。
 * @param ownerStatement 原文来自获准的本人会话。
 * @returns 内容足够明确时的类型。
 */
export function explicitLearningKind(quote: string, ownerStatement: boolean): 'method' | 'profile' | 'fact' | undefined {
  const kind = learningEvidence(quote)
  if (kind === 'one-off') return undefined
  if (kind === 'procedure') return 'method'
  if (ownerStatement && ownerPreference.some(pattern => pattern.test(quote))) return 'profile'
  if (!unresolved.some(pattern => pattern.test(quote)) && stableMarker.test(quote) && establishedValue.test(quote)) return 'fact'
  return undefined
}

/** 将单条完整操作原文保存为待审核做法。引用有次数限制时跳过整个候选。
 * @param draft 已按批次核对原文的模型提案。
 * @param sources 该批获准的权威原文。
 * @returns 可提交的提案，或跳过的一次性及相互冲突的候选。
 */
export function qualifyLearningProposal(draft: MemoryProposalDraft, sources: MemoryFrozenBatch['sources']): MemoryProposalDraft | undefined {
  const evidence = draft.citations.map((citation) => {
    const source = sources.find(source => source.ref.id === citation.sourceId)
    return { ...citation, source, kind: learningEvidence(citation.quote, source?.text) }
  })
  if (evidence.some(citation => citation.kind === 'one-off')) return undefined
  const procedure = evidence.find(citation => citation.kind === 'procedure')
  const [only] = evidence
  if (draft.kind === 'fact' && draft.change === 'create' && draft.claim === undefined && draft.effectiveDate === undefined &&
    evidence.length === 1 && only !== undefined && unmadeDecision.test(only.quote)) return undefined
  if (draft.kind === 'fact' && draft.change === 'create' && draft.claim === undefined && draft.effectiveDate === undefined &&
    procedure === undefined && evidence.length === 1 && only?.source?.ref.kind === 'conversation' &&
    ownerPreference.some(pattern => pattern.test(only.quote))) {
    const { factType: _factType, ...event } = draft
    return { ...event, kind: 'profile', text: only.quote }
  }
  if (draft.kind !== 'fact' || procedure === undefined) return draft
  if (draft.change !== 'create' || draft.claim !== undefined || draft.effectiveDate !== undefined) return undefined
  const { factType: _factType, ...candidate } = draft
  return { ...candidate, kind: 'method', text: procedure.quote }
}
