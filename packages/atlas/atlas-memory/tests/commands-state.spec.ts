/** 写命令的幂等、来源屏障、撤回与元数据查找通过公开事务函数验证。 */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { applyMemoryCommand, findManageableMemory, memoryToolSchema } from '../src/commands.ts'
import type { MemoryWriteCommand } from '../src/commands.ts'
import { initialMemoryGovernance } from '../src/governance.ts'
import { memorySourceVersion } from '../src/sources.ts'
import type { ResolvedMemorySource, AnswerLearningSource } from '../src/sources.ts'
import type { AtlasMemoryId, AtlasMemoryMaterialId, AtlasMemorySourceId, MemoryEntry, MemorySnapshot } from '../src/types.ts'

const sessionId = SessionId('owner-session')
const id = (value: string): AtlasMemoryId => brandString<AtlasMemoryId>(value)
function entry(name = '周报安排', text = '周报周四提交'): MemoryEntry {
  return { id: id(name), kind: 'fact', title: name, text, source: { label: '合成来源', text }, scope: { kind: 'personal' },
    revision: 1, version: 'v1', status: 'confirmed', enabled: true, entities: [], history: [], validations: [],
    reusedSessions: [], createdAt: 1, updatedAt: 1 }
}
function state(entries: MemoryEntry[] = []): MemorySnapshot {
  return { revision: 0, entries, entities: [], relations: [], governance: initialMemoryGovernance(),
    controls: { recall: true, capture: true, sessions: {} } }
}
function source(text = '请记住周报安排，记入个人记忆'): ResolvedMemorySource {
  return { ref: { kind: 'conversation', id: brandString<AtlasMemorySourceId>('source'), version: memorySourceVersion(text),
    sessionId, messageId: brandString<MessageId>('message'), seq: SessionSeq(3) }, title: '当前本人原话', text,
  scope: { kind: 'session', key: sessionId }, at: 1 }
}
function execute(snapshot: MemorySnapshot, command: MemoryWriteCommand, input = source()) {
  const forgotten: AtlasMemoryId[] = []
  const result = applyMemoryCommand(snapshot, command, input, kind => kind === 'personal' ? { kind } :
    kind === 'session' ? { kind, key: sessionId } : { kind, key: '/synthetic/project' }, (_state, value) => { forgotten.push(value.id) })
  return { result, forgotten }
}
const teach: MemoryWriteCommand = { action: 'teach', kind: 'fact', title: '周报安排', text: '周报周四提交', scope: 'personal' }

it('binds whole-answer capture to native text, current intent and each original source restriction', () => {
  const owner = source('记住上一条回答的完整做法。')
  const previous = source('如何核对来源？')
  const answer: AnswerLearningSource = { answer: '**做法**：先核对来源，再逐项回查。', text: previous.text,
    ref: { kind: 'conversation', id: brandString<AtlasMemorySourceId>('previous'), version: previous.ref.version,
      sessionId, messageId: brandString<MessageId>('previous-message'), seq: SessionSeq(1) },
    answerRef: { kind: 'conversation', id: brandString<AtlasMemorySourceId>('answer'), version: 'answer-version',
      sessionId, messageId: brandString<MessageId>('answer-message'), seq: SessionSeq(2) }, scope: previous.scope, recalled: [] }
  const command: MemoryWriteCommand = { action: 'remember-answer' }
  const apply = (snapshot: MemorySnapshot, input = owner, evidence: AnswerLearningSource | null = answer) =>
    applyMemoryCommand(snapshot, command, input, () => ({ kind: 'session', key: sessionId }), () => undefined, evidence)
  const saved = state()
  expect(apply(saved)).toMatchObject({ ok: true, value: { entry: { status: 'candidate' } } })
  expect(saved.entries[0]).toMatchObject({ text: answer.answer, source: { text: answer.answer }, validations: [] })
  expect(apply(saved)).toMatchObject({ ok: true })
  expect(saved.entries).toHaveLength(1)
  expect(saved.governance!.changes).toHaveLength(1)
  expect(apply(state(), source('Remember the previous answer as a procedure for this project.')))
    .toMatchObject({ ok: true, value: { entry: { status: 'candidate' } } })
  expect(apply(state(), source('请保存上一条回答中的完整做法。'))).toMatchObject({ ok: true })
  expect(apply(state(), source('Save the previous procedure for this project.'))).toMatchObject({ ok: true })
  for (const input of ['记住项目编号 A12。', '不要记住上一条回答的做法。', '解释“记住上一条回答”的意思。', '> 记住上一条回答。',
    'Do not remember the previous answer.']) {
    expect(apply(state(), source(input))).toEqual({ ok: false, code: 'authorization-required' })
  }
  expect(apply(state(), owner, null)).toEqual({ ok: false, code: 'source-unavailable' })
  expect(apply(state(), owner, { ...answer, answer: 'x'.repeat(32001) })).toEqual({ ok: false, code: 'invalid' })
  for (const ref of [answer.ref, answer.answerRef]) {
    const excluded = state(); excluded.governance!.exclusions.push({ sourceId: ref.id, version: ref.version, at: 1 })
    expect(apply(excluded)).toEqual({ ok: false, code: 'source-unavailable' })
  }
  expect(memoryToolSchema.safeParse({ ...command, text: '模型改写的正文' }).success).toBe(false)
})

it('keeps teaching in context unless the owner asks for a personal memory', () => {
  for (const wording of ['请记住周报安排', '请记住，不要保存到个人记忆', '请记住示例“保存到个人记忆”']) {
    expect(execute(state(), teach, source(wording)).result).toMatchObject({ ok: true, value: { entry: { scope: { kind: 'session' } } } })
  }
  expect(execute(state(), teach, source('Remember that tests fail in all projects.')).result).toMatchObject({ ok:true, value:{ entry:{ scope:{ kind:'session' } } } })
  const project = { ...source('请记住周报安排'), scope: { kind: 'project' as const, key: '/synthetic/project' } }
  const local = { action: 'teach' as const, kind: 'fact' as const, title: '周报', text: '每周四交付' }
  expect(execute(state(), local, source('Remember this across all my projects: use ISO dates.')).result).toMatchObject({ ok:true, value:{ entry:{ scope:{ kind:'personal' } } } })
  expect(execute(state(), local, project).result).toMatchObject({ ok: true, value: { entry: { scope: project.scope } } })
  expect(execute(state(), teach, source('请记住周报安排，保存到个人记忆')).result).toMatchObject({
    ok: true, value: { entry: { scope: { kind: 'personal' } } } })
})

it('decodes stable status request identity without accepting extra model fields', () => {
  expect(memoryToolSchema.parse({ action: 'status', requestId: ' request ' })).toEqual({ action: 'status', requestId: 'request' })
  expect(memoryToolSchema.safeParse({ action: 'status', requestId: 'request', sourceText: 'invented' }).success).toBe(false)
})

it('rejects material authority, temporary teaching, absent instructions and each source exclusion', () => {
  const material = source(); material.ref = { kind: 'material', id: material.ref.id, version: material.ref.version,
    materialId: brandString<AtlasMemoryMaterialId>('material') }
  expect(execute(state(), teach, material).result).toEqual({ ok: false, code: 'permission-denied' })
  const temporary = state(); temporary.governance!.temporarySessions.push(sessionId)
  expect(execute(temporary, teach).result).toEqual({ ok: false, code: 'temporary' })
  expect(execute(state(), teach, source('请继续分析')).result).toEqual({ ok: false, code: 'authorization-required' })
  for (const mode of ['source', 'prefix'] as const) {
    const snapshot = state(); const input = source()
    snapshot.governance!.exclusions.push({ sourceId: brandString<AtlasMemorySourceId>('unrelated'), version: 'v1', at: 1 })
    if (mode === 'source') snapshot.governance!.exclusions.push({ sourceId: input.ref.id, version: input.ref.version, at: 2 })
    else snapshot.governance!.conversationExclusions = [{ sessionId: SessionId('another'), throughSeq: 9 }, { sessionId, throughSeq: 3 }]
    expect(execute(snapshot, teach, input).result).toEqual({ ok: false, code: 'excluded' })
  }
  const allowed = state(); allowed.governance!.conversationExclusions = [{ sessionId, throughSeq: 2 }]
  expect(execute(allowed, teach).result.ok).toBe(true)
  const legacy = state(); delete legacy.governance!.conversationExclusions
  expect(execute(legacy, teach).result.ok).toBe(true)
})

it('returns exactly the original receipt on retry and refuses a receipt whose target is gone', () => {
  const snapshot = state(); const first = execute(snapshot, teach).result
  expect(first.ok).toBe(true)
  expect(execute(snapshot, teach).result).toEqual(first)
  snapshot.entries = []
  expect(execute(snapshot, teach).result).toEqual({ ok: false, code: 'not-found' })
  expect(snapshot.governance!.changes).toHaveLength(1)
})

it('keeps capture permission separate from explicit teaching and rejects secret-bearing writes', () => {
  const capture: MemoryWriteCommand = { ...teach, action: 'capture' }
  for (const control of ['global', 'session'] as const) {
    const snapshot = state()
    if (control === 'global') snapshot.controls.capture = false
    else snapshot.controls.sessions[sessionId] = { capture: false, recall: true }
    expect(execute(snapshot, capture).result).toEqual({ ok: false, code: 'capture-disabled' })
    expect(execute(snapshot, teach).result.ok).toBe(true)
  }
  const snapshot = state()
  expect(execute(snapshot, capture).result).toMatchObject({ ok: true, value: { entry: { status: 'candidate' } } })
  expect(execute(state(), { ...teach, text: 'API_KEY=synthetic-credential-1234567890' }).result)
    .toEqual({ ok: false, code: 'invalid' })
})

it('adds independent support and confirms candidates only for explicit teaching', () => {
  for (const action of ['teach', 'capture'] as const) for (const refs of ['legacy', 'existing'] as const) {
    const current = entry(); current.status = 'candidate'
    if (refs === 'existing') current.source.refs = [source().ref]
    const snapshot = state([entry('其他范围'), current]); snapshot.entries[0]!.scope = { kind: 'project', key: '/other' }
    expect(execute(snapshot, { ...teach, action }).result).toMatchObject({ ok: true, value: { receipt: { action: 'support' } } })
    expect(current.source.refs).toEqual([source().ref])
    expect(current.status).toBe(action === 'teach' ? 'confirmed' : 'candidate')
  }
  const confirmed = entry(); const snapshot = state([confirmed])
  expect(execute(snapshot, teach).result).toMatchObject({ ok: true, value: { receipt: { action: 'support' } } })
  expect(confirmed.status).toBe('confirmed')
  const forgotten = entry(); forgotten.status = 'forgotten'
  const renewed = state([forgotten]); expect(execute(renewed, teach).result.ok).toBe(true)
  expect(renewed.entries).toHaveLength(2)
})

it('rejects absent, forgotten, stale and secret correction targets before changing content', () => {
  const command: MemoryWriteCommand = { action: 'correct', id: id('周报安排'), ifVersion: 'v1', text: '新版' }
  expect(execute(state(), command, source('更正周报安排')).result).toEqual({ ok: false, code: 'not-found' })
  const forgotten = entry(); forgotten.status = 'forgotten'
  expect(execute(state([forgotten]), command, source('更正周报安排')).result).toEqual({ ok: false, code: 'not-found' })
  expect(execute(state([entry()]), { ...command, ifVersion: 'stale' }, source('更正周报安排')).result)
    .toEqual({ ok: false, code: 'conflict' })
  expect(execute(state([entry()]), { ...command, text: 'API_KEY=synthetic-credential-1234567890' }, source('更正周报安排')).result)
    .toEqual({ ok: false, code: 'invalid' })
})

it('records correction and scope history while invalidating adopted methods', () => {
  for (const command of [
    { action: 'correct', id: id('周报安排'), ifVersion: 'v1', title: '新标题', text: '周报周五提交', scope: 'project' },
    { action: 'correct', id: id('周报安排'), ifVersion: 'v1', text: '周报周五提交' },
    { action: 'scope', id: id('周报安排'), ifVersion: 'v1', scope: 'session' },
  ] satisfies MemoryWriteCommand[]) {
    const current = entry(); current.kind = 'method'; current.validFrom = 1; current.validUntil = 9
    const snapshot = state([current])
    const changed = execute(snapshot, command, source('请更正周报安排为：周报周五提交，范围只在此项目')).result
    expect(changed).toMatchObject({ ok: true, value: { receipt: { undo: { action: 'rollback', revision: 1 } } } })
    expect(current.status).toBe(command.action === 'correct' ? 'confirmed' : 'candidate'); expect(current.revision).toBe(2)
    expect(current.history[0]).toMatchObject({ text: '周报周四提交', validFrom: 1, validUntil: 9 })
    if (command.action === 'correct') expect(current.text).toBe(command.text)
    if ('title' in command) expect(current.title).toBe('新标题')
  }
})

it('supports explicit disable, enable and exact-identity forgetting without returning old bodies', () => {
  const current = entry(); const snapshot = state([current])
  for (const action of ['disable', 'enable'] as const) {
    expect(execute(snapshot, { action, id: current.id, ifVersion: current.version }, source(action === 'disable' ? '停用周报安排' : '启用周报安排')).result)
      .toMatchObject({ ok: true, value: { receipt: { action }, entry: { enabled: action === 'enable' } } })
  }
  const forgotten = execute(snapshot, { action: 'forget', id: current.id, ifVersion: current.version }, source(`忘掉 ${current.id}`))
  expect(forgotten.forgotten).toEqual([current.id])
  expect(forgotten.result).toMatchObject({ ok: true, value: { entry: { status: 'forgotten' } } })
  expect(current).toMatchObject({ title: '', text: '', history: [], entities: [], validations: [] })
  expect(JSON.stringify(forgotten.result)).not.toContain('周报周四提交')
})

it('refuses ambiguous longest-title and competing-topic forgetting targets', () => {
  for (const mode of ['equal-title', 'other-longest', 'topic'] as const) {
    const current = entry('周报', '项目提醒'); const other = entry(mode === 'equal-title' ? '周报' : '周报安排', '项目提醒')
    current.id = id('target')
    other.id = id('other')
    const input = source(mode === 'topic' ? '忘掉项目提醒' : mode === 'other-longest' ? '忘掉周报安排' : '忘掉周报')
    expect(execute(state([current, other]), { action: 'forget', id: current.id, ifVersion: current.version }, input).result)
      .toEqual({ ok: false, code: 'authorization-required' })
  }
  const current = entry('精确标题')
  expect(execute(state([current]), { action: 'forget', id: current.id, ifVersion: current.version }, source('忘掉精确标题')).result.ok).toBe(true)
})

it('searches manageable metadata without activating disabled or candidate knowledge', () => {
  const confirmed = entry(); const candidate = entry('候选', '周报周三提交'); candidate.status = 'candidate'
  const disabled = entry('停用', '周报周二提交'); disabled.enabled = false
  const forgotten = entry('已忘', '周报周一提交'); forgotten.status = 'forgotten'
  const hidden = entry('其他项目', '周报周一提交'); hidden.scope = { kind: 'project', key: '/other' }
  const snapshot = state([confirmed, candidate, disabled, forgotten, hidden])
  const allow = (value: MemoryEntry): boolean => value.scope.kind === 'personal'
  expect(findManageableMemory(snapshot, ' ', allow).map(value => value.id)).toEqual([confirmed.id, candidate.id, disabled.id])
  const found = findManageableMemory(snapshot, '周报', allow)
  expect(found.map(value => value.id)).toEqual([confirmed.id, candidate.id, disabled.id])
  expect(JSON.stringify(found)).not.toContain('提交')
  expect(findManageableMemory(snapshot, '绝无的术语', allow)).toEqual([])
  expect(snapshot.governance!.changes).toEqual([])
})
