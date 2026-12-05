/** 受管 Skill 删除使用同目录原子移动，原始文件与角色引用保持独立。 @module */
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SkillTrashId, TrashedSkill } from './types.ts'

/** 可恢复删除的预期文件失败。 */
export class SkillTrashError extends Error {
  constructor(readonly code: 'skill-exists' | 'skill-trash-invalid' | 'skill-link') { super(code) }
}
async function safeDirectory(path: string): Promise<void> {
  const info = await lstat(path)
  if (info.isSymbolicLink() || !info.isDirectory()) throw new SkillTrashError('skill-link')
}
async function inspect(root: string, id: SkillTrashId): Promise<TrashedSkill> {
  if (!/^\d{13}-[a-f0-9-]{36}$/u.test(id)) throw new SkillTrashError('skill-trash-invalid')
  const parent = join(root, '.trash', id)
  await safeDirectory(join(root, '.trash')); await safeDirectory(parent)
  const entries = await readdir(parent)
  const name = entries.length === 1 ? entries[0] : undefined
  if (name === undefined || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)) throw new SkillTrashError('skill-trash-invalid')
  await safeDirectory(join(parent, name))
  const file = await lstat(join(parent, name, 'SKILL.md'))
  if (!file.isFile() || file.isSymbolicLink()) throw new SkillTrashError('skill-link')
  return { id, name, deletedAt: Number(id.slice(0, 13)) }
}

/**
 * 将已由调用方校验的受管目录移动到隐藏的恢复区，不修改包内容。
 * @param root 当前实例的受管目录。
 * @param name 已验证的 Skill 名称。
 * @returns 删除记录的稳定身份。
 */
export async function moveSkillToTrash(root: string, name: string): Promise<SkillTrashId> {
  const trash = join(root, '.trash')
  await mkdir(trash, { recursive: true }); await safeDirectory(trash)
  const id = brandString<SkillTrashId>(`${Date.now()}-${randomUUID()}`), parent = join(trash, id)
  await mkdir(parent)
  try { await rename(join(root, name), join(parent, name)) }
  catch (error) { await rm(parent, { recursive: true, force: true }); throw error }
  return id
}

/**
 * 列出当前实例的可恢复包，缺少恢复区等同于没有删除记录。
 * @param root 当前实例的受管目录。
 * @returns 最新删除在前的原包记录。
 */
export async function listTrashedSkills(root: string): Promise<TrashedSkill[]> {
  const trash = join(root, '.trash')
  try { await safeDirectory(trash) }
  catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []; throw error }
  const items: TrashedSkill[] = []
  for (const id of await readdir(trash)) {
    if (/^\d{13}-[a-f0-9-]{36}$/u.test(id)) items.push(await inspect(root, brandString<SkillTrashId>(id)))
  }
  return items.sort((left, right) => right.deletedAt - left.deletedAt)
}

/**
 * 验证原包后原子还原，同名目标始终拒绝覆盖。
 * @param root 当前实例的受管目录。
 * @param id 已观察到的删除记录。
 * @param validate 原生 Skill 格式和完整包校验。
 * @returns 已还原的 Skill 名称。
 */
export async function restoreTrashedSkill(root: string, id: SkillTrashId,
  validate: (path: string, name: string) => Promise<void>): Promise<string> {
  const item = await inspect(root, id), parent = join(root, '.trash', id), source = join(parent, item.name), target = join(root, item.name)
  try { await lstat(target); throw new SkillTrashError('skill-exists') }
  catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error }
  await validate(source, item.name)
  await rename(source, target)
  await rm(parent, { recursive: true })
  return item.name
}
