/** Atlas 领域归档与整应用文件快照使用独立的输入。 @module */
import { readFileSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-atlas-agents'
import type {} from '@deepseek-ai/dsh-atlas-channels'
import type {} from '@deepseek-ai/dsh-atlas-costs'
import type {} from '@deepseek-ai/dsh-atlas-memory'
import type {} from '@deepseek-ai/dsh-atlas-workbench'
import { z } from 'zod'
import { checksum, type Snapshot } from './snapshot.ts'

function entry(path: string, data: string | Uint8Array): Snapshot['files'][number] {
  const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data)
  return { path, data: bytes.toString('base64'), digest: checksum(bytes) }
}

/**
 * 从 Atlas 领域服务保存可迁移的数据及其直接引用的图片和受管 Skill 文件。
 * @param ctx 已注入导出所需 Atlas 领域和附件服务的上下文。
 * @param limit 完整归档的字节上限，用于限制附件和受管 Skill 的读取。
 * @returns 版本及归档文件，由备份服务添加归档头并检查编码后的大小。
 */
export async function capturePluginData(ctx: Context, limit: number): Promise<Pick<Snapshot, 'appVersion' | 'files'>> {
  const appVersion = z.object({ version: z.string() }).parse(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))).version
  const sections = [
    ['memory', ctx.atlasMemory.exportBackup()], ['mcp', ctx.atlasResources.exportMcpBackup()],
    ['roles', ctx.atlasRoles.exportBackup(true)], ['workbench', ctx.atlasWorkbench.exportBackup()],
    ['channels', ctx.atlasChannels.exportBackup(id => ctx.atlasRoles.presetIdForStock(id))], ['costs', ctx.atlasCosts.exportBackup()],
  ] as const
  const files = sections.flatMap(([name, document]) => document === undefined ? [] : [entry(`storages/${name}.json`, document)])
  const images = new Map(ctx.atlasWorkbench.catalog().notes.flatMap(note => (note.images ?? [])
    .map(ref => [ref.attachmentId, ref] as const)))
  let remaining = limit - files.reduce((total, file) => total + file.data.length, 0)
  if (remaining < 0) throw new RangeError('Backup exceeds size limit')
  for (const [id, ref] of [...images].sort(([left], [right]) => left.localeCompare(right))) {
    remaining -= Math.ceil(ref.bytes / 3) * 4
    if (remaining < 0) throw new RangeError('Backup exceeds size limit')
    const stored = await ctx.attachments.readImage(ref)
    files.push(entry(`attachments/${id.slice('sha256:'.length)}`, stored.data))
  }
  const skills = await ctx.atlasResources.exportSkillBackup(Math.floor(remaining / 4) * 3)
  if (skills.files.length > 0) {
    files.push(entry('storages/skills.json', skills.document))
    for (const file of skills.files) files.push(entry(file.path, file.data))
  }
  return { appVersion, files }
}
