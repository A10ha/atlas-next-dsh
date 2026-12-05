/** 恢复点切换及启动失败回退使用真实文件目录。 @module */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { captureFiles, checksum, type Snapshot } from '../src/snapshot.ts'
import { pendingPath, prepareRecovery, stageRestore } from '../src/restore.ts'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'atlas-restore-point-')); roots.push(home)
  const profileDir = join(home, 'profiles', 'atlas'); mkdirSync(profileDir, { recursive: true })
  const patch = join(profileDir, 'cordis.patch.yml'); writeFileSync(patch, '[]')
  mkdirSync(join(home, 'storages'))
  writeFileSync(join(home, 'storages', 'notes.json'), 'original')
  writeFileSync(join(home, '.credentials.yaml'), 'SECRET_STAYS_LOCAL')
  const snapshot: Snapshot = { format: 'atlas-next-snapshot', version: 1, appVersion: 'test', createdAt: 0, files: captureFiles(home, 10000), settings: [], secretsOmitted: [] }
  snapshot.files[0]!.data = Buffer.from('backup').toString('base64')
  snapshot.files[0]!.digest = checksum('backup')
  return { home, patch, snapshot, options: { home, profileDir, profileName: 'atlas' } }
}

it('prepares without changing live data, switches at startup, and retains original files after commit', async () => {
  const { home, patch, snapshot, options } = fixture()
  await stageRestore(home, patch, snapshot, [{ id: 'model', config: { model: 'saved' } }])
  expect(readFileSync(join(home, 'storages', 'notes.json'), 'utf8')).toBe('original')
  const transaction = await prepareRecovery(options)
  expect(readFileSync(join(home, 'storages', 'notes.json'), 'utf8')).toBe('backup')
  expect(readFileSync(join(home, '.credentials.yaml'), 'utf8')).toBe('SECRET_STAYS_LOCAL')
  expect(JSON.parse(readFileSync(patch, 'utf8'))).toEqual([{ id: 'model', config: { model: 'saved' } }])
  await transaction!.commit()
  expect(existsSync(pendingPath(home))).toBe(false)
  const id = readdirSync(join(home, 'recovery', 'restores'))[0]!
  expect(readFileSync(join(home, 'recovery', 'restores', id, 'previous', 'storages', 'notes.json'), 'utf8')).toBe('original')
})

it('rolls back all data and settings after failed startup and removes the pending retry', async () => {
  const { home, patch, snapshot, options } = fixture()
  await stageRestore(home, patch, snapshot, [])
  const transaction = await prepareRecovery(options)
  await transaction!.rollback()
  expect(readFileSync(join(home, 'storages', 'notes.json'), 'utf8')).toBe('original')
  expect(readFileSync(patch, 'utf8')).toBe('[]')
  expect(existsSync(join(home, 'sessions'))).toBe(false)
  expect(existsSync(pendingPath(home))).toBe(false)
  expect(await prepareRecovery(options)).toBeUndefined()
})

it('rejects an Atlas plugin backup before staging a full application restore', async () => {
  const { home, patch, snapshot } = fixture()
  await expect(stageRestore(home, patch, { ...snapshot, format: 'atlas-next-plugin-snapshot' }, []))
    .rejects.toThrow('full application snapshot')
  expect(existsSync(pendingPath(home))).toBe(false)
  expect(readFileSync(join(home, 'storages', 'notes.json'), 'utf8')).toBe('original')
})

it('does not consume another profile’s restore request and resumes an interrupted switch', async () => {
  const { home, patch, snapshot, options } = fixture()
  await stageRestore(home, patch, snapshot, [])
  mkdirSync(join(home, 'profiles', 'other'))
  expect(await prepareRecovery({ ...options, profileDir: join(home, 'profiles', 'other'), profileName: 'other' })).toBeUndefined()
  await prepareRecovery(options)
  const resumed = await prepareRecovery(options)
  expect(readFileSync(join(home, 'storages', 'notes.json'), 'utf8')).toBe('backup')
  await resumed!.rollback()
  expect(readFileSync(join(home, 'storages', 'notes.json'), 'utf8')).toBe('original')
})

it('rejects damaged staged bytes without replacing current data or retrying the failed restore', async () => {
  const { home, patch, snapshot, options } = fixture()
  await stageRestore(home, patch, snapshot, [])
  const id = readdirSync(join(home, 'recovery', 'restores'))[0]!
  writeFileSync(join(home, 'recovery', 'restores', id, 'next', 'storages', 'notes.json'), 'damaged')
  await expect(prepareRecovery(options)).rejects.toThrow('checksum')
  expect(readFileSync(join(home, 'storages', 'notes.json'), 'utf8')).toBe('original')
  expect(existsSync(pendingPath(home))).toBe(false)
  expect(await prepareRecovery(options)).toBeUndefined()
})

it('cleans incomplete staging when the filesystem cannot create an archive path', async () => {
  const { home, patch, snapshot } = fixture()
  const data = 'a managed file'
  snapshot.files.push({ path: `managed-skills/${'a'.repeat(300)}/SKILL.md`, data: Buffer.from(data).toString('base64'), digest: checksum(data) })
  await expect(stageRestore(home, patch, snapshot, [])).rejects.toThrow()
  expect(readFileSync(join(home, 'storages', 'notes.json'), 'utf8')).toBe('original')
  expect(existsSync(pendingPath(home))).toBe(false)
  expect(readdirSync(join(home, 'recovery', 'restores'))).toEqual([])
})
