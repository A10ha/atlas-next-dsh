/** 有效时间、依赖清理和备份方法计划在各自公开接口上校验。 */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { invalidateMemoryDependencies } from '../src/dependencies.ts'
import { validMemoryPeriod } from '../src/entry-state.ts'
import { methodPlanSchema } from '../src/schema.ts'
import type { AtlasEntityId, AtlasMemoryId, MemorySnapshot } from '../src/types.ts'

it('rejects each invalid period endpoint while allowing independently unbounded periods', () => {
  for (const value of [{ validFrom: Infinity }, { validUntil: NaN }, { validFrom: 4, validUntil: 4 },
    { validFrom: 5, validUntil: 3 }]) expect(validMemoryPeriod(value)).toBe(false)
  for (const value of [{}, { validFrom: 1 }, { validUntil: 2 }, { validFrom: null, validUntil: 2 },
    { validFrom: 1, validUntil: null }, { validFrom: 1, validUntil: 2 }]) expect(validMemoryPeriod(value)).toBe(true)
})

it('rejects method plans with non-JSON expected output before persistence', () => {
  const plan = { preparationId: 'prepare', instruction: '分类请求', purpose: '分类', steps: ['读取状态'], boundaries: [],
    task: '请求408', expectedJson: '{invalid' }
  expect(methodPlanSchema.safeParse(plan).success).toBe(false)
  expect(methodPlanSchema.parse({ ...plan, expectedJson: '{"category":"timeout"}' }).expectedJson).toContain('timeout')
})

it('removes stale derived attributes and releases merges whose source-only target disappeared', () => {
  const id = (value: string): AtlasEntityId => brandString<AtlasEntityId>(value)
  const memory = brandString<AtlasMemoryId>('removed-knowledge')
  const state: MemorySnapshot = { revision: 0, entries: [], controls: { capture: true, recall: true, sessions: {} },
    relations: [], entities: [
      { id: id('removed'), name: '', aliases: ['历史别名'], scope: { kind: 'personal' }, removed: true,
        evidence: [{ memoryId: memory, revision: 1, name: true, aliases: [] }] },
      { id: id('legacy'), name: '旧手动实体', aliases: [], scope: { kind: 'personal' } },
      { id: id('source-only'), name: '仅来源实体', aliases: [], scope: { kind: 'personal' }, evidence: [], independent: { name: false, aliases: [] } },
      { id: id('survivor'), name: '独立实体', aliases: [], scope: { kind: 'personal' }, mergedInto: id('source-only') },
      { id: id('protected'), name: '另一个独立实体', aliases: ['手动别名'], type: 'project', description: '手动描述',
        scope: { kind: 'personal' }, evidence: [], independent: { name: true, aliases: ['手动别名'], type: 'project', description: '手动描述' } },
    ] }
  invalidateMemoryDependencies(state, memory)
  expect(state.entities.map(entity => entity.id)).toEqual([id('removed'), id('legacy'), id('survivor'), id('protected')])
  expect(state.entities.find(entity => entity.id === id('survivor'))).toMatchObject({ revision: 2 })
  expect(state.entities.find(entity => entity.id === id('survivor'))).not.toHaveProperty('mergedInto')
  expect(state.entities.find(entity => entity.id === id('protected'))).toMatchObject({ aliases: ['手动别名'],
    type: 'project', description: '手动描述' })
})
