/** 随手记命令沿用原生注册与可编辑绑定。 @module */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'

/** Linux Web 保持未绑定，避免使用其浏览器限制之外的默认值。
 * @param label 本地化名称。
 * @param open 打开面板。
 * @param enabled 是否已启用且配置可用。
 * @returns 原生命令。
 */
export function captureCommand(label: () => string, open: () => void, enabled: () => boolean = () => true): ShortcutCommand {
  return {
    id: 'atlas.capture' as ShortcutCommandId, label, aliases: ['quick note', '随手记'],
    defaults: Object.fromEntries(['desktop:macos', 'desktop:windows', 'desktop:linux', 'web:macos', 'web:windows']
      .map(key => [key, { code: 'KeyJ', modifiers: ['primary', 'shift'] as const }])),
    regions: ['page', 'editable', 'terminal'], modals: ['settings'],
    resolve: ({ modal }) => !enabled() ? { status: 'blocked', reason: 'disabled' } : modal !== null && modal !== 'settings' ?
      { status: 'blocked', reason: 'modal' } : { status: 'handled', run: open },
  }
}
