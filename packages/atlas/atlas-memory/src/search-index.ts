/** SQLite 全文与向量派生索引；不保存独立的知识生效状态。 @module */
import { createHash } from 'node:crypto'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { memoryFtsQuery, memorySearchText } from './relevance.ts'
import type { AtlasMemoryId, MemoryEntry, MemorySnapshot } from './types.ts'
import type { MemoryCachedVector, MemoryVectorCache } from './retrieval-types.ts'

const APPLICATION_ID = 0x41544d49
const SCHEMA_VERSION = 2
const tables = new Set(['memory_state', 'memory_documents', 'memory_fts', 'memory_fts_data', 'memory_fts_idx',
  'memory_fts_content', 'memory_fts_docsize', 'memory_fts_config', 'memory_vectors'])
const indexedRow = z.object({ id: z.string(), fingerprint: z.string() })
const vectorRow = z.object({ dimensions: z.number().int().min(1).max(65536), data: z.instanceof(Uint8Array) })

/** 拒绝把外来数据库当成可重建缓存。 */
export class ForeignMemoryIndexError extends Error {}

/** 字面词项排名返回的当前记录标识及版本。 */
export interface MemoryLexicalHit { id: AtlasMemoryId; version: string; score: number }

function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') {
    if (!isAbsolute(path)) throw new Error('Atlas memory index path must be absolute')
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    try { closeSync(openSync(path, 'wx', 0o600)) }
    catch (error) { if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error }
  }
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(path)
  try {
    const identity = z.object({ application_id: z.number() }).parse(db.prepare('PRAGMA application_id').get()).application_id
    const version = z.object({ user_version: z.number() }).parse(db.prepare('PRAGMA user_version').get()).user_version
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'").all()
      .map(row => z.object({ name: z.string() }).parse(row).name)
    if (identity !== 0 && identity !== APPLICATION_ID || identity === 0 && names.length > 0 ||
      names.some(name => !tables.has(name))) throw new ForeignMemoryIndexError('Atlas memory index belongs to another database')
    if (identity === APPLICATION_ID && version > SCHEMA_VERSION) throw new ForeignMemoryIndexError('Atlas memory index uses a newer schema')
    db.exec(`PRAGMA application_id=${APPLICATION_ID}`)
    db.exec('PRAGMA journal_mode=WAL')
    db.exec(`CREATE TABLE IF NOT EXISTS memory_state (singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL) STRICT;
      INSERT OR IGNORE INTO memory_state VALUES(1,0);
      CREATE TABLE IF NOT EXISTS memory_documents (id TEXT PRIMARY KEY,version TEXT NOT NULL,fingerprint TEXT NOT NULL) STRICT;
      CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(memory_id UNINDEXED,version UNINDEXED,title,body,source,names,tokenize='unicode61');
      CREATE TABLE IF NOT EXISTS memory_vectors (model_key TEXT NOT NULL,memory_id TEXT NOT NULL,version TEXT NOT NULL,
        dimensions INTEGER NOT NULL,data BLOB NOT NULL,representation TEXT,PRIMARY KEY(model_key,memory_id,version,dimensions)) STRICT;
      CREATE TEMP TABLE memory_allowed (id TEXT PRIMARY KEY,version TEXT NOT NULL) STRICT;
      PRAGMA user_version=${SCHEMA_VERSION};`)
    const columns = db.prepare('PRAGMA table_info(memory_vectors)').all().map(row => z.object({ name: z.string() }).parse(row).name)
    if (!columns.includes('representation')) db.exec('ALTER TABLE memory_vectors ADD COLUMN representation TEXT')
    return db
  } catch (error) { db.close(); throw error }
}

function transaction<T>(db: DatabaseSync, operation: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = operation()
    db.exec('COMMIT')
    return result
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

/** 独立数据库拥有者；调用方负责在知识提交后协调失败与降级。 */
export class MemorySearchIndex implements MemoryVectorCache {
  private readonly db: DatabaseSync
  private readonly fingerprints = new Map<string, string>()
  private lastSnapshot: MemorySnapshot | undefined
  private closed = false
  /** 创建或打开专用缓存；外来数据库不改写。
   * @param path 绝对文件路径或明确的内存索引。
   */
  constructor(path: string) {
    this.db = openDatabase(path)
    try {
      for (const row of this.db.prepare('SELECT id,fingerprint FROM memory_documents').all()) {
        const parsed = indexedRow.parse(row); this.fingerprints.set(parsed.id, parsed.fingerprint)
      }
    } catch (error) { this.db.close(); throw error }
  }
  /** 同步本地词项，不发模型请求；重建只清理本索引的全文数据。
   * @param snapshot 当前权威快照。
   * @param names 每条记录当前可展示的实体名称与别名。
   * @param rebuild 提供 true 时重建全文与记录元数据；省略时按版本表示增量更新。
   */
  reconcile(snapshot: MemorySnapshot, names: ReadonlyMap<AtlasMemoryId, string>, rebuild = false): void {
    if (this.closed) throw new Error('Atlas memory index is closed')
    if (!rebuild && this.lastSnapshot === snapshot) return
    const next = new Map<string, string>()
    transaction(this.db, () => {
      if (rebuild) this.db.exec('DELETE FROM memory_fts; DELETE FROM memory_documents;')
      const removeFts = this.db.prepare('DELETE FROM memory_fts WHERE memory_id=?')
      const removeDocument = this.db.prepare('DELETE FROM memory_documents WHERE id=?')
      const removeVectors = this.db.prepare('DELETE FROM memory_vectors WHERE memory_id=? AND version<>? AND representation IS NULL')
      const insertFts = this.db.prepare('INSERT INTO memory_fts(memory_id,version,title,body,source,names) VALUES(?,?,?,?,?,?)')
      const insertDocument = this.db.prepare('INSERT INTO memory_documents VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,fingerprint=excluded.fingerprint')
      for (const entry of snapshot.entries) {
        if (entry.status === 'forgotten') continue
        const entityNames = names.get(entry.id) ?? ''
        const fingerprint = createHash('sha256').update(JSON.stringify([entry.version, entry.title, entry.text, entry.source.text, entityNames])).digest('hex')
        next.set(entry.id, fingerprint)
        if (!rebuild && this.fingerprints.get(entry.id) === fingerprint) continue
        removeFts.run(entry.id)
        insertFts.run(entry.id, entry.version, memorySearchText(entry.title), memorySearchText(entry.text),
          memorySearchText(entry.source.text), memorySearchText(entityNames))
        insertDocument.run(entry.id, entry.version, fingerprint)
        removeVectors.run(entry.id, entry.version)
      }
      for (const id of this.fingerprints.keys()) if (!next.has(id)) {
        removeFts.run(id); removeDocument.run(id)
        this.db.prepare('DELETE FROM memory_vectors WHERE memory_id=?').run(id)
      }
      this.db.prepare('UPDATE memory_state SET revision=? WHERE singleton=1').run(snapshot.revision)
    })
    this.fingerprints.clear(); for (const [id, fingerprint] of next) this.fingerprints.set(id, fingerprint)
    this.lastSnapshot = snapshot
  }
  /** 在 LIMIT 前连接本次允许的准确版本，不先取全库前 K 再过滤。
   * @param entries Host 已获准且经当前版本核对的记录。
   * @param query 字面检索文本。
   * @param limit 返回数量上限。
   * @returns BM25 降序的记录引用。
   */
  lexical(entries: readonly MemoryEntry[], query: string, limit: number): MemoryLexicalHit[] {
    const match = memoryFtsQuery(query)
    if (match === null || entries.length === 0) return []
    transaction(this.db, () => {
      this.db.exec('DELETE FROM memory_allowed')
      const insert = this.db.prepare('INSERT OR IGNORE INTO memory_allowed VALUES(?,?)')
      for (const entry of entries) insert.run(entry.id, entry.version)
    })
    const parsed = z.object({ id: z.string().transform(value => value as AtlasMemoryId), version: z.string(), score: z.number() })
    return this.db.prepare(`SELECT memory_fts.memory_id AS id,memory_fts.version AS version,
      -bm25(memory_fts,0,0,3,1,0.3,2) AS score FROM memory_fts
      JOIN memory_allowed a ON a.id=memory_fts.memory_id AND a.version=memory_fts.version
      WHERE memory_fts MATCH ? ORDER BY bm25(memory_fts,0,0,3,1,0.3,2),memory_fts.memory_id LIMIT ?`).all(match, limit)
      .map(row => parsed.parse(row))
  }
  /** 获取匹配配置及知识版本的已保存向量。
   * @param key 不含秘密的模型表示指纹。
   * @param id 知识标识。
   * @param version 当前知识版本。
   * @returns 未命中为 undefined；损坏数据抛出供拥有者隔离。
   */
  read(key: string, id: AtlasMemoryId, version: string): MemoryCachedVector | undefined {
    const value = this.db.prepare('SELECT dimensions,data FROM memory_vectors WHERE model_key=? AND memory_id=? AND version=? ORDER BY dimensions LIMIT 1')
      .get(key, id, version)
    return this.vector(value)
  }
  /** 读取同一身份仍相同的实际表示，调用方另行核对当前版本及许可。
   * @param key 非秘密模型表示键。
   * @param id 当前记录身份。
   * @param representation 范围及截断正文的当前指纹。
   * @returns 可复用向量；没有匹配表示时为空。
   */
  readRepresentation(key: string, id: AtlasMemoryId, representation: string): MemoryCachedVector | undefined {
    return this.vector(this.db.prepare('SELECT dimensions,data FROM memory_vectors WHERE model_key=? AND memory_id=? AND representation=? ORDER BY version DESC LIMIT 1')
      .get(key, id, representation))
  }
  private vector(value: unknown): MemoryCachedVector | undefined {
    if (value === undefined) return undefined
    const row = vectorRow.parse(value)
    if (row.data.byteLength !== row.dimensions * 4) throw new Error('Invalid Atlas memory vector length')
    const data = new DataView(row.data.buffer, row.data.byteOffset, row.data.byteLength)
    const vector = Array.from({ length: row.dimensions }, (_, index) => data.getFloat32(index * 4, true))
    const norm = Math.hypot(...vector)
    if (!Number.isFinite(norm) || norm === 0) throw new Error('Invalid Atlas memory vector')
    return { dimensions: row.dimensions, vector: vector.map(value => value / norm) }
  }
  /** 保存已验证的单位向量，不保存查询原文。
   * @param key 不含秘密的模型表示指纹。
   * @param id 知识标识。
   * @param version 已核对版本。
   * @param vector 已验证向量。
   * @param representation 实际编码内容指纹；省略时为仅能按版本读取的旧缓存。
   */
  write(key: string, id: AtlasMemoryId, version: string, vector: readonly number[], representation?: string): void {
    const bytes = new Uint8Array(vector.length * 4)
    const data = new DataView(bytes.buffer)
    for (const [index, value] of vector.entries()) data.setFloat32(index * 4, value, true)
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM memory_vectors WHERE model_key=? AND memory_id=?').run(key, id)
      this.db.prepare('INSERT INTO memory_vectors(model_key,memory_id,version,dimensions,data,representation) VALUES(?,?,?,?,?,?)')
        .run(key, id, version, vector.length, bytes, representation ?? null)
    })
  }
  /** 清理所有模型表示中已经失效的知识版本。
   * @param current 权威版本检查。
   */
  prune(current: (id: AtlasMemoryId, version: string, representation?: string) => boolean): void {
    const rowSchema = z.object({ memory_id: z.string().transform(value => value as AtlasMemoryId), version: z.string(),
      representation: z.string().nullable() })
    const remove = this.db.prepare('DELETE FROM memory_vectors WHERE memory_id=? AND version=?')
    for (const value of this.db.prepare('SELECT DISTINCT memory_id,version,representation FROM memory_vectors').all()) {
      const row = rowSchema.parse(value)
      if (!current(row.memory_id, row.version, row.representation ?? undefined)) remove.run(row.memory_id, row.version)
    }
  }
  /** 核对覆盖时只读取元数据，不加载向量正文。 @param key 模型表示键。 @returns 当前模型的逐条缓存标识。 */
  inventory(key: string): Map<string, { version: string; representation: string | null; dimensions: number }> {
    const rows = this.db.prepare('SELECT memory_id,version,representation,dimensions FROM memory_vectors WHERE model_key=? AND length(data)=dimensions*4').all(key)
    const schema = z.object({ memory_id: z.string(), version: z.string(), representation: z.string().nullable(),
      dimensions: z.number().int().positive() })
    return new Map(rows.map((row) => { const item = schema.parse(row); return [item.memory_id, item] }))
  }
  /** 读取缓存行数，不触发计算。
   * @param key 指定表示时只计此表示；省略时计全部表示。
   * @returns 已保存向量数。
   */
  count(key?: string): number {
    const query = key === undefined ? this.db.prepare('SELECT COUNT(*) AS count FROM memory_vectors').get() :
      this.db.prepare('SELECT COUNT(*) AS count FROM memory_vectors WHERE model_key=?').get(key)
    return z.object({ count: z.number() }).parse(query).count
  }
  /** 清空可重建向量，不修改知识。 */
  clear(): void { this.db.exec('DELETE FROM memory_vectors') }
  /** 读取完整记录索引量。
   * @returns 已索引记录数。
   */
  get size(): number { return this.fingerprints.size }
  /** 关闭拥有的数据库；重复关闭不产生操作。 */
  close(): void { if (!this.closed) { this.closed = true; this.db.close() } }
}
