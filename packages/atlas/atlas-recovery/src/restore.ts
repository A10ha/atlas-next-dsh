/** 在插件读取数据之前切换恢复点；新数据未通过启动检查时回退。 @module */
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import type { ProfilePreparation } from '@deepseek-ai/dsh-app-boot'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { checksum, containsPath, parseSnapshot, realDirectory, snapshotRoots, type Snapshot } from './snapshot.ts'

const object = z.record(z.string(), z.json())
const pending = z.object({
  version: z.literal(1), stage: z.uuid(), patchPath: z.string().min(1),
  digest: z.string().regex(/^[a-f0-9]{64}$/u), patchDigest: z.string().regex(/^[a-f0-9]{64}$/u),
}).strict()
const journalSchema = z.array(z.object({ name: z.enum([...snapshotRoots, 'profile.patch.yml']), hadOriginal: z.boolean() }).strict())

/**
 * 当前实例尚未执行的恢复请求位置。
 * @param home 实例数据根目录。
 * @returns 恢复请求文件路径。
 */
export function pendingPath(home: string): string { return join(home, 'recovery', 'pending.json') }

/**
 * 取消尚未启动的请求，并清理它独有的暂存副本；安全备份不受影响。
 * @param home 当前实例数据目录。
 */
export function cancelPendingRestore(home: string): void {
  const path = pendingPath(home)
  if (!existsSync(path)) return
  const request = pending.parse(JSON.parse(readFileSync(path, 'utf8')))
  const root = join(home, 'recovery', 'restores', request.stage)
  if (existsSync(join(root, 'journal.json'))) throw new Error('Restore already started')
  unlinkSync(path)
  if (lstatSync(root).isSymbolicLink()) unlinkSync(root)
  else rmSync(root, { recursive: true })
}

function write(path: string, data: Uint8Array | string): void {
  writeFileSync(path, data, { flag: 'wx', mode: 0o600 })
}

function pauseAutomation(path: string, bytes: Buffer): Buffer {
  if (path !== 'storages/atlas_channels.json' && path !== 'storages/schedule.json') return bytes
  const document = object.parse(JSON.parse(bytes.toString('utf8')))
  if (path === 'storages/atlas_channels.json' && document['global'] !== null) {
    const state = object.parse(document['global'])
    state['nodes'] = z.array(object).parse(state['nodes']).map(node => ({ ...node, autostart: false, desired: 'stopped' }))
    state['cursors'] = {}
    state['deliveries'] = z.array(object).parse(state['deliveries']).map((delivery) => {
      const status = z.string().parse(delivery['status'])
      return {
        ...delivery, incoming: { ...object.parse(delivery['incoming']), contextToken: '' },
        status: ['received', 'running', 'delivering'].includes(status) ? 'unknown' : status,
        ...(delivery['replyParts'] === undefined ? {} : { replyParts: z.array(object).parse(delivery['replyParts']).map((part) => {
          const status = z.string().parse(part['status'])
          return { ...part, status: ['pending', 'sending'].includes(status) ? 'unknown' : status }
        }) }),
      }
    })
    document['global'] = state
  }
  if (path === 'storages/schedule.json') {
    const tables = object.parse(document['tables'])
    tables['tasks'] = Object.fromEntries(Object.entries(object.parse(tables['tasks'])).map(([key, value]) => {
      const task = object.parse(value)
      if (task['status'] === undefined || task['status'] === 'active') task['status'] = 'paused'
      Reflect.deleteProperty(task, 'pendingDelivery')
      return [key, task]
    }))
    document['tables'] = tables
  }
  return Buffer.from(JSON.stringify(document))
}

/**
 * 把已验证文件解码到私有暂存目录；完成之前不发布恢复请求。
 * @param home 当前实例数据目录。
 * @param patchPath 当前 profile 的配置文件。
 * @param snapshot 已验证的快照。
 * @param settings 使用当前部署路径和备份中的用户配置生成的补丁。
 * @returns 请求持久化后返回；失败时当前数据完全不变。
 */
export async function stageRestore(
  home: string, patchPath: string, snapshot: Snapshot, settings: readonly { id: string; config: object }[],
): Promise<void> {
  if (snapshot.format !== 'atlas-next-snapshot') throw new Error('Restore requires a full application snapshot')
  home = realDirectory(home)
  if (existsSync(pendingPath(home))) throw new Error('A restore is already pending')
  const patch = join(realpathSync(dirname(patchPath)), basename(patchPath))
  if (!containsPath(join(home, 'profiles'), patch) || !patch.endsWith(`${sep}cordis.patch.yml`)) throw new Error('Restore requires a profile inside this application home')
  const id = randomUUID()
  const root = join(home, 'recovery', 'restores', id)
  try {
    mkdirSync(join(root, 'next'), { recursive: true, mode: 0o700 })
    mkdirSync(join(root, 'previous'), { mode: 0o700 })
    for (const directory of snapshotRoots) mkdirSync(join(root, 'next', directory), { mode: 0o700 })
    for (const file of snapshot.files) {
      const path = join(root, 'next', file.path)
      mkdirSync(resolve(path, '..'), { recursive: true, mode: 0o700 })
      write(path, pauseAutomation(file.path, Buffer.from(file.data, 'base64')))
    }
    const prior = existsSync(patch) ? loadOverlayPatches('dsh', patch) : []
    const ids = new Set(settings.map(row => row.id))
    const rows = prior.map((row) => {
      if (row.insert !== undefined || row.id === undefined || !ids.has(row.id)) return row
      const result = { ...row }; Reflect.deleteProperty(result, 'config'); return result
    })
    const patchDocument = JSON.stringify([...rows, ...settings])
    write(join(root, 'next', 'profile.patch.yml'), patchDocument)
    const manifest = JSON.stringify(snapshot)
    write(join(root, 'snapshot.json'), manifest)
    await writeFileAtomic(pendingPath(home), JSON.stringify({
      version: 1, stage: id, patchPath: relative(home, patch), digest: checksum(manifest), patchDigest: checksum(patchDocument),
    }), { mode: 0o600, dirMode: 0o700 })
  } catch (error) {
    try { rmSync(root, { recursive: true, force: true }) }
    catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Restore staging cleanup failed') }
    throw error
  }
}

/**
 * 在当前 profile 的插件加载前切换暂存文件，保留原始目录供回退。
 * @param options 启动器确认的数据根和 profile。
 * @returns 没有当前 profile 的待恢复请求时不操作；否则返回启动事务。
 */
export async function prepareRecovery(
  options: { home: string; profileDir: string; profileName: string },
): Promise<void | ProfilePreparation> {
  const path = pendingPath(options.home)
  if (!existsSync(path)) return
  options = { ...options, home: realDirectory(options.home), profileDir: realDirectory(options.profileDir) }
  const request = pending.parse(JSON.parse(readFileSync(path, 'utf8')))
  const targetPatch = resolve(options.home, request.patchPath)
  if (!containsPath(join(options.home, 'profiles'), targetPatch)) throw new Error('Unsafe restore profile path')
  if (targetPatch !== join(resolve(options.profileDir), 'cordis.patch.yml')) return
  const root = join(options.home, 'recovery', 'restores', request.stage)
  const manifest = readFileSync(join(root, 'snapshot.json'), 'utf8')
  const targets: { name: (typeof snapshotRoots)[number] | 'profile.patch.yml'; target: string }[] = [...snapshotRoots.map(name => ({ name, target: join(options.home, name) })), { name: 'profile.patch.yml', target: targetPatch }]
  const journalPath = join(root, 'journal.json')
  const journal = existsSync(journalPath) ? journalSchema.parse(JSON.parse(readFileSync(journalPath, 'utf8'))) : []
  const source = (name: string): string => {
    const next = join(root, 'next', name)
    if (existsSync(next)) return next
    if (!journal.some(item => item.name === name)) throw new Error('Missing staged restore target')
    return name === 'profile.patch.yml' ? targetPatch : join(options.home, name)
  }
  const rollback = (): Promise<void> => Promise.resolve().then(() => {
    for (const { name, target } of targets.toReversed()) {
      const step = journal.find(item => item.name === name)
      if (step === undefined) continue
      const next = join(root, 'next', name)
      const previous = join(root, 'previous', name)
      if (step.hadOriginal && !existsSync(previous)) {
        if (!existsSync(next) || !existsSync(target)) throw new Error('Original restore data is unavailable; application stopped')
        continue
      }
      if (!existsSync(next) && existsSync(target)) renameSync(target, next)
      if (existsSync(previous)) renameSync(previous, target)
    }
    if (existsSync(path)) renameSync(path, join(root, 'failed.json'))
  })
  try {
    if (checksum(manifest) !== request.digest) throw new Error('Staged restore checksum mismatch')
    const snapshot = parseSnapshot(manifest, Buffer.byteLength(manifest))
    for (const file of snapshot.files) {
      const slash = file.path.indexOf('/')
      const filePath = join(source(file.path.slice(0, slash)), file.path.slice(slash + 1))
      if (!lstatSync(filePath).isFile() || checksum(readFileSync(filePath)) !== checksum(pauseAutomation(file.path, Buffer.from(file.data, 'base64')))) throw new Error('Staged file checksum mismatch')
    }
    if (checksum(readFileSync(source('profile.patch.yml'))) !== request.patchDigest) throw new Error('Staged settings checksum mismatch')
    for (const { name, target } of targets) {
      const next = join(root, 'next', name)
      const previous = join(root, 'previous', name)
      if (!existsSync(next)) {
        if (!existsSync(target)) throw new Error('Incomplete restore transaction')
        continue
      }
      if (lstatSync(next).isSymbolicLink() || (existsSync(target) && lstatSync(target).isSymbolicLink())) throw new Error('Linked restore target')
      if (!journal.some(item => item.name === name)) {
        journal.push({ name, hadOriginal: existsSync(target) })
        await writeFileAtomic(journalPath, JSON.stringify(journal), { mode: 0o600 })
      }
      if (existsSync(target)) renameSync(target, previous)
      renameSync(next, target)
    }
  } catch (error) {
    try { await rollback() } catch (rollbackError) { throw new AggregateError([error, rollbackError], 'Restore rollback failed; application stopped') }
    throw error
  }
  return {
    commit: () => Promise.resolve().then(() => { if (existsSync(path)) unlinkSync(path) }),
    rollback,
  }
}
