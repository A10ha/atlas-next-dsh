/** 候选发现与正文支持分开处理，身份关联本身不证明问题属性。 @module */
import { memoryInformationTerms } from './relevance.ts'
import type { AtlasMemoryId } from './types.ts'
import type { MemoryEvidenceDecision, MemoryRetrievalCandidate, MemoryRetrievalLimits, MemorySemanticResult } from './retrieval-types.ts'

const questionGrammar = new Set(['which', 'where', 'when', 'who', 'should', 'would', 'could', 'i', 'in', 'on', 'at', 'be',
  'this', 'that', 'does', 'do', 'my', 'me', '写成', '谁是', '间', '固定', '常规', '例行'])
const futureHorizon = new RegExp([
  /下(?:个)?(?:月|季度|星期)|下周|日后|以后|之后|长期/u.source,
  /\b(?:once this (?:week|month|quarter|year) is over|next (?:week|month|quarter|year)|long[- ]term|going forward)\b/u.source,
].join('|'), 'giu')
const namedSubject = /(?:^|[，,。；;]\s*)([\p{Script=Han}]{2,22}(?:项目|工坊|画廊|展厅|站|场馆|礼堂|团队|小组|组|剧社|合唱团|室|实验室))的/gu

/** 本次获准正文的词项与明确对象限制，不包含金标或模型答案。 */
export interface MemoryEvidenceInput {
  query: string
  candidates: readonly MemoryRetrievalCandidate[]
  documents: ReadonlyMap<AtlasMemoryId, ReadonlySet<string>>
  subjects?: ReadonlyMap<AtlasMemoryId, string>
  identityNames: readonly string[]
  objects: ReadonlySet<AtlasMemoryId> | undefined
  semantic: MemorySemanticResult['hits']
  limits: MemoryRetrievalLimits
  /** 提供时观察实际筛选特征；省略时只执行筛选。 */
  diagnose?(decision: MemoryEvidenceDecision): void
}

/** 从问题移除已明确匹配的身份，供一次受限语义查询和正文覆盖共用。
 * @param query 本次原始检索文本。
 * @param identityNames 当前获准范围内明确匹配的名称或标识。
 * @returns 规范化后的问题内容，不补充属性或答案。
 */
export function memoryEvidenceFacet(query: string, identityNames: readonly string[]): string {
  let facet = query.normalize('NFKC').toLocaleLowerCase()
  for (const name of identityNames.toSorted((a, b) => b.length - a.length)) {
    facet = facet.split(name.normalize('NFKC').toLocaleLowerCase()).join(' ')
  }
  return facet.replace(/\s+/gu, ' ').trim()
}

/** 用同一组归一规则比较问题和正文中的周期与责任词。
 * @param text 问题或候选正文。
 * @returns 供正文覆盖计算的词项。
 */
export function memoryEvidenceTerms(text: string): string[] {
  return memoryInformationTerms(text.replace(/([周月季年])度/gu, '每$1').replace(/负责人/gu, '负责'))
}

/** 识别原文明确写出的所属对象，用于分开核对对象和属性。
 * @param text 事实或问题原文。
 * @returns 采用「名称的属性」表达时的名称。
 */
export function memoryFactualSubject(text: string): string | undefined {
  const names = new Set([...text.trim().matchAll(namedSubject)].flatMap(([, name]) =>
    name !== undefined && !/^(?:当前|这个|那个|整个|所有|每个|某个|另一个)/u.test(name) ? [name] : []))
  return names.size === 1 ? names.values().next().value : undefined
}

/** 选择有内容依据的动态候选；有明确路径的身份记录仅随获准末端保留。
 * @param input 当前获准正文、候选路径、真实语义分数与部署阈值。
 * @returns 保留原排名的证据引用；不添加记录或解释正文。
 */
export function selectMemoryEvidence(input: MemoryEvidenceInput): MemoryRetrievalCandidate[] {
  const facet = memoryEvidenceFacet(input.query, input.identityNames)
  const namesSubject = memoryFactualSubject(facet) !== undefined ||
    input.subjects !== undefined && [...input.subjects.values()].some(subject => facet.includes(subject))
  const wording = facet.replace(futureHorizon, ' ').replace(/^我(?:正|正在|在)(?:整理|更新|编写)\s*/u, '')
  const terms = memoryEvidenceTerms(wording).filter(term => !questionGrammar.has(term))
  const weights = new Map(terms.map((term) => {
    let frequency = 0
    for (const document of input.documents.values()) if (document.has(term)) frequency++
    const inverseFrequency = 1 + Math.log((input.documents.size + 1) / (frequency + 1))
    return [term, input.documents.size < 2 ? Math.sqrt(inverseFrequency) : inverseFrequency]
  }))
  const semantic = new Map(input.semantic.map(hit => [hit.id, hit.score]))
  const distribution = input.semantic.map(hit => hit.score).toSorted((a, b) => b - a)
  const background = distribution[Math.max(1, Math.floor(distribution.length / 2))] ?? 0
  const best = distribution[0] ?? 0
  const accepted = new Set<AtlasMemoryId>()
  for (const candidate of input.candidates) {
    const document = input.documents.get(candidate.id)
    const subject = input.subjects?.get(candidate.id)
    const subjectMatches = subject !== undefined && facet.includes(subject)
    const mismatch = (subject !== undefined && namesSubject && !subjectMatches) ||
      input.objects !== undefined && !input.objects.has(candidate.id) &&
      (candidate.path === undefined || !input.objects.has(candidate.path.seedId))
    if ((document === undefined || mismatch) && input.diagnose === undefined) continue
    const subjectTerms = subjectMatches ? new Set(memoryEvidenceTerms(subject)) : undefined
    let totalWeight = 0
    let matchedWeight = 0
    for (const [term, weight] of weights) {
      if (subjectTerms?.has(term)) continue
      totalWeight += weight
      if (document?.has(term)) matchedWeight += weight
    }
    const lexical = totalWeight > 0 && matchedWeight / totalWeight >= input.limits.minLexicalCoverage
    const score = semantic.get(candidate.id)
    const dense = score !== undefined && score >= input.limits.minSemanticSimilarity &&
      (input.objects !== undefined || score - background >= input.limits.minSemanticSeparation &&
        best - score <= input.limits.semanticScoreWindow)
    const supported = document !== undefined && !mismatch && (lexical || dense || facet === '' && input.objects !== undefined)
    if (supported) accepted.add(candidate.id)
    input.diagnose?.({ id: candidate.id, lexicalCoverage: totalWeight > 0 ? matchedWeight / totalWeight : 0,
      semanticScore: score ?? null, semanticBackground: background, semanticBest: best, accepted: supported,
      reason: document === undefined ? 'missing-document' : mismatch ? 'object-mismatch' : supported ? 'supported' : 'insufficient-evidence' })
  }
  for (const candidate of input.candidates) if (accepted.has(candidate.id) && candidate.path !== undefined &&
    input.objects?.has(candidate.path.seedId)) {
    accepted.add(candidate.path.seedId)
  }
  return input.candidates.filter(candidate => accepted.has(candidate.id))
}
