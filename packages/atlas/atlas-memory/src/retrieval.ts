/** 全文、语义与明确实体引用的有界融合；返回前重查权威版本。 @module */
import { isAbsolute } from 'node:path'
import { resolveMemoryEntityIds, projectMemoryEntities } from './entities.ts'
import { isActiveMemory, isDatedFact } from './entry-state.ts'
import { sameMemoryScope } from './governance.ts'
import { memoryInformationTerms, memoryRelevance, memoryTerms } from './relevance.ts'
import { memoryEvidenceFacet, memoryEvidenceTerms, memoryFactualSubject, selectMemoryEvidence } from './evidence-selection.ts'
import { ForeignMemoryIndexError, MemorySearchIndex } from './search-index.ts'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntry, MemoryEntity, MemorySnapshot } from './types.ts'
import type { MemoryEvidenceDecision, MemoryRetrievalCandidate, MemoryRetrievalLimits, MemoryRetrievalRequest, MemoryRetrievalResult,
  MemoryRetrievalStatus, MemorySemanticResult, MemoryVectorCache } from './retrieval-types.ts'

/** 语义适配只读取本次获准记录，未配置时保持本地检索。 */
export interface MemoryRetrievalOptions {
  path: string
  limits: MemoryRetrievalLimits
  current(): MemorySnapshot
  semantic?(entries: readonly MemoryEntry[], query: string, signal: AbortSignal): Promise<MemorySemanticResult>
}

interface EvidenceEntry {
  entry: MemoryEntry
  entities: Set<MemoryEntity>
  terms: ReadonlySet<string>
}

interface EvidenceReferences {
  entities: Map<AtlasEntityId, MemoryEntity>
  entries: EvidenceEntry[]
}

function references(snapshot: MemorySnapshot): EvidenceReferences {
  const entities = new Map<AtlasEntityId, MemoryEntity>()
  const canonical = resolveMemoryEntityIds(snapshot)
  const scopes = new Map(snapshot.entities.map(entity => [JSON.stringify(entity.scope), entity.scope]))
  for (const scope of scopes.values()) for (const entity of projectMemoryEntities(snapshot, scope)) entities.set(entity.id, entity)
  const records = new Map<AtlasMemoryId, EvidenceEntry>()
  for (const entry of snapshot.entries) {
    const ids = new Set<MemoryEntity>()
    for (const id of entry.entities) {
      const resolved = canonical.get(id)
      const entity = resolved === undefined ? undefined : entities.get(resolved)
      if (entity !== undefined && sameMemoryScope(entity.scope, entry.scope)) ids.add(entity)
    }
    records.set(entry.id, { entry, entities: ids, terms: new Set(memoryEvidenceTerms(`${entry.title}\n${entry.text}`)) })
  }
  for (const relation of snapshot.relations) {
    const record = records.get(relation.memoryId)
    if (record === undefined || record.entry.status === 'forgotten' || (relation.revision ?? 1) !== record.entry.revision) continue
    const { entry } = record
    for (const id of [relation.from, relation.to]) {
      const resolved = canonical.get(id)
      const entity = resolved === undefined ? undefined : entities.get(resolved)
      if (entity !== undefined && sameMemoryScope(entity.scope, entry.scope)) record.entities.add(entity)
    }
  }
  return { entities, entries: [...records.values()] }
}

function normalizeName(value: string): string {
  const normalized = value.normalize('NFKC').trim()
  return /[\\/]/u.test(normalized) ? normalized : normalized.toLocaleLowerCase()
}

function mentions(query: string, name: string): boolean {
  const target = normalizeName(name)
  const text = /[\\/]/u.test(target) ? query.normalize('NFKC') : query.normalize('NFKC').toLocaleLowerCase()
  if (target.length === 1) return memoryTerms(text).includes(target)
  const literal = target.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/\s+/gu, '\\s+')
  const han = /\p{Script=Han}/u.test(target)
  const before = han && !/^[a-z0-9_]/iu.test(target) ? '' : String.raw`(?:^|[^-A-Za-z0-9_.:/\\+])`
  const after = han && !/[a-z0-9_]$/iu.test(target) ? '' : String.raw`(?=$|[^-A-Za-z0-9_.:/\\+])`
  return new RegExp(before + literal + after, 'u').test(text)
}

function identifiers(text: string): string[] {
  const normalized = text.normalize('NFKC').toLocaleLowerCase().replace(/(?:https?:\/\/|www\.)\S+/gu, '')
  return [...normalized.matchAll(/\b[a-z]{1,12}[-_]?\d{1,12}\b/gu)].map(match => match[0])
    .filter(value => !/^(?:v|http|https)\d/u.test(value))
}

/** 持久派生索引与每次请求生命周期由此实例拥有。 */
export class MemoryRetrieval {
  private index: MemorySearchIndex | undefined
  private revision = 0
  private degraded = false
  private closed = false
  private reference: { snapshot: MemorySnapshot; value: EvidenceReferences } | undefined
  private indexedSnapshot: MemorySnapshot | undefined
  private readonly running = new Map<AbortController, Promise<MemoryRetrievalResult>>()
  /** 缓存故障只使索引降级；向量运行器仍可保留本次已验证的内存向量。 */
  readonly cache: MemoryVectorCache = {
    read: (key, id, version) => this.indexOperation(index => index.read(key, id, version), undefined),
    readRepresentation: (key, id, representation) => this.indexOperation(index =>
      index.readRepresentation(key, id, representation), undefined),
    write: (key, id, version, vector, representation) => {
      this.indexOperation((index) => { index.write(key, id, version, vector, representation) }, undefined)
    },
    prune: (current) => { this.indexOperation((index) => { index.prune(current) }, undefined) },
    inventory: key => this.indexOperation(index => index.inventory(key), new Map()),
    count: key => this.indexOperation(index => index.count(key), 0),
    clear: () => { this.indexOperation((index) => { index.clear() }, undefined) },
  }

  /** 打开独立派生库；外来数据库拒绝，其他索引故障保留可见降级。
   * @param options 路径、部署上限和权威读取能力。
   */
  constructor(private readonly options: MemoryRetrievalOptions) {
    if (options.path !== ':memory:' && !isAbsolute(options.path)) throw new Error('Atlas memory index path must be absolute')
    this.open(true)
    this.reconcile(options.current())
  }
  private open(initial: boolean): void {
    try { this.index = new MemorySearchIndex(this.options.path); this.degraded = false }
    catch (error) {
      if (initial && error instanceof ForeignMemoryIndexError) throw error
      this.degraded = true
    }
  }
  private references(snapshot: MemorySnapshot): EvidenceReferences {
    const cached = this.reference
    if (cached?.snapshot === snapshot) return cached.value
    const value = references(snapshot)
    this.reference = { snapshot, value }
    return value
  }
  private indexOperation<T>(operation: (index: MemorySearchIndex) => T, fallback: T): T {
    if (this.index === undefined || this.closed) return fallback
    try { return operation(this.index) }
    catch (_error) {
      this.degraded = true
      this.index.close(); this.index = undefined
      return fallback
    }
  }
  /** 返回本地状态，不发远端请求。
   * @returns 索引修订、覆盖量和故障类别；不包含文件路径。
   */
  get status(): MemoryRetrievalStatus {
    const indexedEntries = this.indexOperation(index => index.size, 0)
    const cachedVectors = this.cache.count()
    return { state: this.closed ? 'closed' : this.degraded ? 'degraded' : 'ready', revision: this.revision,
      indexedEntries, cachedVectors, error: this.degraded ? 'index-unavailable' : null }
  }
  /** 知识提交后同步本地派生数据，故障不撤销已成功的权威写入。
   * @param snapshot 已提交的权威快照。
   * @param rebuild 为 true 时尝试重新打开并重建全文；省略时增量同步，向量有效版本保留。
   */
  reconcile(snapshot: MemorySnapshot, rebuild = false): void {
    if (this.closed) return
    this.revision = snapshot.revision
    if (rebuild && this.index === undefined) this.open(false)
    if (this.indexedSnapshot !== snapshot || rebuild) {
      const refs = this.references(snapshot)
      const names = new Map<AtlasMemoryId, string>()
      for (const record of refs.entries) names.set(record.entry.id,
        [...record.entities].flatMap(entity => [entity.name, ...entity.aliases]).join('\n'))
      this.indexOperation((index) => { index.reconcile(snapshot, names, rebuild) }, undefined)
      this.indexedSnapshot = snapshot
    }
    const active = new Map(snapshot.entries.filter(entry => isActiveMemory(entry)).map(entry => [entry.id, entry.version]))
    this.cache.prune((id, version, representation) => representation === undefined ? active.get(id) === version : active.has(id))
  }
  /** 在 Host 已获准集合中检索，异步完成后重新核对当前版本。
   * @param request 文本、用途与已获准记录；管理读取不向量化候选或停用内容。
   * @param signal 本次工作取消信号。
   * @returns 有界引用与实际覆盖量；取消和关闭拒绝，不伪装零命中。
   */
  query(request: MemoryRetrievalRequest, signal: AbortSignal): Promise<MemoryRetrievalResult> {
    if (this.closed) return Promise.reject(new Error('Atlas memory retrieval is closed'))
    const controller = new AbortController()
    const abort = (): void => { controller.abort(signal.reason) }
    if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true })
    const task = this.execute(request, controller.signal).finally(() => {
      signal.removeEventListener('abort', abort); this.running.delete(controller)
    })
    this.running.set(controller, task)
    return task
  }
  private eligible(snapshot: MemorySnapshot, request: MemoryRetrievalRequest): MemoryEntry[] {
    const allowed = new Map(request.eligible.map(entry => [entry.id, entry.version]))
    return snapshot.entries.filter(entry => allowed.get(entry.id) === entry.version &&
      (request.purpose === 'management' ? entry.status !== 'forgotten' : isActiveMemory(entry, request.asOf) ||
        request.purpose === 'learning' && isDatedFact(entry)))
  }
  private lexical(entries: readonly MemoryEntry[], query: string): AtlasMemoryId[] {
    const limit = this.options.limits.candidateLimit
    const indexed = this.indexOperation(index => index.lexical(entries, query, limit), undefined)
    if (indexed !== undefined) return indexed.map(row => row.id)
    return entries.map(entry => ({ id: entry.id, score: memoryRelevance(entry, query) })).filter(row => row.score > 0)
      .toSorted((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit).map(row => row.id)
  }
  private plan(snapshot: MemorySnapshot, request: MemoryRetrievalRequest) {
    const entries = this.eligible(snapshot, request)
    const byId = new Map(entries.map(entry => [entry.id, entry]))
    const refs = this.references(snapshot)
    const rows = refs.entries.filter(record => byId.has(record.entry.id))
    const eligibleEntityIds = new Set(rows.flatMap(record => [...record.entities].map(entity => entity.id)))
    const eligibleEntities = [...refs.entities.values()].filter(entity => eligibleEntityIds.has(entity.id))
    const exactEntities = new Set(eligibleEntities.filter(entity => [entity.id, entity.name, ...entity.aliases]
      .some(name => mentions(request.query, name))).map(entity => entity.id))
    const namedGroups = new Map<string, Set<AtlasEntityId>>()
    for (const entity of eligibleEntities) for (const name of [entity.id, entity.name, ...entity.aliases]) {
      if (!mentions(request.query, name)) continue
      const normalized = normalizeName(name)
      const group = namedGroups.get(normalized) ?? new Set<AtlasEntityId>()
      group.add(entity.id); namedGroups.set(normalized, group)
    }
    // 未知明确代号不能被其他对象的语义近邻代替；自然语言和学习比较保持语义通道。
    const requestedIdentifiers = identifiers(request.query)
    const entryIdentifiers = entries.map(entry => ({ entry,
      codes: new Set(identifiers(`${entry.id}\n${entry.title}\n${entry.text}\n${entry.source.text}`)) }))
    const knownIdentifiers = new Set(entryIdentifiers.flatMap(record => [...record.codes]))
    for (const entity of eligibleEntities) for (const name of [entity.name, ...entity.aliases]) {
      for (const identifier of identifiers(name)) knownIdentifiers.add(identifier)
    }
    const unknownIdentifier = request.purpose !== 'learning' && exactEntities.size === 0 &&
      requestedIdentifiers.some(identifier => !knownIdentifiers.has(identifier))
    const matchedGroups = [...namedGroups].filter(([name]) =>
      ![...namedGroups.keys()].some(other => other !== name && other.includes(name)))
    const identityNames = matchedGroups.map(([name]) => name)
    const objectGroups = matchedGroups.map(([, ids]) => new Set(rows.filter(record =>
      [...record.entities].some(entity => ids.has(entity.id))).map(record => record.entry.id)))
    for (const identifier of requestedIdentifiers) if (knownIdentifiers.has(identifier)) {
      identityNames.push(identifier)
      objectGroups.push(new Set(entryIdentifiers.filter(record => record.codes.has(identifier)).map(record => record.entry.id)))
    }
    const explicitIds = entries.filter(entry => mentions(request.query, entry.id)).map(entry => entry.id)
    if (explicitIds.length > 0) { objectGroups.push(new Set(explicitIds)); identityNames.push(...explicitIds) }
    const objects = objectGroups.length === 0 ? undefined : new Set(entries
      .filter(entry => objectGroups.every(group => group.has(entry.id))).map(entry => entry.id))
    const facet = objects === undefined ? request.query : memoryEvidenceFacet(request.query, identityNames)
    const lexical = this.lexical(entries, request.query)
    const lexicalRanks = new Map(lexical.map((id, rank) => [id, rank]))
    const prioritized = entries.toSorted((a, b) =>
      (lexicalRanks.get(a.id) ?? entries.length) - (lexicalRanks.get(b.id) ?? entries.length))
    const linkedEntities = new Set(rows.filter(record => objects?.has(record.entry.id))
      .flatMap(record => [...record.entities].map(entity => entity.id)))
    const direct = entries.filter(entry => objects?.has(entry.id))
    const neighbors = rows.filter(record => !objects?.has(record.entry.id) &&
      [...record.entities].some(entity => linkedEntities.has(entity.id))).map(record => record.entry)
      .toSorted((a, b) => memoryRelevance(b, facet) - memoryRelevance(a, facet) || a.id.localeCompare(b.id))
      .slice(0, this.options.limits.expansionLimit)
    const focus = objects === undefined ? prioritized : [...direct, ...neighbors]
      .slice(0, this.options.limits.candidateLimit + this.options.limits.expansionLimit)
    return { entries, rows, exactEntities, identityNames, objects, unknownIdentifier, facet, focus, lexical }
  }
  private async execute(request: MemoryRetrievalRequest, signal: AbortSignal): Promise<MemoryRetrievalResult> {
    signal.throwIfAborted()
    if (request.purpose === 'recall') {
      // 紧接在问题后的连续选项只供作答。代号、实体和正文筛选都以问题为准。
      const optionList = /[?？][ \t]*\r?\n[ \t]*A[.)、][ \t]+[^\r\n]+\r?\n[ \t]*B[.)、][ \t]+[^\r\n]+/u.exec(request.query)
      if (optionList !== null && !/[?？]/u.test(request.query.slice(optionList.index + optionList[0].length))) {
        request = { ...request, query: request.query.slice(0, optionList.index + 1) }
      }
    }
    let snapshot = this.options.current()
    this.reconcile(snapshot)
    const first = this.plan(snapshot, request)
    const emptySemantic: MemorySemanticResult = { hits: [], covered: 0, total: first.focus.length, state: 'disabled' }
    const localOnly = request.purpose === 'management' || request.asOf !== undefined || first.facet.trim() === '' || first.unknownIdentifier
    let semantic = localOnly || this.options.semantic === undefined ? emptySemantic :
      await this.options.semantic(first.focus.filter(entry => isActiveMemory(entry)), first.facet, signal)
    signal.throwIfAborted()
    snapshot = this.options.current()
    this.reconcile(snapshot)
    const plan = this.plan(snapshot, request)
    const { entries, rows, exactEntities, identityNames, objects, unknownIdentifier, lexical } = plan
    const currentFocus = new Map(plan.focus.map(entry => [entry.id, entry.version]))
    const sameDomain = first.facet === plan.facet && first.focus.length === plan.focus.length &&
      first.focus.every(entry => currentFocus.get(entry.id) === entry.version)
    if (!sameDomain) semantic = { hits: [], covered: 0, total: plan.focus.length, state: 'partial' }
    else semantic = { ...semantic, hits: semantic.hits.filter(hit => currentFocus.has(hit.id)) }
    const exact = rows.filter(record => mentions(request.query, record.entry.id) ||
      normalizeName(request.query) === normalizeName(record.entry.title) && request.query.trim() !== '' ||
      [...record.entities].some(entity => exactEntities.has(entity.id))).map(record => record.entry.id)
      .slice(0, this.options.limits.candidateLimit)
    const dense = semantic.hits.slice(0, this.options.limits.candidateLimit).map(hit => hit.id)
    const candidates = new Map<AtlasMemoryId, { result: MemoryRetrievalCandidate; evidence: EvidenceEntry }>()
    const queryTerms = new Set(memoryInformationTerms(request.query))
    const guidance = request.purpose !== 'recall' ? [] : entries.filter((entry) => {
      if (entry.kind !== 'method') return false
      const purpose = entry.methodPlan?.purpose ?? entry.text.split(/[，,。.;；\n]/u)[0] ?? ''
      const terms = memoryInformationTerms(purpose)
      return terms.length > 0 && terms.filter(term => queryTerms.has(term)).length / terms.length >= this.options.limits.minLexicalCoverage
    }).map(entry => entry.id)
    const add = (ids: readonly AtlasMemoryId[], channel: MemoryRetrievalCandidate['channels'][number],
      paths?: ReadonlyMap<AtlasMemoryId, { entityId: AtlasEntityId; seedId: AtlasMemoryId }>): void => {
      const ranking = new Map([...new Set(ids)].map((id, rank) => [id, rank]))
      for (const evidence of rows) {
        const rank = ranking.get(evidence.entry.id)
        if (rank === undefined) continue
        const { entry } = evidence
        const candidate = candidates.get(entry.id)?.result ?? { id: entry.id, version: entry.version, score: 0, channels: [] }
        candidate.score += 1 / (this.options.limits.rrfK + rank + 1)
        candidate.channels.push(channel)
        candidate.path = paths?.get(entry.id)
        candidates.set(entry.id, { result: candidate, evidence })
      }
    }
    if (!unknownIdentifier) { add(exact, 'exact'); add(lexical, 'lexical'); add(dense, 'semantic') }
    // 做法适用任务不包含新输入的全部编号和数据；事实仍须通过原有证据筛选。
    add(guidance.filter(id => !candidates.get(id)?.result.channels.includes('lexical')), 'lexical')
    const seeds = [...candidates.values()].toSorted((a, b) => b.result.score - a.result.score || a.result.id.localeCompare(b.result.id))
      .slice(0, this.options.limits.candidateLimit)
    const links = new Map<AtlasEntityId, { entity: MemoryEntity; seedId: AtlasMemoryId }>()
    for (const seed of seeds) if (seed.result.channels.includes('exact') && (objects === undefined || objects.has(seed.result.id))) {
      for (const entity of seed.evidence.entities) if (!links.has(entity.id)) {
        links.set(entity.id, { entity, seedId: seed.result.id })
      }
    }
    const expansions: AtlasMemoryId[] = []
    const paths = new Map<AtlasMemoryId, { entityId: AtlasEntityId; seedId: AtlasMemoryId }>()
    const orderedEntries = this.options.limits.expansionLimit > 0 ?
      rows.toSorted((a, b) => (candidates.get(b.entry.id)?.result.score ?? 0) - (candidates.get(a.entry.id)?.result.score ?? 0)) : []
    for (const record of orderedEntries) {
      const { entry } = record
      if (exact.includes(entry.id)) continue
      const link = [...links.values()].find(value => record.entities.has(value.entity))
      if (link === undefined) continue
      expansions.push(entry.id); paths.set(entry.id, { entityId: link.entity.id, seedId: link.seedId })
      if (expansions.length >= this.options.limits.expansionLimit) break
    }
    if (this.options.limits.expansionLimit > 0) add(expansions, 'entity', paths)
    const ranked = [...candidates.values()].map(value => value.result).toSorted((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    const evidence = request.diagnosticLimit === undefined ? undefined : new Map<AtlasMemoryId, MemoryEvidenceDecision>()
    let selected = ranked
    if (request.purpose !== 'management' && request.purpose !== 'learning') {
      const supported = new Set(selectMemoryEvidence({
        query: request.query, candidates: ranked,
        documents: new Map(rows.map(record => [record.entry.id, record.terms])),
        subjects: new Map(rows.flatMap(({ entry, entities }) => {
          const name = entry.kind === 'fact' && entities.size === 0 ? memoryFactualSubject(entry.text) : undefined
          return name === undefined ? [] : [[entry.id, name] as const]
        })),
        identityNames, objects, semantic: semantic.hits, limits: this.options.limits,
        ...(evidence === undefined ? {} : { diagnose: (decision: MemoryEvidenceDecision) => { evidence.set(decision.id, decision) } }),
      }).map(candidate => candidate.id))
      if (evidence !== undefined) for (const id of supported) {
        const decision = evidence.get(id)
        if (decision !== undefined && !decision.accepted) evidence.set(id, { ...decision, accepted: true, reason: 'identity-support' })
      }
      selected = ranked.filter(candidate => supported.has(candidate.id) || guidance.includes(candidate.id))
    }
    const result = selected.slice(0, this.options.limits.candidateLimit)
    const semanticCount = Math.min(semantic.covered, plan.focus.length)
    const diagnostics = request.diagnosticLimit === undefined ? undefined : (() => {
      const chosen = new Set(result.map(candidate => candidate.id))
      const accepted = new Set(selected.map(candidate => candidate.id))
      const ordered = [...ranked, ...entries.filter(entry => !candidates.has(entry.id)).map(entry =>
        ({ id: entry.id, version: entry.version, score: 0, channels: [] }))]
      return { limits: { ...this.options.limits }, unknownIdentifier, semanticDomainChanged: !sameDomain,
        total: ordered.length, omitted: Math.max(0, ordered.length - request.diagnosticLimit),
        rows: ordered.slice(0, request.diagnosticLimit).map(candidate => ({ ...candidate, guidance: guidance.includes(candidate.id),
          reason: chosen.has(candidate.id) ? 'selected' as const : accepted.has(candidate.id) ? 'candidate-limit' as const :
            candidates.has(candidate.id) ? 'evidence' as const : unknownIdentifier ? 'unknown-identifier' as const : 'no-candidate' as const,
          evidence: evidence?.get(candidate.id) ?? null })) }
    })()
    return { revision: snapshot.revision, candidates: result, coverage: { eligible: entries.length, lexical: entries.length,
      semantic: semanticCount, semanticTotal: plan.focus.length, state: semantic.state === 'disabled' ? 'lexical-only' :
        semantic.state === 'complete' && semanticCount === plan.focus.length ? 'complete' : 'partial' },
    ...(diagnostics === undefined ? {} : { diagnostics }) }
  }
  /** 取消并等待所有查询结束，再关闭数据库。
   * @returns 此实例不再持有异步查询或数据库资源时完成。
   */
  async close(): Promise<void> {
    this.closed = true
    for (const controller of this.running.keys()) controller.abort()
    await Promise.allSettled([...this.running.values()])
    this.index?.close(); this.index = undefined
  }
}
