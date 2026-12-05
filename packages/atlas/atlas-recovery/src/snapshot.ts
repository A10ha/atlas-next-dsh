/** 当前版本应用数据的文件快照；不跟随链接，不读取凭据或应用程序目录。 @module */
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join, posix, relative, sep } from 'node:path'
import { z } from 'zod'
import type { BackupPreview } from './types.ts'

/** 应用拥有的数据根目录；缓存、安装包、身份和凭据不属于恢复点。 */
export const snapshotRoots = ['storages', 'sessions', 'attachments', 'managed-skills'] as const
const jsonObject = z.record(z.string(), z.json())
const file = z.object({ path: z.string().min(1), data: z.string(), digest: z.string().regex(/^[a-f0-9]{64}$/u) }).strict()
const schema = z.object({
  format: z.enum(['atlas-next-snapshot', 'atlas-next-plugin-snapshot']), version: z.literal(1),
  appVersion: z.string().min(1), createdAt: z.number().int().nonnegative(),
  files: z.array(file), settings: z.array(z.object({ ns: z.string().min(1), section: jsonObject }).strict()),
  secretsOmitted: z.array(z.string()),
}).strict()

/** 完整备份只在 Host 内解析，客户端接收摘要。 */
export type Snapshot = z.infer<typeof schema>

/**
 * 计算完整 UTF-8 文档或文件字节的摘要。
 * @param value 待验证内容。
 * @returns 十六进制 SHA-256。
 */
export function checksum(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

function safePath(path: string): boolean {
  const parts = path.split('/')
  return !path.includes('\\') && !path.includes('\0') && !path.includes(':')
    && parts.length > 1 && parts.every(part => part !== '' && part !== '.' && part !== '..')
    && snapshotRoots.some(root => root === parts[0])
    && !parts.some(part => part === 'node_modules' || part === '.env' || part.startsWith('.credentials'))
    && posix.normalize(path) === path
}

/**
 * 校验当前应用备份格式、路径、重复文件、字节上限及逐文件校验值。
 * @param document 原始文件；历史 Atlas 领域包不属于此格式。
 * @param limit 完整文档的 UTF-8 字节上限。
 * @param format 当前入口接受的格式；默认只接受整应用备份。
 * @returns 可解码文件快照；任何失败都不产生写入。
 */
export function parseSnapshot(document: string, limit: number, format: Snapshot['format'] = 'atlas-next-snapshot'): Snapshot {
  if (Buffer.byteLength(document) > limit) throw new RangeError('Backup exceeds size limit')
  const result = schema.parse(JSON.parse(document))
  if (result.format !== format) throw new Error('Backup format does not match this recovery entry')
  const paths = new Set<string>()
  for (const entry of result.files) {
    const key = entry.path.normalize('NFC').toLowerCase()
    if (!safePath(entry.path) || paths.has(key)) throw new Error('Invalid or duplicate backup path')
    paths.add(key)
    const bytes = Buffer.from(entry.data, 'base64')
    if (bytes.toString('base64') !== entry.data || checksum(bytes) !== entry.digest) throw new Error('Backup checksum mismatch')
  }
  if (new Set(result.settings.map(row => row.ns)).size !== result.settings.length) throw new Error('Duplicate settings')
  for (const path of paths) {
    for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
      if (paths.has(path.slice(0, slash))) throw new Error('Conflicting backup paths')
    }
  }
  return result
}

/**
 * 同步读取已排空的当前数据根目录；链接、特殊文件和超限输入会拒绝整个备份。
 * @param home 当前实例的真实数据目录。
 * @param limit 允许读取的文件总字节上限，完整编码文档还需再次检查。
 * @returns 可序列化的完整文件集合。
 */
export function captureFiles(home: string, limit: number): Snapshot['files'] {
  const result: Snapshot['files'] = []
  let bytes = 0
  const visit = (path: string): void => {
    const absolute = join(home, path)
    const stat = lstatSync(absolute)
    if (stat.isSymbolicLink()) throw new Error('Linked application data cannot be snapshotted')
    if (stat.isDirectory()) {
      for (const child of readdirSync(absolute).sort()) {
        if (child.endsWith('.lock') || child.endsWith('.tmp') || child === '.DS_Store') continue
        visit(`${path}/${child}`)
      }
      return
    }
    if (!stat.isFile() || !safePath(path)) throw new Error('Unsupported application data')
    bytes += stat.size
    if (bytes > limit) throw new RangeError('Backup exceeds size limit')
    const data = readFileSync(absolute)
    result.push({ path, data: data.toString('base64'), digest: checksum(data) })
  }
  for (const root of snapshotRoots) if (existsSync(join(home, root))) visit(root)
  return result
}

/**
 * 生成不含正文的备份摘要。
 * @param document 经过校验的原始文档。
 * @param data 与文档匹配的快照。
 * @returns 恢复确认界面需要的数量与范围。
 */
export function summarize(document: string, data: Snapshot): BackupPreview {
  return {
    digest: checksum(document), createdAt: data.createdAt, appVersion: data.appVersion,
    files: data.files.length, bytes: data.files.reduce((sum, row) => sum + Buffer.byteLength(row.data, 'base64'), 0),
    sessions: new Set(data.files.filter(row => row.path.startsWith('sessions/') && /\/session(?:\.v\d+)?\.jsonl(?:\.zstd)?$/u.test(row.path))
      .map(row => posix.dirname(row.path))).size,
    categories: snapshotRoots.map((name) => {
      const files = data.files.filter(row => row.path.startsWith(`${name}/`))
      return { name, files: files.length, bytes: files.reduce((sum, row) => sum + Buffer.byteLength(row.data, 'base64'), 0) }
    }),
    settings: data.settings.map(row => row.ns), secretsOmitted: data.secretsOmitted,
  }
}

/**
 * 判断真实路径是否落在指定目录内，包括目录本身。
 * @param parent 已规范化的父目录。
 * @param child 已规范化的目标路径。
 * @returns 是否包含。
 */
export function containsPath(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`))
}

/**
 * 确认已存在的应用目录没有通过符号链接指向另一份数据。
 * @param path 要检查的目录。
 * @returns 规范化后的真实目录。
 */
export function realDirectory(path: string): string {
  if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) throw new Error('Expected a real directory')
  return realpathSync(path)
}
