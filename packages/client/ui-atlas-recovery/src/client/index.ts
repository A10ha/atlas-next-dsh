/** 当前应用备份页与全局操作通知的 Remote 装配。 @module */
import { IconHardDriveOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-atlas-recovery/remote'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { RecoveryPage, RecoveryNotice, type RecoveryInjected } from './Page.tsx'
import { RecoveryModel } from './model.ts'
import { en, zh, type RecoveryKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' { interface LocaleNamespaceMap { 'atlas.recovery': RecoveryKey } }
/** 原生服务负责配置、鉴权和传输。 */
export const inject = ['slots', 'locale', 'remote', 'remote.atlasRecovery']

function save(document: string, name: string): void {
  const url = URL.createObjectURL(new Blob([document], { type: 'application/json' }))
  const link = window.document.createElement('a')
  link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url)
}

/**
 * 注册设置页和在设置页外存活的操作通知。
 * @param ctx 客户端插件实例。
 */
export function apply(ctx: Context): void {
  registerRecovery(ctx, false)
}

/** 原版插件组合提供独立领域备份和导入。
 * @param ctx 客户端插件实例。
 */
export function applyForStockHost(ctx: Context): void {
  registerRecovery(ctx, true)
}

function registerRecovery(ctx: Context, portable: boolean): void {
  const dictionaries = portable ? {
    en: { ...en, title: 'Atlas backup', coverage: 'Includes memory, methods, notes and their images, roles, managed Skill files, MCP connection settings, Bot records and Atlas usage. Session history and credentials stay in their original stores.',
      import: 'Import from file', preview: 'Review Atlas backup', previewTitle: 'Review Atlas archive', restore: 'Import Atlas data',
      restoreHint: 'Import fills empty Atlas data or resumes the same archive. Existing data that conflicts with the archive is kept. A safety backup is saved first. Imported Bots stay stopped.',
      confirm: 'I trust this archive and want to import its Atlas data.',
      'category.storages': 'Atlas data', emptyHint: 'Create a backup to save your Atlas data.',
      'error.invalid-backup': 'This file is damaged or uses an unsupported Atlas archive format. Choose a valid Atlas backup.' },
    zh: { ...zh, title: 'Atlas 备份', coverage: '包含记忆、做法、随手记及其图片、角色、受管 Skill 文件、MCP 连接配置、Bot 记录和 Atlas 用量。原生会话和凭据保存在各自的原位置',
      import: '从文件导入', preview: '查看 Atlas 备份', previewTitle: '查看 Atlas 归档', restore: '导入 Atlas 数据',
      restoreHint: '导入会写入空的 Atlas 领域或继续同一份归档。已有数据与归档冲突时保留现有数据。导入前先创建安全备份，导入的 Bot 保持停止。',
      confirm: '我信任此归档，并确认导入其中的 Atlas 数据。',
      'category.storages': 'Atlas 数据', emptyHint: '创建一份备份，保存 Atlas 数据',
      'error.invalid-backup': '文件损坏或其 Atlas 归档格式无法读取，请选择有效的 Atlas 备份' },
  } : { en, zh }
  ctx.effect(() => ctx.locale.register('atlas.recovery', dictionaries), 'atlas-recovery: dictionaries')
  const t = ctx.locale.bind('atlas.recovery')
  const model = new RecoveryModel(() => ctx.remote.atlasRecovery.status())
  ctx.effect(() => () => { model.dispose() }, 'atlas-recovery: query lifetime')
  ctx.on('connection/reset', () => { model.invalidate() })
  const actions: RecoveryInjected = {
    portable, hooks: { recovery: model.store }, refresh: () => model.refresh(),
    configure: (preferences, revision) => model.perform(() => ctx.remote.atlasRecovery.configure({ preferences, revision }), 'saved'),
    backup: async () => { await model.perform(() => ctx.remote.atlasRecovery.createBackup(), 'created') },
    exportPluginData: async () => {
      await model.perform(async () => {
        const result = await ctx.remote.atlasRecovery.exportPluginData()
        if (!result.ok) return result
        save(result.value, `atlas-next-plugin-${new Date().toISOString().slice(0, 10)}.json`)
        return { ok: true, value: null }
      }, 'downloadDone')
    },
    download: async (id, name) => {
      await model.perform(async () => {
        const result = await ctx.remote.atlasRecovery.download(id)
        if (!result.ok) return result
        save(result.value, name)
        return { ok: true, value: null }
      }, 'downloadDone')
    },
    preview: source => model.perform(() => ctx.remote.atlasRecovery.preview(source)),
    restore: (source, expectedDigest) => model.perform(() => ctx.remote.atlasRecovery.restore({ ...source, expectedDigest }), portable ? 'imported' : 'queued'),
    cancelRestore: async () => { await model.perform(() => ctx.remote.atlasRecovery.cancelRestore(), 'cancelled') },
    dismissNotice: () => { model.dismiss() },
  }
  const icon = { name: 'settings.section.icon', key: 'atlas-recovery', id: 'atlas-recovery' } as const
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register(icon, IconHardDriveOutlineMedium))
  ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'atlas-recovery', order: 80,
    locale: 'atlas.recovery', label: () => t('title'), inject: () => actions,
  }, RecoveryPage))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'atlas-recovery.notice', locale: 'atlas.recovery', inject: () => actions }, RecoveryNotice))
}
