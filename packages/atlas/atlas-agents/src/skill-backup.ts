/** 独立归档的受管 Skill 文件、执行位与目录准备。 @module */
import { constants } from 'node:fs'
import { chmod, lstat, mkdir, mkdtemp, open, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'

const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const archiveRoot = 'managed-skills/'
const metadata = z.object({
  version: z.literal(1),
  skills: z.array(z.object({ name: z.string().regex(skillName), enabled: z.boolean(),
    executable: z.array(z.object({
      path: z.string(),
      mode: z.number().int().refine(mode => mode > 0 && (mode & 0o111) === mode),
    }).strict()),
  }).strict()),
}).strict()

/** 归档根目录下的文件字节。 */
export interface SkillBackupFile {
  readonly path: string
  readonly data: Uint8Array
}

interface LocalFile extends SkillBackupFile { readonly mode: number }

/** 归档内的一份已验证的受管技能。 */
export interface SkillBackupPackage {
  readonly name: string
  readonly enabled: boolean
  readonly files: ReadonlyMap<string, LocalFile>
}

function safeRelativePath(path: string): boolean {
  return path.split('/').every(part => part.length > 0 && part !== '.' && part !== '..' &&
    !/[<>:"\\|?*\u0000-\u001f]|[. ]$/u.test(part) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(part) &&
    !/^(?:\.env(?:\.|$)|\.credentials|\.git$|node_modules$)/iu.test(part))
}

/**
 * 校验完整归档的文件归属、互斥路径和执行位。
 * @param document 版本化的技能清单。
 * @param files 已校验外层摘要的文件。
 * @param maximum 单个技能允许的文件总字节数。
 * @returns 以技能和相对文件路径分组的归档数据。
 */
export function parseSkillBackup(document: string, files: readonly SkillBackupFile[], maximum: number): SkillBackupPackage[] {
  const manifest = metadata.parse(JSON.parse(document))
  const packages = new Map<string, {
    enabled: boolean
    modes: Map<string, number>
    files: Map<string, LocalFile>
    paths: Map<string, string>
    bytes: number
  }>()
  for (const { name, enabled, executable } of manifest.skills) {
    if (!safeRelativePath(name) || packages.has(name)) throw new Error('Invalid or duplicate backup Skill name')
    const modes = new Map(executable.map(({ path, mode }) => [path, mode]))
    if (modes.size !== executable.length) throw new Error('Duplicate backup executable')
    packages.set(name, { enabled, modes, files: new Map(), paths: new Map(), bytes: 0 })
  }
  for (const file of files) {
    const tail = file.path.slice(archiveRoot.length)
    const name = tail.split('/', 1)[0] ?? ''
    const path = tail.slice(name.length + 1)
    const skill = packages.get(name)
    const key = path.normalize('NFC').toLowerCase()
    if (!file.path.startsWith(archiveRoot + name + '/') || skill === undefined || !safeRelativePath(path) || skill.paths.has(key)) {
      throw new Error('Invalid backup Skill file path')
    }
    skill.bytes += file.data.byteLength
    if (skill.bytes > maximum) throw new RangeError('Skill backup exceeds the package size limit')
    for (let end = path.length; end > 0; end = path.lastIndexOf('/', end - 1)) {
      const spelling = path.slice(0, end)
      const normalized = spelling.normalize('NFC').toLowerCase()
      const previous = skill.paths.get(normalized)
      if (previous !== undefined && previous !== spelling) throw new Error('Conflicting backup Skill path spelling')
      skill.paths.set(normalized, spelling)
    }
    skill.files.set(path, { path, data: file.data, mode: skill.modes.get(path) ?? 0 })
  }
  return [...packages].map(([name, skill]) => {
    if (!skill.files.has('SKILL.md') || [...skill.modes.keys()].some(path => !skill.files.has(path))) {
      throw new Error('Missing backup Skill file')
    }
    const filePaths = new Set([...skill.files.keys()].map(path => path.normalize('NFC').toLowerCase()))
    for (const path of filePaths) {
      for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
        if (filePaths.has(path.slice(0, slash))) throw new Error('Conflicting backup Skill file paths')
      }
    }
    return { name, enabled: skill.enabled, files: skill.files }
  })
}

/**
 * 读取单个受管技能包的原始字节及普通执行位。
 * @param directory 真实的受管技能目录。
 * @param maximum 允许读取的字节数。
 * @returns 相对路径稳定排序的普通文件。
 */
export async function readSkillBackupFiles(directory: string, maximum: number): Promise<Map<string, LocalFile>> {
  const files = new Map<string, LocalFile>()
  let remaining = maximum
  const visit = async (path: string): Promise<void> => {
    const full = join(directory, path)
    if (path !== '' && !safeRelativePath(path)) throw new Error('Unsafe Skill backup file path')
    const info = await lstat(full)
    if (info.isDirectory()) {
      for (const name of (await readdir(full)).sort()) await visit(path === '' ? name : path + '/' + name)
      return
    }
    if (!info.isFile()) throw new Error('Skill backup requires ordinary files')
    const handle = await open(full, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || stat.size > remaining) throw new RangeError('Skill backup exceeds the package size limit')
      const data = Buffer.alloc(stat.size)
      const { bytesRead } = await handle.read(data, 0, data.length, 0)
      const after = await handle.stat()
      if (bytesRead !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) {
        throw new Error('Skill file changed while backing up')
      }
      remaining -= data.length
      files.set(path, { path, data, mode: stat.mode & 0o111 })
    } finally { await handle.close() }
  }
  if (!(await lstat(directory)).isDirectory()) throw new Error('Skill backup requires a regular directory')
  await visit('')
  return files
}

/**
 * 在受管目录内暂存完整技能。清理仅删除本次拥有的暂存目录。
 * @param root 已初始化的受管目录。
 * @param skills 已验证的技能包。
 * @returns 暂存根目录和清理操作。
 */
export async function stageSkillBackup(root: string, skills: readonly SkillBackupPackage[]): Promise<{
  directory: string
  dispose: () => Promise<void>
}> {
  const directory = await mkdtemp(join(root, '.restore-'))
  const dispose = () => rm(directory, { recursive: true, force: true })
  try {
    for (const skill of skills) {
      for (const file of skill.files.values()) {
        const path = join(directory, skill.name, file.path)
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, file.data, { flag: 'wx', mode: 0o644 })
        if (file.mode !== 0 && process.platform !== 'win32') await chmod(path, 0o644 | file.mode)
      }
    }
    return { directory, dispose }
  } catch (error) {
    await dispose()
    throw error
  }
}
