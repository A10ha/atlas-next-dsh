/** 合成事实只用于机制验收，不连接真实供应商。 */
import type { DashboardSnapshot } from '@deepseek-ai/dsh-atlas-dashboard/types'
import type { AtlasEmbeddingIndexId, AtlasEntityClassificationId, EntityClassificationStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import { SessionId } from '@deepseek-ai/dsh-session'

export function snapshot(): DashboardSnapshot {
  return { models: { available: true, value: [] }, revision: 1, observedAt: 1700000000000,
    memory: { available: true, value: { recall: true, coverage: null, semanticEnabled: false, semanticState: 'disabled', semanticError: null, settingsRevision: 1, checkedAt: null, preparation: null, classification: null } },
    learning: { available: true, value: { state: 'manual', mode: 'manual', active: null, queued: 0, automaticAdmission: 'review-only', error: null } },
    decision: { available: true, value: { enabled: false, state: 'disabled', error: null, knowledge: false, tool: false, active: 0, checkedAt: null } },
    mcp: { available: true, value: { enabled: 0, connected: 0, tested: 0, failed: 0, stale: 0, services: [] } },
    bots: { available: true, value: { expected: 0, replying: 0, configured: 0, connected: 0, paused: 0, failed: 0 } },
    backup: { available: true, value: { automatic: false, state: 'off', busy: false, lastBackupAt: null, nextBackupAt: null, pendingRestore: false } },
    sessions: { available: true, value: [] } }
}
export function preparing() {
  return { id: 'fixture-preparation' as AtlasEmbeddingIndexId, settingsRevision: 1, scope: { kind: 'personal' as const },
    state: 'running' as const, total: 70, prepared: 8, remaining: 62, failedCount: 0, startedAt: 1700000000000, updatedAt: 1700000000100, error: null }
}
export function classifying(): EntityClassificationStatus {
  return { id: 'classification-task' as AtlasEntityClassificationId, scope: { kind: 'personal' }, provider: 'controlled',
    revision: 4, state: 'running', total: 43, done: 11, applied: 8, skipped: 3, failed: 0, inFlight: 2,
    startedAt: 1700000000000, updatedAt: 1700000000100, error: null }
}
export const currentSession = SessionId('dashboard-current')
export const otherSession = SessionId('dashboard-background')
