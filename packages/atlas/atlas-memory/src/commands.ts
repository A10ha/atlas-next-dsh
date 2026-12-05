/** 当前本人指令绑定的知识命令与最小幂等回执。 @module */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AtlasMemoryChangeId, AtlasMemoryId, MemoryChangeReceipt, MemoryEntry, MemoryResult, MemorySnapshot,
  MemoryScope, MemorySource } from './types.ts'
import type { ResolvedMemorySource, AnswerLearningSource } from './sources.ts'
import { memorySourceVersion } from './sources.ts'
import { isExcludedMemorySource, memoryContainsSecret, writableMemoryGovernance } from './governance.ts'
import { invalidateMemoryDependencies } from './dependencies.ts'
import { memoryRelevance } from './relevance.ts'
import { memoryEntityCommandSchema, memoryEntityTypeSchema } from './entity-schema.ts'
import type { MemoryEntityCommand } from './entity-types.ts'
import { isActiveMemory, memoryPointKey, methodCheckState } from './entry-state.ts'
import { memoryCalendarFields } from './temporal-query.ts'
const text = z.string().trim().min(1).max(32000)
const id = text.transform(value => value as AtlasMemoryId)
const scope = z.enum(['personal', 'project', 'session'])
/** 每个写操作都必须使用当前消息，模型不能提供来源原文。 */
export const memoryToolSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('search'), query: z.string().max(1000), ...memoryCalendarFields }).strict(),
  z.object({ action: z.literal('find'), query: z.string().max(1000) }).strict(),
  z.object({ action: z.literal('read'), id }).strict(),
  z.object({ action: z.literal('status'), requestId: text.transform(value => value as AtlasMemoryChangeId) }).strict(),
  z.object({ action: z.literal('entities'), query: z.string().max(1000), type: memoryEntityTypeSchema.optional(),
    scope: scope.optional() }).strict(),
  z.object({ action: z.literal('entity-create'), name: text.max(240), type: memoryEntityTypeSchema,
    aliases: z.array(text.max(240)), description: z.string().max(2000), scope }).strict(),
  z.object({ action: z.literal('entity'), command: memoryEntityCommandSchema }).strict(),
  z.object({ action: z.literal('capture'), kind: z.enum(['original', 'fact', 'profile', 'method']), title: text.max(240), text, scope: scope.optional() }).strict(),
  z.object({ action: z.literal('teach'), kind: z.enum(['original', 'fact', 'profile', 'method']), title: text.max(240), text, scope: scope.optional() }).strict(),
  z.object({ action: z.literal('remember-answer'), scope: scope.optional() }).strict(),
  z.object({ action: z.literal('correct'), id, ifVersion: text, title: text.max(240).optional(), text, scope: scope.optional() }).strict(),
  z.object({ action: z.literal('scope'), id, ifVersion: text, scope }).strict(),
  z.object({ action: z.literal('disable'), id, ifVersion: text }).strict(),
  z.object({ action: z.literal('enable'), id, ifVersion: text }).strict(),
  z.object({ action: z.literal('forget'), id, ifVersion: text }).strict(),
])
/** Host 已核对来源后的有限写入载荷。 */
export type MemoryWriteCommand = Exclude<z.infer<typeof memoryToolSchema>,
  { action: 'search' | 'find' | 'read' | 'status' | 'entities' | 'entity-create' | 'entity' }>
/** 对话回执只显示当前状态，不把旧创建回执当作知识重新生效。 */
export interface MemoryCommandResult { receipt: MemoryChangeReceipt
  entry: Pick<MemoryEntry,
  'id' | 'revision' | 'version' | 'status' | 'scope' | 'enabled'> }
function result(entry: MemoryEntry, receipt: MemoryChangeReceipt): MemoryCommandResult {
  return { receipt, entry: { id: entry.id, revision: entry.revision, version: entry.version, status: entry.status,
    scope: entry.scope, enabled: entry.enabled } }
}
function instructionText(source: string): string {
  let fenced = false
  return source.split('\n').filter((line) => {
    if (/^\s*```/u.test(line)) { fenced = !fenced; return false }
    return !fenced && !/^\s*[>“"']/u.test(line)
  }).join('\n')
}
/** 当前本人消息必须明确请求相应管理操作。
 * @param action 模型提议的操作。
 * @param source 当前真实本人消息。
 * @returns 是否存在对应的非否定指令；自动候选捕获沿用独立许可。
 */
export function authorizesMemoryCommand(action: MemoryWriteCommand['action'], source: string): boolean {
  const instruction = instructionText(source)
  switch (action) {
    case 'capture': return true
    case 'teach': return hasAffirmativeIntent(/(?:记住|记下来|记一下|保存这个|remember\b|save (?:this|that)\b)/iu, instruction)
    case 'remember-answer': {
      const request = instruction.replace(/“[^”]*”|「[^」]*」|"[^"]*"|`[^`]*`/gu, '')
      const previous = new RegExp(
        '(?:' + /(?:上一(?:条|个|次)|前一(?:条|个)|刚才|上面)[^，。；！？,;.!?\n]*(?:回答|回复|做法|方法|步骤|流程)/u.source + '|' +
        /\b(?:previous|last|above) (?:answer|reply|response|procedure|method)\b/u.source + ')', 'iu')
      return !isReadInstruction(request) && hasAffirmativeIntent(/(?:记住|记下来|记一下|保存|remember\b|\bsave\b)/iu, request) &&
        hasAffirmativeIntent(previous, request)
    }
    case 'correct': return hasAffirmativeIntent(/(?:纠正|更正|更新|改成|改到|改为|修订|correct\b|update\b|change\b)/iu, instruction)
    case 'scope': return hasAffirmativeIntent(/(?:适用于|范围|只在|仅在|仅限|scope\b|only (?:in|for)\b)/iu, instruction)
    case 'disable': return hasAffirmativeIntent(/(?:停用|暂时别用|暂时不要|禁用|disable\b|stop using\b)/iu, instruction)
    case 'enable': return hasAffirmativeIntent(/(?:恢复|启用|重新使用|enable\b|resume\b|use (?:it|this) again\b)/iu, instruction)
    case 'forget': return hasAffirmativeIntent(/(?:忘掉|忘记|遗忘|删除这|forget\b|delete\b)/iu, instruction)
  }
}
const entityIntents = {
  create: /(?:创建|新增|添加|建立|记住|\b(?:create|add|remember)\b)/iu,
  revise: /(?:更正|纠正|修改|改名|改成|改为|更新|修订|是(?:一个|个)?(?:人物|组织|项目|产品|系统|工具|资料|概念)|\b(?:correct|update|rename|change|revise)\b)/iu,
  references: /(?:关联|绑定|引用|提及|指的是|\b(?:link|reference|mention|associate)\b)/iu,
  merge: /(?:合并|同一个|同一人|\bmerge\b|\bsame (?:person|entity|object)\b)/iu,
  'undo-merge': /(?:撤销[^，。；！？,;.!?\n]*合并|不是同一(?:个|人)|并非同一(?:个|人)|分开|拆分|解除合并|\bundo[^,;.!?\n]*merge\b|\b(?:unmerge|split|separate)\b|\bnot[^,;.!?\n]*same (?:person|entity|object)\b)/iu,
  remove: /(?:(?:移除|删除)[^，。；！？,;.!?\n]*实体|\b(?:remove|delete) (?:this |the )?entity\b)/iu,
  'forget-related': /(?:忘掉|忘记|遗忘|\bforget\b)/iu,
}
function hasAffirmativeIntent(intent: RegExp, instruction: string): boolean {
  const negated = new RegExp('(?:不(?:要|允许|需要|必|能|应)?|请勿|勿|别|禁止|无需|未授权|没有授权|无权|do\\s+not|don[\'’]t|' +
    'must\\s+not|mustn[\'’]t|never|should\\s+not|shouldn[\'’]t|no\\s+(?:need|permission)\\s+to|\\bnot\\s+(?:to\\s+)?)' +
    '[^，。；！？,;.!?\\n]*' + intent.source, 'iu')
  return intent.test(instruction) && !negated.test(instruction)
}
function personalScopeRequested(source: string): boolean {
  const intent = new RegExp('(?:' + [
    /(?:记入|记到|存入|保存到|保存为|范围(?:设置|改)?为)(?:我的)?个人(?:记忆|范围)/u.source,
    /(?:适用于|应用到)(?:我的)?(?:所有|全部)(?:项目|会话|对话)/u.source,
    String.raw`\b(?:remember|save|store|use|apply|share) (?:this|that|it|this preference) ` +
      String.raw`(?:across|in|for) all (?:my )?(?:projects|chats|conversations)\b`,
    /\b(?:save|store) (?:it |this )?(?:as|to|in) (?:my )?personal memory\b/iu.source,
  ].join('|') + ')', 'iu')
  return hasAffirmativeIntent(intent, instructionText(source).replace(/“[^”]*”|「[^」]*」|"[^"]*"|`[^`]*`/gu, ''))
}
function hasEntityIntent(action: keyof typeof entityIntents, instruction: string): boolean {
  return hasAffirmativeIntent(entityIntents[action], instruction)
}
function isReadInstruction(instruction: string): boolean {
  const text = instruction.trim()
  const chineseInspection = /^(?:(?:请(?:问)?|帮我)\s*)?(?:解释|说明|比较|对比|分析|介绍|查看|查询|列出|如何|怎么|怎样|什么|哪种)/u
  const englishInspection = /^(?:(?:please|can you|could you)\s+)?(?:explain|compare|describe|show|list|what|which|how|why)\b/iu
  if (chineseInspection.test(text) || englishInspection.test(text)) return true
  return /(?:吗|么|还是|[?？])/u.test(text) &&
    !/^(?:请(?!问)|帮我|麻烦|劳驾|(?:你)?(?:能否|能不能|可以|能|可不可以)[^，。；,;.\n]*(?:帮我|为我)|\b(?:please|can you|could you|would you)\b)/iu.test(text)
}
/** 对话实体维护需要当前本人的明确操作指令。
 * @param action 实体操作。
 * @param source 当前真实本人原话。
 * @returns 是否存在相应的非引用指令；否定指令不授权写入。
 */
export function authorizesMemoryEntityCommand(action: MemoryEntityCommand['action'] | 'create', source: string): boolean {
  const instruction = instructionText(source).replace(/`+[^`]*`+/gu, '')
  const explicit = instruction.split(/[，。；,;.\n]/u).some((clause) => {
    if (isReadInstruction(clause) || !hasEntityIntent(action, clause)) return false
    if (action !== 'create') return true
    return /(?:实体|对象|\b(?:entity|entities|object|objects)\b)/iu.test(clause) &&
      !/(?:文件|目录|文件夹|\b(?:file|directory|folder)\b)/iu.test(clause)
  })
  return explicit && hasEntityIntent(action, instruction) && (action !== 'merge' || !hasEntityIntent('undo-merge', instruction))
}
/** 在知识事务中执行已绑定当前消息的命令。
 * @param state 原子提交副本。
 * @param command 经过工具解码的操作。
 * @param source 真实当前本人消息。
 * @param resolveScope 只解析实际当前项目或会话。
 * @param forget 统一遗忘及支撑失效函数。
 * @param procedureSource 当前本人教学指向的上一条回答；仅生成待确认做法。
 * @returns 持久回执或明确拒绝。
 */
export function applyMemoryCommand(state: MemorySnapshot, command: MemoryWriteCommand, source: ResolvedMemorySource,
  resolveScope: (kind: 'personal' | 'project' | 'session') => MemoryScope,
  forget: (state: MemorySnapshot, entry: MemoryEntry) => void,
  procedureSource?: AnswerLearningSource | null): MemoryResult<MemoryCommandResult> {
  const governance = writableMemoryGovernance(state)
  if (source.ref.kind !== 'conversation') return { ok: false, code: 'permission-denied' }
  if (governance.temporarySessions.includes(source.ref.sessionId)) return { ok: false, code: 'temporary' }
  if (!authorizesMemoryCommand(command.action, source.text)) return { ok: false, code: 'authorization-required' }
  const requestId = memorySourceVersion(JSON.stringify([source.ref.id, command])) as AtlasMemoryChangeId
  const existing = governance.changes.find(receipt => receipt.id === requestId)
  if (existing !== undefined) {
    const entry = state.entries.find(value => value.id === existing.entryId)
    return entry === undefined ? { ok: false, code: 'not-found' } : { ok: true, value: result(entry, existing) }
  }
  if (isExcludedMemorySource(governance, source.ref, 'explicit')) return { ok: false, code: 'excluded' }
  const wholeAnswer = command.action === 'remember-answer'
  if (command.action === 'remember-answer') {
    if (!procedureSource || procedureSource.answer.trim() === '') return { ok: false, code: 'source-unavailable' }
    if (procedureSource.answer.length > 32000) return { ok: false, code: 'invalid' }
    command = { action: 'teach', kind: 'method', title: procedureSource.answer.trimStart().split('\n', 1).join('').slice(0, 120),
      text: procedureSource.answer,
      ...(command.scope === undefined ? {} : { scope: command.scope }) }
  }
  if ((command.action === 'correct' || command.action === 'scope') && command.scope === 'personal' &&
    state.entries.some(entry => entry.id === command.id && entry.scope.kind !== 'personal') && !personalScopeRequested(source.text)) {
    return { ok: false, code: 'authorization-required' }
  }
  const fromAnswer = wholeAnswer || (command.action === 'teach' || command.action === 'capture') && command.kind === 'method' &&
    !source.text.includes(command.text)
  const now = Date.now()
  let evidence: MemorySource = { text: source.text, label: source.title, sessionId: source.ref.sessionId,
    messageId: source.ref.messageId, refs: [source.ref] }
  if ((command.action === 'teach' || command.action === 'capture') && fromAnswer) {
    if (!procedureSource?.answer.includes(command.text) ||
      isExcludedMemorySource(governance, procedureSource.answerRef, 'explicit') ||
      isExcludedMemorySource(governance, procedureSource.ref, 'explicit')) return { ok: false, code: 'source-unavailable' }
    evidence = { text: procedureSource.answer, label: command.title,
      sessionId: procedureSource.answerRef.sessionId, messageId: procedureSource.answerRef.messageId,
      refs: [source.ref, procedureSource.ref, procedureSource.answerRef] }
  }
  let entry: MemoryEntry; let action: MemoryChangeReceipt['action']; let undo: MemoryChangeReceipt['undo']
  if (command.action === 'teach' || command.action === 'capture') {
    if (memoryContainsSecret(command.text)) return { ok: false, code: 'invalid' }
    if (command.action === 'capture' && !(state.controls.capture && (state.controls.sessions[source.ref.sessionId]?.capture ?? true))) return { ok: false, code: 'capture-disabled' }
    const local = source.scope.kind === 'project' ? 'project' : 'session'
    const targetScope = resolveScope(command.scope === undefined || command.scope === 'personal' ?
      personalScopeRequested(source.text) ? 'personal' : local : command.scope)
    const key = memoryPointKey({ ...command, scope: targetScope })
    const duplicate = state.entries.find(value => value.status !== 'forgotten' && memoryPointKey(value) === key)
    if (duplicate !== undefined) {
      entry = duplicate
      if (command.action === 'teach' && !fromAnswer && entry.kind === 'method') {
        if (methodCheckState(entry) === 'failed') return { ok: false, code: 'validation-required' }
        entry.methodAdoption = { revision: entry.revision, origin: 'teaching', at: now }
      }
      entry.source.refs = [...new Map([...(entry.source.refs ?? []), ...(evidence.refs ?? [])].map(ref => [ref.id, ref])).values()]
      if (command.action === 'teach' && !fromAnswer && entry.status === 'candidate') entry.status = 'confirmed'
      entry.version = randomUUID(); entry.updatedAt = now; action = 'support'
    } else {
      entry = { id: randomUUID() as AtlasMemoryId, kind: command.kind, scope: targetScope, title: command.title, text: command.text,
        source: evidence,
        revision: 1, version: randomUUID(), status: command.action === 'teach' && !fromAnswer ? 'confirmed' : 'candidate', enabled: true,
        history: [], entities: [], validations: [], reusedSessions: [], createdAt: now, updatedAt: now }
      if (entry.kind === 'method' && command.action === 'teach' && !fromAnswer) entry.methodAdoption = { revision: 1, origin: 'teaching', at: now }
      state.entries.push(entry); action = 'create'; undo = { action: 'disable' }
    }
  } else {
    const current = state.entries.find(value => value.id === command.id && value.status !== 'forgotten')
    if (current === undefined) return { ok: false, code: 'not-found' }
    if (current.version !== command.ifVersion) return { ok: false, code: 'conflict' }
    if (command.action === 'forget') {
      const possible = state.entries.filter(value => value.status !== 'forgotten' && memoryRelevance(value, source.text) > 0)
      if (!source.text.includes(current.id)) {
        const named = state.entries.filter(value => value.status !== 'forgotten' && value.title.trim() !== '' &&
          source.text.normalize('NFKC').toLocaleLowerCase().includes(value.title.normalize('NFKC').toLocaleLowerCase()))
        const longest = Math.max(0, ...named.map(value => value.title.length))
        const exact = named.filter(value => value.title.length === longest)
        if (exact.length > 1 || exact.length === 1 && exact[0]?.id !== current.id || exact.length === 0 && possible.length > 1) {
          return { ok: false, code: 'authorization-required' }
        }
      }
    }
    entry = current
    switch (command.action) {
      case 'correct':
      case 'scope': {
        if (command.action === 'correct' && memoryContainsSecret(command.text)) return { ok: false, code: 'invalid' }
        if (entry.kind === 'method' && command.action === 'correct' && !source.text.includes(command.text)) return { ok: false, code: 'authorization-required' }
        undo = { action: 'rollback', revision: entry.revision }
        const adopted = entry.kind === 'method' && isActiveMemory(entry)
        entry.history.push({ revision: entry.revision, title: entry.title, text: entry.text, scope: entry.scope,
          source: entry.source, methodPlan: entry.methodPlan, methodAdoption: entry.methodAdoption,
          validFrom: entry.validFrom, validUntil: entry.validUntil,
          at: entry.updatedAt })
        entry.revision++
        if (command.action === 'correct') { entry.text = command.text; if (command.title !== undefined) entry.title = command.title }
        if (command.scope !== undefined) entry.scope = resolveScope(command.scope)
        entry.source = entry.kind === 'method' && command.action === 'scope' ? { ...entry.source,
          refs: [...new Map([...(entry.source.refs ?? []), source.ref].map(ref => [ref.id, ref])).values()] } : evidence
        delete entry.methodPlan; delete entry.methodAdoption
        if (entry.kind === 'method') {
          entry.status = command.action === 'correct' || adopted ? 'confirmed' : 'candidate'
          if (entry.status === 'confirmed') entry.methodAdoption = { revision: entry.revision,
            origin: command.action === 'correct' ? 'teaching' : 'review', at: now }
        }
        invalidateMemoryDependencies(state, entry.id); action = command.action === 'scope' ? 'scope' : 'revise'; break
      }
      case 'disable': entry.enabled = false; action = 'disable'; undo = { action: 'enable' }; break
      case 'enable': entry.enabled = true; action = 'enable'; undo = { action: 'disable' }; break
      case 'forget':
        forget(state, entry); entry.status = 'forgotten'; entry.title = ''; entry.text = ''; entry.source = { label: 'Forgotten', text: '' }
        entry.history = []; entry.validations = []; entry.entities = []; delete entry.methodPlan; delete entry.methodAdoption; action = 'forget'; break
    }
    entry.version = randomUUID(); entry.updatedAt = now
  }
  const receipt: MemoryChangeReceipt = { id: requestId, entryId: entry.id, sourceId: source.ref.id, revision: entry.revision,
    version: entry.version,
    action, basis: 'explicit', at: now, ...(undo === undefined ? {} : { undo }) }
  governance.changes.push(receipt)
  return { ok: true, value: result(entry, receipt) }
}
/** 管理读取与普通召回各自使用明确路径。
 * @param state 当前库。
 * @param query 管理检索词，空值只列元数据。
 * @param allowed 当前主体与范围允许的记录。
 * @returns 可管理记录元数据。
 */
export function findManageableMemory(state: MemorySnapshot, query: string,
  allowed: (entry: MemoryEntry) => boolean): Pick<MemoryEntry, 'id' | 'revision' | 'version' | 'kind' | 'status' | 'enabled' | 'scope'>[] {
  return state.entries.filter(entry => entry.status !== 'forgotten' && allowed(entry) && (query.trim() === ''
    || memoryRelevance(entry, query) > 0))
    .map(({ id, revision, version, kind, status, enabled, scope }) => ({ id, revision, version, kind, status, enabled, scope }))
}
