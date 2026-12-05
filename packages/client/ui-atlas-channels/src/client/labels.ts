/** Bot 配置名称使用原生字典，自定义名称保持原文。 */
import { presetDisplayText } from '@deepseek-ai/dsh-agent-preset-registry/display'
import type { BuiltInPresetCopyKey } from '@deepseek-ai/dsh-agent-preset-registry/display'

type PermissionLabelKey = 'preset.readOnly' | 'preset.workspaceWrite' | 'preset.fullAccess' | 'auto.label'
const permissionKeys: Readonly<Partial<Record<string, PermissionLabelKey>>> = {
  'read-only': 'preset.readOnly',
  'workspace-write': 'preset.workspaceWrite',
  'danger-full-access': 'preset.fullAccess',
  'auto': 'auto.label',
}
const normalized = (value: string): string => value.toLowerCase().replace(/[\s-]+/g, '')

/**
 * 绑定原生名称查询；每次调用读取当前语言。
 * @param presetText 原生智能体预设字典。
 * @param permissionText 原生权限字典。
 * @returns 配置名称解析回调。
 */
export function botLabels(presetText: (key: BuiltInPresetCopyKey) => string, permissionText: (key: PermissionLabelKey) => string): {
  presetLabel: (id: string, name?: string) => string
  permissionLabel: (id: string, name?: string) => string
} {
  return {
    presetLabel: (id: string, name?: string): string => presetDisplayText({ id, ...(name === undefined ? {} : { name }) }, presetText).name,
    permissionLabel: (id: string, name?: string): string => {
      const key = permissionKeys[id]
      const canonical = id === 'danger-full-access' ? 'full-access' : id
      if (key !== undefined && (id === 'auto' || name === undefined || name === id || normalized(name) === normalized(canonical))) return permissionText(key)
      return name ?? id
    },
  }
}
