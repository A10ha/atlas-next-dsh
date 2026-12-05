/** 记忆检索、覆盖状态与内部向量缓存的纯类型。 @module */
import type { AtlasEntityId, AtlasMemoryId, MemoryEntry } from './types.ts'

/** 调用方已验证主体与范围，检索仍会核对当前记录版本。 */
export interface MemoryRetrievalRequest {
  query: string
  purpose: 'recall' | 'learning' | 'management'
  eligible: readonly MemoryEntry[]
  /** 显式历史事实读取用指定时刻，并仅通过本地索引查询。 */
  asOf?: number | undefined
  /** 提供时返回有界诊断；省略时不收集候选特征，也不改变排序。 */
  diagnosticLimit?: number
}

/** 同一次证据筛选的实际特征，不包含正文或查询词。 */
export interface MemoryEvidenceDecision {
  id: AtlasMemoryId
  lexicalCoverage: number
  semanticScore: number | null
  semanticBackground: number
  semanticBest: number
  accepted: boolean
  reason: 'supported' | 'missing-document' | 'object-mismatch' | 'insufficient-evidence' | 'identity-support'
}

/** 只有显式诊断请求才返回；条目数与总数分开，不能把截断当作零候选。 */
export interface MemoryRetrievalDiagnostics {
  limits: MemoryRetrievalLimits
  unknownIdentifier: boolean
  semanticDomainChanged: boolean
  total: number
  omitted: number
  rows: { id: AtlasMemoryId
    version: string
    score: number
    channels: MemoryRetrievalCandidate['channels']
    guidance: boolean
    reason: 'selected' | 'candidate-limit' | 'evidence' | 'no-candidate' | 'unknown-identifier'
    evidence: MemoryEvidenceDecision | null }[]
}

/** 不含正文的候选；关联路径只表示查找途径。 */
export interface MemoryRetrievalCandidate {
  id: AtlasMemoryId
  version: string
  score: number
  channels: ('exact' | 'lexical' | 'semantic' | 'entity')[]
  path?: { entityId: AtlasEntityId; seedId: AtlasMemoryId } | undefined
}

/** 参与本次检索的条目覆盖量，零命中与未覆盖分开表示。 */
export interface MemoryRetrievalCoverage {
  eligible: number
  lexical: number
  semantic: number
  semanticTotal: number
  state: 'complete' | 'partial' | 'lexical-only'
}

/** 当前库修订上的有界候选。 */
export interface MemoryRetrievalResult {
  revision: number
  candidates: MemoryRetrievalCandidate[]
  coverage: MemoryRetrievalCoverage
  /** 请求未启用诊断时省略；不进入模型上下文。 */
  diagnostics?: MemoryRetrievalDiagnostics
}

/** 本地索引就绪不表示全部记录已经向量化。 */
export interface MemoryRetrievalStatus {
  state: 'ready' | 'degraded' | 'closed'
  revision: number
  indexedEntries: number
  cachedVectors: number
  error: 'index-unavailable' | null
}

/** 单次返回、关联扩展及倒数排名融合的部署参数。 */
export interface MemoryRetrievalLimits {
  candidateLimit: number
  expansionLimit: number
  rrfK: number
  minLexicalCoverage: number
  minSemanticSimilarity: number
  minSemanticSeparation: number
  semanticScoreWindow: number
}

/** 向量运行器对本次允许集合的覆盖情况。 */
export interface MemorySemanticCoverage {
  covered: number
  total: number
  state: 'complete' | 'partial' | 'disabled' | 'failed'
}

/** 相似度阈值后的标识与阈值前实际向量覆盖量。 */
export interface MemorySemanticResult extends MemorySemanticCoverage {
  hits: { id: AtlasMemoryId; score: number }[]
}

/** 持久向量以模型表示键、记录版本及实际维度区分。 */
export interface MemoryCachedVector {
  dimensions: number
  vector: number[]
}

/** 由派生索引拥有的缓存；未提供时向量运行器仅使用实例内存。 */
export interface MemoryVectorCache {
  read(key: string, id: AtlasMemoryId, version: string): MemoryCachedVector | undefined
  /** 同一身份仅元数据版本变化时复用已核对的实际表示。
   * @param key 非秘密模型表示键。
   * @param id 当前记录身份。
   * @param representation 范围及实际编码文本指纹。
   * @returns 匹配向量，未命中时为空。
   */
  readRepresentation?(key: string, id: AtlasMemoryId, representation: string): MemoryCachedVector | undefined
  write(key: string, id: AtlasMemoryId, version: string, vector: readonly number[], representation?: string): void
  prune(current: (id: AtlasMemoryId, version: string, representation?: string) => boolean): void
  /** 仅读取指定模型的向量标识以核对范围覆盖。 @param key 模型表示键。 @returns 按记录身份索引的版本、表示及维度。 */
  inventory?(key: string): ReadonlyMap<string, { version: string; representation: string | null; dimensions: number }>
  count(key?: string): number
  clear(): void
}
