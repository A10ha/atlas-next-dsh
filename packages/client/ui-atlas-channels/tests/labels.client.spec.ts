import { describe, expect, it } from 'vitest'
import { botLabels } from '../src/client/labels.ts'

describe('Bot configuration display names', () => {
  it('reads the current native locale for built-in presets and permissions', () => {
    let language = 'zh'
    const labels = botLabels(key => `${language}:${key}`, key => `${language}:${key}`)
    expect(labels.presetLabel('standard')).toBe('zh:presetStandardName')
    expect(labels.permissionLabel('read-only', 'Read Only')).toBe('zh:preset.readOnly')
    expect(labels.permissionLabel('workspace-write', 'Workspace Write')).toBe('zh:preset.workspaceWrite')
    expect(labels.permissionLabel('danger-full-access', 'Full access')).toBe('zh:preset.fullAccess')
    expect(labels.permissionLabel('danger-full-access', 'danger-full-access')).toBe('zh:preset.fullAccess')
    language = 'en'
    expect(labels.presetLabel('standard')).toBe('en:presetStandardName')
    expect(labels.permissionLabel('read-only', 'read-only')).toBe('en:preset.readOnly')
  })

  it('preserves user-authored names and unknown identifiers', () => {
    const labels = botLabels(key => key, key => key)
    expect(labels.presetLabel('standard', '团队模式')).toBe('团队模式')
    expect(labels.permissionLabel('read-only', '审计读取')).toBe('审计读取')
    expect(labels.presetLabel('custom')).toBe('custom')
    expect(labels.permissionLabel('custom')).toBe('custom')
  })
})
