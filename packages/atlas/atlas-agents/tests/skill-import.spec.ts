/** 技能导入只写入每次独立暂存目录，异常和释放均清除内容。 @module */
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { expect, it, onTestFinished } from 'vitest'
import { stageSkillImport } from '../src/skill-import.ts'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'atlas-skill-import-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const managed = join(root, 'managed')
  await mkdir(managed)
  return { root, managed }
}

it('stages a folder with assets without publishing it or executing scripts', async () => {
  const h = await fixture()
  const source = join(h.root, 'source')
  await mkdir(join(source, 'assets'), { recursive: true })
  await writeFile(join(source, 'SKILL.md'), '# Instructions')
  await writeFile(join(source, 'assets', 'example.txt'), 'Example')
  await writeFile(join(source, 'setup.js'), 'throw new Error("Do not execute imported code")')
  const staged = await stageSkillImport(source, h.managed, 1024)
  onTestFinished(staged.dispose)

  expect(await readFile(join(staged.directory, 'SKILL.md'), 'utf8')).toBe('# Instructions')
  expect(await readFile(join(staged.directory, 'assets', 'example.txt'), 'utf8')).toBe('Example')
  const temporary = (await readdir(h.managed))[0]
  expect(temporary).toMatch(/^\.import-/u)
  expect(await readdir(join(h.managed, temporary ?? ''))).toEqual(['content'])
  await staged.dispose()
  await staged.dispose()
  expect(await readdir(h.managed)).toEqual([])
  expect(await readFile(join(source, 'SKILL.md'), 'utf8')).toBe('# Instructions')
})

it.each([false, true])('accepts a ZIP with one skill root (top-level folder: %s)', async (wrapped) => {
  const h = await fixture()
  const archive = join(h.root, 'skill.zip')
  const prefix = wrapped ? 'my-skill/' : ''
  await writeFile(archive, zipSync({
    [`${prefix}SKILL.md`]: strToU8('# Skill'),
    [`${prefix}assets/file.txt`]: strToU8('Asset'),
  }))
  const staged = await stageSkillImport(archive, h.managed, 1024)
  onTestFinished(staged.dispose)
  expect(await readFile(join(staged.directory, 'assets/file.txt'), 'utf8')).toBe('Asset')
  await staged.dispose()
  expect(await readdir(h.managed)).toEqual([])
})

it.each(['../escaped.txt', '/escaped.txt', 'C:/escaped.txt'])('rejects ZIP traversal %s and cleans up', async (path) => {
  const h = await fixture()
  const archive = join(h.root, 'traversal.zip')
  await writeFile(archive, zipSync({ 'SKILL.md': strToU8('# Skill'), [path]: strToU8('Escape') }))

  await expect(stageSkillImport(archive, h.managed, 1024)).rejects.toThrow()
  expect(await readdir(h.managed)).toEqual([])
  expect(await readdir(h.root)).toEqual(expect.not.arrayContaining(['escaped.txt']))
})

it('rejects ZIP symbolic links and cleans up', async () => {
  const h = await fixture()
  const archive = join(h.root, 'link.zip')
  await writeFile(archive, zipSync({
    'SKILL.md': strToU8('# Skill'),
    link: [strToU8('SKILL.md'), { os: 3, attrs: 0o120777 * 65536 }],
  }))

  await expect(stageSkillImport(archive, h.managed, 1024)).rejects.toThrow(/symbolic links/u)
  expect(await readdir(h.managed)).toEqual([])
})

// Windows 的本地符号链接创建需要开发者模式或管理员权限；ZIP 链接拒绝在所有平台验证。
it.skipIf(process.platform === 'win32')('rejects folder symbolic links and cleans up', async () => {
  const h = await fixture()
  const source = join(h.root, 'source')
  await mkdir(source)
  await writeFile(join(source, 'SKILL.md'), '# Skill')
  await symlink(join(source, 'SKILL.md'), join(source, 'linked'))

  await expect(stageSkillImport(source, h.managed, 1024)).rejects.toThrow(/symbolic links/u)
  expect(await readdir(h.managed)).toEqual([])
})

it.each(['folder', 'zip'])('enforces cumulative expanded bytes for %s and cleans up', async (kind) => {
  const h = await fixture()
  let source: string
  if (kind === 'folder') {
    source = join(h.root, 'source')
    await mkdir(source)
    await writeFile(join(source, 'SKILL.md'), '12345')
    await writeFile(join(source, 'asset'), '67890')
  } else {
    source = join(h.root, 'large.zip')
    await writeFile(source, zipSync({ 'SKILL.md': strToU8('12345'), asset: strToU8('67890') }))
  }

  await expect(stageSkillImport(source, h.managed, 9)).rejects.toThrow(/byte limit/u)
  expect(await readdir(h.managed)).toEqual([])
})

it('rejects a package without a single skill root and cleans up', async () => {
  const h = await fixture()
  const archive = join(h.root, 'empty.zip')
  await writeFile(archive, zipSync({ 'README.md': strToU8('Not a skill') }))

  await expect(stageSkillImport(archive, h.managed, 1024)).rejects.toThrow(/contain SKILL.md/u)
  expect(await readdir(h.managed)).toEqual([])
})

it('normalizes archive directory permissions so staged content can be read and cleaned up', async () => {
  const h = await fixture()
  const archive = join(h.root, 'permissions.zip')
  await writeFile(archive, zipSync({
    'private/': [new Uint8Array(), { os: 3, attrs: 0o040000 * 65536 }],
    'private/SKILL.md': strToU8('# Skill'),
  }))
  const staged = await stageSkillImport(archive, h.managed, 1024)
  onTestFinished(staged.dispose)

  expect(await readFile(join(staged.directory, 'SKILL.md'), 'utf8')).toBe('# Skill')
  await staged.dispose()
  expect(await readdir(h.managed)).toEqual([])
})
