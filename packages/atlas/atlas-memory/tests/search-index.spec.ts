/** 独立 SQLite 的所有权、迁移、事务回滚与表示绑定使用真实文件验证。 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ForeignMemoryIndexError, MemorySearchIndex } from '../src/search-index.ts'
import type { AtlasMemoryId, MemoryEntry, MemorySnapshot } from '../src/types.ts'

const roots: string[] = []; const indexes: MemorySearchIndex[] = []
afterEach(async () => {
  for (const index of indexes.splice(0)) index.close()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})
async function file(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'atlas-search-index-')); roots.push(root); return join(root, 'index.sqlite')
}
function index(path: string): MemorySearchIndex { const value = new MemorySearchIndex(path); indexes.push(value); return value }
function sql(path: string, operation: (database: DatabaseSync) => void): void {
  const database = new DatabaseSync(path); try { operation(database) } finally { database.close() }
}
function entry(id = 'memory'): MemoryEntry {
  return { id: brandString<AtlasMemoryId>(id), kind: 'fact', title: '周报', text: '周报在周四提交',
    source: { text: '固定合成来源', label: '合成样本' }, scope: { kind: 'personal' }, revision: 1, version: 'v1',
    status: 'confirmed', enabled: true, entities: [], history: [], validations: [], reusedSessions: [], createdAt: 1, updatedAt: 1 }
}
function state(entries = [entry()]): MemorySnapshot {
  return { revision: 1, entries, entities: [], relations: [], controls: { recall: true, capture: true, sessions: {} } }
}

it('requires an absolute cache location and propagates an unusable parent path without acquiring a database', async () => {
  expect(() => index('relative.sqlite')).toThrow('absolute')
  const path = await file(); await writeFile(path, 'regular file')
  expect(() => index(join(path, 'child.sqlite'))).toThrow()
  expect(() => index(join(dirname(path), 'x'.repeat(1024)))).toThrow()
})

it.each(['unmarked', 'unknown-table', 'future'] as const)('leaves a %s database byte-for-byte untouched', async (variant) => {
  const path = await file()
  if (variant !== 'unmarked') index(path).close()
  sql(path, (database) => {
    if (variant === 'future') {
      const row = database.prepare('PRAGMA user_version').get()
      const version = Number(row?.user_version)
      database.exec(`PRAGMA user_version=${version + 1}`)
    } else database.exec('CREATE TABLE private_data(value TEXT); INSERT INTO private_data VALUES(\'untouched\')')
  })
  const before = await readFile(path)
  expect(() => index(path)).toThrow(ForeignMemoryIndexError)
  expect(await readFile(path)).toEqual(before)
})

it('migrates owned v1 vectors and binds unchanged content to a new version without retaining old bindings', async () => {
  const path = await file(); index(path).close()
  sql(path, (database) => { database.exec(`DROP TABLE memory_vectors;
    CREATE TABLE memory_vectors(model_key TEXT NOT NULL,memory_id TEXT NOT NULL,version TEXT NOT NULL,
      dimensions INTEGER NOT NULL,data BLOB NOT NULL,PRIMARY KEY(model_key,memory_id,version,dimensions)) STRICT;
    INSERT INTO memory_vectors VALUES('model','memory','v1',2,X'0000803f00000000'); PRAGMA user_version=1;`) })
  const value = index(path); const id = entry().id
  expect(value.read('model', id, 'v1')).toEqual({ dimensions: 2, vector: [1, 0] })
  expect(value.readRepresentation('model', id, 'body')).toBeUndefined()
  value.write('model', id, 'metadata-v2', [1, 0], 'body')
  expect(value.read('model', id, 'v1')).toBeUndefined()
  expect(value.readRepresentation('model', id, 'body')).toEqual({ dimensions: 2, vector: [1, 0] })
  value.close()
  const reopened = index(path)
  expect(reopened.read('model', id, 'metadata-v2')).toEqual({ dimensions: 2, vector: [1, 0] })
  sql(path, (database) => { expect(database.prepare('PRAGMA user_version').get()?.user_version).toBe(2) })
})

it('keeps content-bound vectors across metadata reconciliation and deletes every binding when its ID is forgotten', async () => {
  const path = await file(); const value = index(path); const original = entry(); const initial = state([original])
  value.reconcile(initial, new Map()); value.reconcile(initial, new Map())
  value.write('current-model', original.id, original.version, [3, 4], 'same-body')
  value.write('legacy-model', original.id, original.version, [1, 0])
  const changed = state([{ ...original, version: 'metadata-v2' }])
  value.reconcile(changed, new Map(), true)
  expect(value.read('legacy-model', original.id, 'v1')).toBeUndefined()
  expect(value.readRepresentation('current-model', original.id, 'same-body')).toMatchObject({ dimensions: 2 })
  value.prune((_id, version, representation) => version === 'metadata-v2' || representation === 'same-body')
  expect(value.count()).toBe(1); expect(value.count('current-model')).toBe(1)
  value.reconcile(state([{ ...changed.entries[0]!, status: 'forgotten' }]), new Map())
  expect(value.count()).toBe(0); expect(value.size).toBe(0)
})

it('rolls back a failed FTS update and preserves the previous committed search result', async () => {
  const path = await file(); const value = index(path); const original = entry(); value.reconcile(state([original]), new Map())
  sql(path, (database) => { database.exec(`CREATE TRIGGER reject_document BEFORE INSERT ON memory_documents
    BEGIN SELECT RAISE(ABORT,'synthetic write failure'); END;`) })
  expect(() => { value.reconcile({ ...state([original]), revision: 2 }, new Map()) }).not.toThrow()
  const changed = { ...original, version: 'v2', text: '周报改到周五提交' }
  expect(() => { value.reconcile(state([changed]), new Map()) }).toThrow('synthetic write failure')
  expect(value.lexical([original], '周四', 5)).toMatchObject([{ id: original.id, version: 'v1' }])
  expect(value.lexical([changed], '周五', 5)).toEqual([])
  expect(value.size).toBe(1)
  sql(path, (database) => { database.exec('DROP TRIGGER reject_document') })
  value.reconcile(state([changed]), new Map())
  expect(value.lexical([changed], '周五', 5)).toMatchObject([{ id: original.id, version: 'v2' }])
})

it.each(['length', 'zero', 'infinite', 'dimensions'] as const)('rejects a durable vector with invalid %s', async (fault) => {
  const path = await file(); const value = index(path); const id = entry().id
  value.write('model', id, 'v1', [1, 0], 'body')
  sql(path, (database) => {
    if (fault === 'length') database.exec("UPDATE memory_vectors SET data=X'0000803f'")
    if (fault === 'zero') database.exec('UPDATE memory_vectors SET data=zeroblob(8)')
    if (fault === 'infinite') database.exec("UPDATE memory_vectors SET data=X'0000807f00000000'")
    if (fault === 'dimensions') database.exec('UPDATE memory_vectors SET dimensions=0')
  })
  expect(() => value.read('model', id, 'v1')).toThrow()
})

it('closes a malformed owned database during construction and remains removable', async () => {
  const path = await file(); index(path).close()
  sql(path, (database) => { database.exec(`DROP TABLE memory_documents;
    CREATE TABLE memory_documents(id TEXT,version TEXT,fingerprint BLOB);
    INSERT INTO memory_documents VALUES('bad','v1',X'01');`) })
  expect(() => index(path)).toThrow()
  await rm(path)
})

it('returns empty literal queries, prunes selected bindings, clears vectors and rejects reconciliation after close', async () => {
  const value = index(':memory:'); const original = entry(); value.reconcile(state([original]), new Map())
  expect(value.lexical([original], '', 5)).toEqual([]); expect(value.lexical([], '周报', 5)).toEqual([])
  value.write('model', original.id, 'v1', [1, 0]); value.write('another-model', original.id, 'v1', [0, 1])
  value.prune(() => true); expect(value.count()).toBe(2)
  value.clear(); expect(value.count()).toBe(0)
  value.close(); value.close()
  expect(() => { value.reconcile(state([original]), new Map()) }).toThrow('closed')
})
