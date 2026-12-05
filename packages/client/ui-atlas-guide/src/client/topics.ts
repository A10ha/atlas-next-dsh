/** 指引按实际功能区分配置条件，目标只指向现有产品页面。 @module */

/** 导航不会保存配置、启用服务或发起连接测试。 */
export type GuideTarget =
  | { kind: 'settings'; id: 'models' | 'atlas-memory' | 'atlas-usage' | 'atlas-recovery' }
  | { kind: 'panel'; id: 'atlas-memory' | 'atlas-agents' | 'atlas-channels' | 'schedules' }

/** 各主题的稳定身份、配置级别和页面目标。 */
export const topics = [
  { id: 'chat', level: 'required', target: { kind: 'settings', id: 'models' } },
  { id: 'knowledge', level: 'builtin', target: { kind: 'panel', id: 'atlas-memory' } },
  { id: 'semantic', level: 'optional', target: { kind: 'settings', id: 'models' } },
  { id: 'learning', level: 'optional', target: { kind: 'settings', id: 'atlas-memory' } },
  { id: 'methods', level: 'optional', target: { kind: 'panel', id: 'atlas-memory' } },
  { id: 'decisions', stockCopy: 'stockDecisions', level: 'optional', target: { kind: 'settings', id: 'models' } },
  { id: 'resources', level: 'optional', target: { kind: 'panel', id: 'atlas-agents' } },
  { id: 'bots', level: 'optional', target: { kind: 'panel', id: 'atlas-channels' } },
  { id: 'automation', level: 'optional', target: { kind: 'panel', id: 'schedules' } },
  { id: 'usage', level: 'builtin', target: { kind: 'settings', id: 'atlas-usage' } },
  { id: 'backup', stockCopy: 'stockBackup', level: 'optional', target: { kind: 'settings', id: 'atlas-recovery' } },
] as const satisfies readonly { id: string; stockCopy?: string; level: string; target: GuideTarget }[]
