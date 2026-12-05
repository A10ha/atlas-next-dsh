/**
 * 将本地技能目录或 ZIP 解包到隔离暂存目录，供规范解析后发布。
 * @module
 */
import { constants } from 'node:fs'
import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep, win32 } from 'node:path'
import extract from 'extract-zip'

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`))
}

function addBytes(total: number, size: number, maxBytes: number): number {
  if (!Number.isSafeInteger(size) || size < 0 || size > maxBytes - total) {
    throw new Error(`Skill import exceeds the ${maxBytes} byte limit`)
  }
  return total + size
}

async function copyDirectory(source: string, destination: string, maxBytes: number): Promise<void> {
  let bytes = 0
  const copy = async (from: string, to: string): Promise<void> => {
    const info = await lstat(from)
    if (info.isSymbolicLink()) throw new Error(`Skill import cannot contain symbolic links: ${from}`)
    if (info.isDirectory()) {
      await mkdir(to)
      for (const name of await readdir(from)) await copy(join(from, name), join(to, name))
      return
    }
    if (!info.isFile()) throw new Error(`Skill import requires regular files: ${from}`)
    bytes = addBytes(bytes, info.size, maxBytes)
    await copyFile(from, to, constants.COPYFILE_EXCL)
  }
  await copy(source, destination)
}

async function inspectDirectory(root: string, maxBytes: number): Promise<void> {
  let bytes = 0
  const inspect = async (path: string): Promise<void> => {
    const info = await lstat(path)
    if (info.isSymbolicLink()) throw new Error(`Skill import cannot contain symbolic links: ${path}`)
    if (info.isDirectory()) {
      for (const name of await readdir(path)) await inspect(join(path, name))
      return
    }
    if (!info.isFile()) throw new Error(`Skill import requires regular files: ${path}`)
    bytes = addBytes(bytes, info.size, maxBytes)
  }
  await inspect(root)
}

async function skillDirectory(root: string): Promise<string> {
  const entries = await readdir(root, { withFileTypes: true })
  if (entries.some(entry => entry.name === 'SKILL.md' && entry.isFile())) return root
  const only = entries.length === 1 ? entries[0] : undefined
  if (only?.isDirectory()) {
    const child = join(root, only.name)
    const files = await readdir(child, { withFileTypes: true })
    if (files.some(entry => entry.name === 'SKILL.md' && entry.isFile())) return child
  }
  throw new Error('Skill import must contain SKILL.md at its root or in one top-level directory')
}

/**
 * 汇总已通过导入范围检查的暂存包，指纹覆盖文件相对路径、执行位和原始字节。
 * @param directory 暂存技能根目录。
 * @returns 排序后的文件清单及用于拒绝审阅后变化的指纹。
 */
export async function inspectSkillPackage(directory: string): Promise<{
  files: { path: string; size: number }[]
  fingerprint: string
}> {
  const files: { path: string; size: number }[] = []
  const hash = createHash('sha256')
  const inspect = async (path: string): Promise<void> => {
    const info = await lstat(path)
    if (info.isDirectory()) {
      for (const name of (await readdir(path)).sort()) await inspect(join(path, name))
      return
    }
    const content = await readFile(path)
    const name = relative(directory, path).split(sep).join('/')
    files.push({ path: name, size: content.byteLength })
    hash.update(JSON.stringify([name, info.mode & 0o111, content.byteLength])); hash.update(content)
  }
  await inspect(directory)
  return { files, fingerprint: hash.digest('hex') }
}

/**
 * 暂存技能包并检查链接、目录范围和累计文件大小；不执行脚本，也不发布或覆盖已有技能。
 * @param source 本地技能文件夹或 ZIP 文件路径。
 * @param root 隐藏临时目录的宿主目录，暂存内容保留在其下一层，避免被技能扫描器提前发现。
 * @param maxBytes 允许展开的累计文件字节数。
 * @returns 包含 SKILL.md 的目录及可重复调用的清理方法；失败会先清理暂存目录再拒绝。
 */
export async function stageSkillImport(source: string, root: string, maxBytes: number): Promise<{
  directory: string
  dispose: () => Promise<void>
}> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError('Skill import byte limit must be a positive safe integer')
  const sourcePath = resolve(source)
  const info = await lstat(sourcePath)
  if (info.isSymbolicLink()) throw new Error('Skill import source cannot be a symbolic link')
  if (!info.isDirectory() && (!info.isFile() || !sourcePath.toLowerCase().endsWith('.zip'))) {
    throw new Error('Skill import source must be a directory or ZIP file')
  }
  await mkdir(root, { recursive: true })
  const parent = await realpath(root)
  if (info.isDirectory() && contains(await realpath(sourcePath), parent)) {
    throw new Error('Skill import staging directory cannot be inside its source')
  }
  const temporary = await mkdtemp(join(parent, '.import-'))
  let disposal: Promise<void> | undefined
  const dispose = (): Promise<void> => disposal ??= rm(temporary, { recursive: true, force: true })
  try {
    const content = join(temporary, 'content')
    if (info.isDirectory()) {
      await copyDirectory(sourcePath, content, maxBytes)
    } else {
      let bytes = 0
      await extract(sourcePath, {
        dir: content,
        onEntry(entry) {
          const name = entry.fileName.replaceAll('\\', '/')
          if (name === '' || isAbsolute(name) || win32.isAbsolute(name) || name.split('/').includes('..')
            || !contains(content, resolve(content, name))) throw new Error(`Skill ZIP path escapes its directory: ${name}`)
          const mode = entry.externalFileAttributes >>> 16
          if ((mode & 0o170000) === 0o120000) throw new Error(`Skill ZIP cannot contain symbolic links: ${name}`)
          bytes = addBytes(bytes, entry.uncompressedSize, maxBytes)
          const directory = (mode & 0o170000) === 0o040000 || name.endsWith('/')
            || ((entry.versionMadeBy >>> 8) === 0 && entry.externalFileAttributes === 16)
          // 暂存目录始终可读写和清理，文件只保留普通执行位，不继承特权或只读目录权限。
          entry.externalFileAttributes = (directory ? 0o40755 : 0o100644 | (mode & 0o111)) * 65536
        },
      })
    }
    await inspectDirectory(content, maxBytes)
    return { directory: await skillDirectory(content), dispose }
  } catch (error) {
    await dispose()
    throw error
  }
}
