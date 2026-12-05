/** 候选发现与正文支持分开处理，身份关联本身不证明问题属性。 @module */
import { memoryInformationTerms } from './relevance.ts'
import type { AtlasMemoryId } from './types.ts'
import type { MemoryEvidenceDecision, MemoryRetrievalCandidate, MemoryRetrievalLimits, MemorySemanticResult } from './retrieval-types.ts'

/** 本次获准正文的词项与明确对象限制，不包含金标或模型答案。 */
export interface MemoryEvidenceInput {
  query: string
  candidates: readonly MemoryRetrievalCandidate[]
  documents: ReadonlyMap<AtlasMemoryId, ReadonlySet<string>>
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

/** 选择有内容依据的动态候选；有明确路径的身份记录仅随获准末端保留。
 * @param input 当前获准正文、候选路径、真实语义分数与部署阈值。
 * @returns 保留原排名的证据引用；不添加记录或解释正文。
 */
export function selectMemoryEvidence(input: MemoryEvidenceInput): MemoryRetrievalCandidate[] {
  const facet = memoryEvidenceFacet(input.query, input.identityNames)
  const terms = memoryInformationTerms(facet)
  const weights = new Map(terms.map((term) => {
    let frequency = 0
    for (const document of input.documents.values()) if (document.has(term)) frequency++
    return [term, Math.sqrt(1 + Math.log((input.documents.size + 1) / (frequency + 1)))]
  }))
  const totalWeight = [...weights.values()].reduce((sum, weight) => sum + weight, 0)
  const semantic = new Map(input.semantic.map(hit => [hit.id, hit.score]))
  const distribution = input.semantic.map(hit => hit.score).toSorted((a, b) => b - a)
  const background = distribution[Math.max(1, Math.floor(distribution.length / 2))] ?? 0
  const best = distribution[0] ?? 0
  const accepted = new Set<AtlasMemoryId>()
  for (const candidate of input.candidates) {
    const document = input.documents.get(candidate.id)
    const mismatch = input.objects !== undefined && !input.objects.has(candidate.id) &&
      (candidate.path === undefined || !input.objects.has(candidate.path.seedId))
    if ((document === undefined || mismatch) && input.diagnose === undefined) continue
    let matchedWeight = 0
    for (const [term, weight] of weights) if (document?.has(term)) matchedWeight += weight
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
