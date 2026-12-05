/** 持久解码与备份预检拒绝重复身份，保留同名独立实体。 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { AtlasMemoryService } from '../src/index.ts'
import { createSchema, editSchema, snapshotSchema } from '../src/schema.ts'
import type { AtlasEntityId, AtlasMemoryId, MemorySnapshot } from '../src/types.ts'

const contexts: Context[] = []
afterEach(async () => { await Promise.all(contexts.splice(0).map(context => context.fiber.dispose())) })
function snapshot(): MemorySnapshot {
  const scope = { kind: 'personal' } as const
  return { revision: 1, entries: [{ id: brandString<AtlasMemoryId>('memory'), kind: 'fact', scope,
    title: '职责', text: '陈敏负责项目', source: { text: '陈敏负责项目', label: '来源' }, revision: 1, version: 'v1',
    status: 'confirmed', enabled: true, entities: [], validations: [], history: [], reusedSessions: [], createdAt: 1, updatedAt: 1 }],
  entities: [{ id: brandString<AtlasEntityId>('entity'), name: '陈敏', aliases: [], scope }], relations: [],
  controls: { recall: true, capture: true, sessions: {} } }
}
function service(): AtlasMemoryService {
  const context = new Context(); contexts.push(context)
  return new AtlasMemoryService(context, { maxRecallEntries: 16, maxRecallChars: 8000, validationTimeoutMs: 1000 })
}

describe('持久身份唯一性', () => {
  it('rejects duplicate entry IDs even when one copy is a forgotten tombstone', () => {
    const state = snapshot()
    state.entries.push({ ...structuredClone(state.entries[0]!), status: 'forgotten', title: '', text: '' })
    const parsed = snapshotSchema.safeParse(state)
    expect(parsed.success).toBe(false)
    if (!parsed.success) expect(parsed.error.issues).toContainEqual(expect.objectContaining({ path: ['entries'] }))
  })

  it('rejects duplicate entity IDs across scopes while accepting same-name objects with distinct IDs', () => {
    const state = snapshot()
    state.entities.push({ ...structuredClone(state.entities[0]!), scope: { kind: 'project', key: '/synthetic/project' } })
    expect(snapshotSchema.safeParse(state).success).toBe(false)
    state.entities[1]!.id = brandString<AtlasEntityId>('second-entity')
    expect(snapshotSchema.safeParse(state).success).toBe(true)
  })

  it.each([1, 2])('rejects duplicate entry and entity identities before importing backup version %s', (version) => {
    const memory = service()
    for (const duplicate of ['entries', 'entities'] as const) {
      const state = snapshot()
      if (duplicate === 'entries') state.entries.push(structuredClone(state.entries[0]!))
      else state.entities.push(structuredClone(state.entities[0]!))
      expect(() => { memory.validateBackup(JSON.stringify({ format: 'atlas-memory', version, state })) }).toThrow('identities must be unique')
    }
    expect(() => { memory.validateBackup(JSON.stringify({ format: 'atlas-memory', version, state: snapshot() })) }).not.toThrow()
  })

  it.each([NaN, Infinity, -Infinity])('rejects non-finite validity endpoints %s in durable history and write requests', (value) => {
    for (const field of ['validFrom', 'validUntil'] as const) {
      const state = snapshot(); const entry = state.entries[0]!
      entry[field] = value
      expect(snapshotSchema.safeParse(state).success).toBe(false)
      delete entry.validFrom; delete entry.validUntil
      entry.history.push({ revision: 1, text: '旧知识', source: entry.source, at: 1, [field]: value })
      expect(snapshotSchema.safeParse(state).success).toBe(false)
      expect(createSchema.safeParse({ kind: 'fact', scope: entry.scope, title: entry.title, text: entry.text,
        source: entry.source, candidate: false, [field]: value }).success).toBe(false)
      expect(editSchema.safeParse({ id: entry.id, ifVersion: entry.version, action: 'revise', [field]: value }).success).toBe(false)
    }
  })
})
