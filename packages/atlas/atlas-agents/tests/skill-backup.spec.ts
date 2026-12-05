/** 受管 Skill 归档的文件身份和字节上限。 */
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { parseSkillBackup, readSkillBackupFiles, stageSkillBackup } from '../src/skill-backup.ts'

const name = 'fixture-skill'
const document = JSON.stringify({ version: 1, skills: [{ name, enabled: false, executable: [{ path: 'scripts/check.sh', mode: 0o101 }] }] })
const file = (path: string, data = 'fixture') => ({ path: `managed-skills/${name}/${path}`, data: Buffer.from(data) })
const files = [file('SKILL.md'), file('scripts/check.sh')]

it('rejects paths that alias on common destination filesystems or contain file and directory conflicts', () => {
  for (const conflicting of [
    [file('Assets/one'), file('assets/two')],
    [file('\u00e9/one'), file('e\u0301/two')],
    [file('scripts')],
    [file('CON')],
    [file('.env.local')],
    [file('../escaped')],
  ]) {
    expect(() => { parseSkillBackup(document, [...files, ...conflicting], 1024) }).toThrow()
  }
  expect(() => { parseSkillBackup(document, files.slice(0, 1), 1024) }).toThrow('Missing backup Skill file')
  expect(() => { parseSkillBackup(document, files, 13) }).toThrow('size limit')
})

it('stages and reads binary data with ordinary executable bits', async () => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-backup-skill-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const binary = { ...file('assets/data'), data: Buffer.from([0, 255, 127, 200]) }
  const skills = parseSkillBackup(document, [...files, binary], 1024)
  const stage = await stageSkillBackup(root, skills)
  try {
    const restored = await readSkillBackupFiles(join(stage.directory, name), 1024)
    expect(restored.get('assets/data')?.data).toEqual(binary.data)
    if (process.platform !== 'win32') expect(restored.get('scripts/check.sh')?.mode).toBe(0o101)
  } finally { await stage.dispose() }
})

it.skipIf(process.platform === 'win32')('rejects linked files without reading the link target', async () => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-backup-linked-skill-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const managed = join(root, name)
  await mkdir(managed)
  await writeFile(join(root, 'external'), 'external')
  await symlink(join(root, 'external'), join(managed, 'SKILL.md'))
  await expect(readSkillBackupFiles(managed, 1024)).rejects.toThrow('requires ordinary files')
})
