/** 当前实例文件快照的输入校验和排除规则。 @module */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { captureFiles, checksum, parseSnapshot, summarize, type Snapshot } from '../src/snapshot.ts'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
function fixture(): { home: string; snapshot: Snapshot } {
  const home = mkdtempSync(join(tmpdir(), 'atlas-current-snapshot-')); roots.push(home)
  for (const path of ['sessions/one', 'storages', 'attachments/v1', 'managed-skills/research']) mkdirSync(join(home, path), { recursive: true })
  for (const path of ['sessions/one/session.v2.jsonl', 'storages/atlas_roles.json', 'attachments/v1/image.png', 'managed-skills/research/SKILL.md']) writeFileSync(join(home, path), `保存 ${path}`)
  writeFileSync(join(home, '.credentials.yaml'), 'SYNTHETIC_SECRET')
  writeFileSync(join(home, '.env'), 'SYNTHETIC_ENV')
  writeFileSync(join(home, 'storages', 'incomplete.tmp'), 'unfinished')
  const snapshot: Snapshot = { format: 'atlas-next-snapshot', version: 1, appVersion: 'test', createdAt: 12, files: captureFiles(home, 100000), settings: [], secretsOmitted: [] }
  return { home, snapshot }
}

it('captures current conversations, attachments, roles and managed resources while excluding credentials and temporary files', () => {
  const { home, snapshot } = fixture()
  expect(snapshot.files.map(file => file.path)).toEqual(['storages/atlas_roles.json', 'sessions/one/session.v2.jsonl', 'attachments/v1/image.png', 'managed-skills/research/SKILL.md'])
  const document = JSON.stringify(snapshot)
  expect(parseSnapshot(document, 100000)).toEqual(snapshot)
  for (const file of snapshot.files) expect(Buffer.from(file.data, 'base64')).toEqual(readFileSync(join(home, file.path)))
  expect(summarize(document, snapshot)).toMatchObject({ digest: checksum(document), sessions: 1, files: 4 })
})

it.each(['../outside', 'sessions/../outside', '/sessions/file', 'sessions\\file', 'storages/.credentials.yaml', 'managed-skills/a/node_modules/file', 'sessions/a:C', 'sessions//file'])(
  'refuses unsafe archive path %s before any write', (path) => {
    const { snapshot } = fixture(); snapshot.files[0]!.path = path
    expect(() => parseSnapshot(JSON.stringify(snapshot), 100000)).toThrow()
  },
)

it('refuses changed bytes, ambiguous paths, invalid base64 and unsupported historical packages', () => {
  const { snapshot } = fixture()
  const first = snapshot.files[0]!
  const duplicate = { ...snapshot, files: [first, { ...first, path: first.path.toUpperCase() }] }
  expect(() => parseSnapshot(JSON.stringify(duplicate), 100000)).toThrow()
  expect(() => parseSnapshot(JSON.stringify({ ...snapshot, files: [{ ...first, data: 'eA==' }] }), 100000)).toThrow('checksum')
  expect(() => parseSnapshot(JSON.stringify({ ...snapshot, files: [{ ...first, data: first.data + '\n' }] }), 100000)).toThrow()
  expect(() => parseSnapshot(JSON.stringify({ format: 'atlas-backup', version: 1 }), 100000)).toThrow()
  expect(() => parseSnapshot(JSON.stringify({ ...snapshot, version: 2 }), 100000)).toThrow()
})

it('enforces complete UTF-8 document and source byte limits', () => {
  const { home, snapshot } = fixture()
  const document = JSON.stringify(snapshot)
  expect(() => parseSnapshot(document, Buffer.byteLength(document))).not.toThrow()
  expect(() => parseSnapshot(document, Buffer.byteLength(document) - 1)).toThrow(RangeError)
  expect(() => captureFiles(home, 1)).toThrow(RangeError)
})

it('refuses file and directory collisions even with another sorted name between them', () => {
  const { snapshot } = fixture()
  const first = snapshot.files[0]!
  const files = ['storages/a', 'storages/a-', 'storages/a/child'].map(path => ({ ...first, path }))
  expect(() => parseSnapshot(JSON.stringify({ ...snapshot, files }), 100000)).toThrow('Conflicting')
})

// Windows 的文件符号链接创建需要额外系统权限；链接拒绝由 POSIX 测试验证。
it.skipIf(process.platform === 'win32')('never follows file symlinks into excluded data', () => {
  const { home } = fixture()
  symlinkSync(join(home, '.credentials.yaml'), join(home, 'managed-skills', 'secret-link'))
  expect(() => captureFiles(home, 100000)).toThrow('Linked')
})
