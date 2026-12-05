/** 工具展示元数据只传递引用，保留失败类别与稳定回执。 */
import { expect, it } from 'vitest'
import { boot, freshRoot, remember, unwrap } from './harness.ts'

it('supports a minimal custom composition and projects raw tool results without copying knowledge bodies', async () => {
  const { ctx } = await boot(await freshRoot(), false, 'root-native', 64, undefined, {}, true)
  expect(ctx.atlasMemory.embeddingStatus()).toMatchObject({ state: 'unavailable', value: { enabled: false } })
  expect(await ctx.atlasMemory.testEmbedding()).toMatchObject({ state: 'unavailable' })
  expect(ctx.atlasMemory.cancelEmbedding()).toBe(false)
  await expect(ctx.atlasMemory.configureEmbedding({ ifRevision: 0, value: { enabled: false, endpoint: '', model: '',
    credentialRef: '', minSimilarity: 0.35 } })).rejects.toThrow('unavailable')
  const item = await remember(ctx, '松林计划周四评审')
  const entity = unwrap(await ctx.atlasMemory.entity({ name: '松林', type: 'project', aliases: [], description: '', scope: { kind: 'personal' } }))
  const tool = ctx.tools.get('atlas_memory')
  if (tool?.output.presentationMeta === undefined) throw new Error('工具没有展示元数据')
  const meta = tool.output.presentationMeta.bind(tool.output)
  expect(meta({ action: 'search', query: '松林' }, [])).toEqual({ atlasMemoryQuery: '松林' })
  expect(meta({ action: 'search', query: '松林' }, { ok: false, code: 'permission-denied' })).toEqual({ atlasMemoryErrorCode: 'permission-denied' })
  expect(meta({ action: 'entities', query: '' }, [{ id: entity.id, text: '不可复制正文' }])).toEqual({ atlasMemoryEntityIds: [entity.id] })
  expect(meta({ action: 'entities', query: '' }, {})).toEqual({})
  const create = { action: 'entity-create', name: '松林', type: 'project', aliases: [], description: '', scope: 'personal' }
  expect(meta(create, { ok: true, value: { id: entity.id } })).toEqual({ atlasMemoryEntityIds: [entity.id] })
  expect(meta(create, {})).toEqual({})
  const refs = { action: 'entity', command: { action: 'references', memoryId: item.id, ifVersion: item.version, entities: [entity.id] } }
  expect(meta(refs, { ok: true })).toEqual({ atlasMemoryInspectId: item.id, atlasMemoryVersionId: item.version })
  expect(meta({ ...refs, command: { ...refs.command, memoryId: 'missing' } }, { ok: true })).toEqual({})
  expect(meta({ action: 'entity', command: { action: 'merge', id: entity.id, targetId: 'target', ifRevision: 1, ifTargetRevision: 1 } },
    { ok: true })).toEqual({ atlasMemoryEntityIds: [entity.id, 'target'] })
  expect(meta({ action: 'entity', command: { action: 'remove', id: entity.id, ifRevision: 1 } }, { ok: true }))
    .toEqual({ atlasMemoryEntityIds: [entity.id] })
  expect(meta({ action: 'find', query: '松林' }, [{ id: item.id, text: '不可复制正文' }])).toEqual({ atlasMemoryFindIds: [item.id] })
  expect(meta({ action: 'find', query: '松林' }, {})).toEqual({})
  expect(meta({ action: 'read', id: item.id }, { ok: true, value: { version: item.version, text: '不可复制正文' } }))
    .toEqual({ atlasMemoryInspectId: item.id, atlasMemoryVersionId: item.version })
  expect(meta({ action: 'read', id: item.id }, {})).toEqual({})
  const receipt = { id: 'receipt', entryId: item.id, version: item.version, sourceId: 'source' }
  expect(meta({ action: 'status', requestId: 'receipt' }, { ok: true, value: { receipt } })).toEqual({ atlasMemoryReceiptId: 'receipt',
    atlasMemoryEntryId: item.id, atlasMemoryVersionId: item.version, atlasMemorySourceId: 'source' })
  const { sourceId: _source, ...withoutSource } = receipt
  expect(meta({}, { ok: true, value: { receipt: withoutSource } })).toEqual({ atlasMemoryReceiptId: 'receipt',
    atlasMemoryEntryId: item.id, atlasMemoryVersionId: item.version })
  expect(meta({}, {})).toEqual({})
  expect(tool.output.render({}, { ok: true })).toEqual([{ type: 'text', text: '{"ok":true}' }])
})

it('keeps optional embedding configuration disabled in a minimal composition with native settings present', async () => {
  const { ctx } = await boot(await freshRoot(), false, 'root-native', 64, undefined, {}, true, true)
  expect(ctx.atlasMemory.embeddingStatus()).toMatchObject({ value: { enabled: false }, cachedEntries: 0 })
  expect(await ctx.atlasMemory.testEmbedding()).toMatchObject({ value: { enabled: false } })
  expect(ctx.atlasMemory.embeddingIndexStatus()).toBeNull()
})
