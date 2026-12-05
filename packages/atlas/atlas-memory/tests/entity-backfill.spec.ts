/** 补分类的范围、拒答、引用失效及原子采纳。 */
import { expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { boot, freshRoot, memoryContext, run, unwrap } from './harness.ts'
import { readEntityClassification } from '../src/entity-classification.ts'

const scope = { kind: 'personal' as const }
const output = '{"entity_type":"project","support":"supported","evidence":1}'

async function fixture() {
  const { ctx, provider } = await boot(await freshRoot())
  const memory = ctx.atlasMemory
  const make = async (name: string, quote: string) => {
    const entity = unwrap(await memory.entity({ name, aliases: [name + '别名'], description: '原说明', scope }))
    const entry = unwrap(await memory.create({ title: name, scope, kind: 'fact', candidate: false, text: quote,
      source: { text: quote, label: '手记' }, entities: [entity.id] }))
    return { entity, entry, request: { scope, id: entity.id, ifRevision: memory.catalog().entities.find(value => value.id === entity.id)!.revision!, provider: 'controlled' } }
  }
  return { ctx, memory, make, provider }
}

it('retains abstentions, rejects unsupported reference numbers and malformed output', () => {
  expect(readEntityClassification('{"entity_type":"abstain","support":"abstain","evidence":null}', 2)).toBeNull()
  expect(readEntityClassification('{"entity_type":"person","support":"abstain","evidence":null}', 2)).toBeNull()
  expect(readEntityClassification(output, 1)).toEqual({ type: 'project', index: 0 })
  for (const invalid of ['{}', 'x', output.replace(':1', ':2'), output.replace(':1', ':null'), output.replace('supported', 'abstain')])
    expect(() => readEntityClassification(invalid, 1)).toThrow()
})

it('keeps source-backed choices atomic across changed evidence and retracts the type when its source is forgotten', async () => {
  const { ctx, memory, make, provider } = await fixture()
  const a = await make('青溪', '青溪是一个三个月的修缮项目。')
  const b = await make('云鹿', '云鹿是一个跨组项目。')
  provider.classificationOutput = output
  const [first, identical] = await Promise.all([memory.classifyEntity(a.request), memory.classifyEntity(a.request)])
  const firstRow = unwrap(first)!
  expect(firstRow).toEqual(unwrap(identical))
  const last = unwrap(await memory.classifyEntity(b.request))!
  expect(provider.requests).toHaveLength(2)
  const request = provider.requests[0]!
  expect(request.model).toBe('deepseek-flash')
  expect(request.messages.some(msg => msg.source?.kind === 'atlas-memory')).toBe(false)
  expect(JSON.stringify(request.messages)).not.toContain('云鹿')
  expect(await memory.classifyEntity({ ...b.request, scope: { kind: 'project', key: '/other' } })).toEqual({ ok: false, code: 'not-found' })
  const wrong = { ...last, stamp: firstRow.stamp }
  expect(await memory.applyEntityTypes([firstRow, wrong])).toEqual({ ok: false, code: 'conflict' })
  expect(memory.catalog().entities.map(entity => entity.type)).toEqual(['unclassified', 'unclassified'])
  unwrap(await memory.create({ title: '新增依据', scope, kind: 'fact', candidate: false, text: '云鹿也是刊物的名称。',
    source: { text: '云鹿也是刊物的名称。', label: '勘误' }, entities: [b.entity.id] }))
  expect(await memory.applyEntityTypes([firstRow, last])).toEqual({ ok: false, code: 'conflict' })
  unwrap(await memory.applyEntityTypes([{ ...firstRow, type: 'resource' }]))
  const updated = memory.catalog().entities.find(entity => entity.id === a.entity.id)!
  expect(updated).toMatchObject({ name: '青溪', aliases: ['青溪别名'], description: '原说明', revision: a.request.ifRevision + 1, type: 'resource',
    evidence: [{ memoryId: a.entry.id, revision: 1, type: 'resource' }] })
  const handle = await ctx.agents.create({ sessionId: SessionId('entity-backfill-no-answer'),
    agentOptions: { provider: 'controlled', model: 'memory' } })
  try {
    await run(handle.agent, '青溪的专利申请号是多少？')
    expect(memoryContext(provider.requests.at(-1)).join('')).not.toContain(a.entry.text)
  } finally { await handle.dispose() }
  expect(await memory.applyEntityTypes([firstRow])).toMatchObject({ ok: false, code: 'conflict' })
  unwrap(await memory.edit({ id: a.entry.id, ifVersion: a.entry.version, action: 'forget' }))
  expect(memory.catalog().entities.find(entity => entity.id === a.entity.id)).toMatchObject({ name: '青溪', type: 'unclassified', aliases: ['青溪别名'] })
})

it('skips missing and sensitive evidence and rejects a result when the source changes during inference', async () => {
  const { memory, make, provider } = await fixture()
  const a = await make('图例', '来源只提到其他对象。')
  const b = await make('雪松', '雪松 API_KEY=1234567890')
  expect(unwrap(await memory.classifyEntity(a.request))).toBeNull()
  expect(unwrap(await memory.classifyEntity(b.request))).toBeNull()
  expect(provider.requests).toHaveLength(0)
  const privateId = SessionId('private-backfill')
  const privateScope = { kind: 'session' as const, key: privateId }
  const privateEntity = unwrap(await memory.entity({ name: '北野', scope: privateScope, aliases: [] }))
  unwrap(await memory.temporarySession({ sessionId: privateId, temporary: true,
    ifPolicyRevision: memory.catalog().governance.policyRevision }))
  expect(await memory.classifyEntity({ id: privateEntity.id, ifRevision: 1, scope: privateScope, provider: 'controlled' }))
    .toEqual({ ok: false, code: 'permission-denied' })
  const owner = SessionId('source-backfill')
  const entity = unwrap(await memory.entity({ name: '梅岩', scope, aliases: [] }))
  const source = { text: '梅岩为园区巡查项目。', label: '手记', sessionId: owner, messageId: MessageId('source-message') }
  for (const title of ['交接', '工作记录']) unwrap(await memory.create({ title, text: title, source, scope, kind: 'fact', candidate: false, entities: [entity.id] }))
  const duplicate = memory.catalog().entries.find(entry => entry.title === '交接')!
  unwrap(await memory.edit({ id: duplicate.id, ifVersion: duplicate.version, action: 'forget' }))
  expect(unwrap(await memory.classifyEntity({ id: entity.id, scope,
    ifRevision: memory.catalog().entities.find(item => item.id === entity.id)!.revision!,
    provider: 'controlled' }))).toBeNull()
  expect(provider.requests).toHaveLength(0)
  const c = await make('山亭', '山亭是指南手册。')
  provider.classificationOutput = output
  const ask = memory.classifyEntity(c.request)
  unwrap(await memory.edit({ id: c.entry.id, ifVersion: c.entry.version, action: 'forget' }))
  expect(await ask).toMatchObject({ ok: false, code: 'conflict' })
  expect(await memory.applyEntityTypes([])).toMatchObject({ ok: false, code: 'invalid' })
})
