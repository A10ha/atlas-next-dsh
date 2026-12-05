/** 只显示已核实事实，不以未启用作为失败或完成度。 */
import { expect, it } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { indicators } from '../src/client/projection.ts'
import { en } from '../src/client/locales.ts'
import { snapshot, preparing, classifying, currentSession, otherSession } from './fixture.ts'
const t = makeTranslate(en)
const project = (value: ReturnType<typeof snapshot>, verified = true) =>
  indicators({ snapshot: value, verified, reading: false }, currentSession, t)

it('counts a continuous classification task once and keeps paused progress visible', () => {
  const value = snapshot()
  if (!value.memory.available) throw Error('fixture')
  value.memory.value.classification = classifying()
  for (const state of ['running', 'pausing', 'stopping'] as const) {
    value.memory.value.classification.state = state
    value.memory.value.classification.inFlight = 0
    expect(project(value).find(item => item.id === 'jobs')).toMatchObject({ busy: true,
      metric: { value: 1 }, reading: '11/43', progress: { value: 11, max: 43 } })
  }
  value.memory.value.classification.state = 'paused'
  expect(project(value).find(item => item.id === 'jobs')).toMatchObject({ busy: false,
    metric: { value: 0 }, reading: '11/43', progress: { value: 11, max: 43 } })
  value.memory.value.classification.state = 'completed'
  const completed = project(value).find(item => item.id === 'jobs')
  expect(completed).toMatchObject({ busy: false, metric: { value: 0 }, openClassification: true })
  expect(completed?.rows).toContainEqual({ label: en.applied, value: 8 })
  value.memory.value.classification.state = 'failed'
  expect(project(value).find(item => item.id === 'jobs')).toMatchObject({ state: 'partial', note: en.classificationFailed })
  value.learning = { available: false }
  expect(project(value).find(item => item.id === 'jobs')).toMatchObject({ state: 'unknown', openClassification: true })
})

it('keeps disabled services neutral and withdraws all numbers when unverified', () => {
  const value = snapshot(), result = project(value)
  expect(result.filter(item => item.id !== 'memory').every(item => ['neutral', 'disabled'].includes(item.state))).toBe(true)
  for (const view of [{ snapshot: value, verified: false, reading: false }, { snapshot: null, verified: true, reading: false }]) {
    expect(indicators(view, undefined, t).every(item => item.state === 'unknown' && item.reading === undefined)).toBe(true)
  }
})
it('renders exact scoped preparation progress and hides an old settings revision', () => {
  const value = snapshot()
  if (!value.memory.available) throw Error('fixture')
  value.memory.value.preparation = preparing()
  expect(project(value)[0]).toMatchObject({ busy: true, state: 'available', reading: '8/70', progress: { value: 8, max: 70 } })
  value.memory.value.preparation = { ...preparing(), state: 'completed', prepared: 70, remaining: 0 }
  expect(project(value)[0]?.reading).toBe('70/70')
  value.memory.value.settingsRevision++
  expect(project(value).find(item => item.id === 'memory')).toMatchObject({ state: 'available' })
  expect(project(value)[0]?.reading).toBeUndefined()
  expect(project(value).find(item => item.id === 'jobs')?.state).toBe('unknown')
})
it('reports genuine failures, pauses and optional configuration without a health score', () => {
  const value = snapshot()
  if (!(value.memory.available && value.learning.available && value.decision.available && value.mcp.available && value.bots.available && value.backup.available)) throw Error('fixture')
  value.memory.value.semanticEnabled = true
  value.memory.value.semanticState = 'failed'
  value.memory.value.semanticError = 'network'
  value.memory.value.checkedAt = 1700000000000
  value.memory.value.preparation = { ...preparing(), state: 'failed', total: 0 }
  value.learning.value.state = 'failed'
  value.decision.value.state = 'failed'
  value.decision.value.error = 'network'
  value.decision.value.enabled = true
  value.mcp.value.enabled = 1; value.bots.value.expected = 1
  value.mcp.value.failed = 1
  value.bots.value.failed = 1
  value.backup.value.state = 'failed'
  expect(Object.fromEntries(project(value).map(item => [item.id, item.state]))).toMatchObject({ memory: 'partial', jobs: 'partial', decision: 'unavailable', mcp: 'unavailable', bots: 'unavailable', backup: 'partial' })
  value.memory.value.preparation = null; value.memory.value.semanticState = 'idle'; value.memory.value.recall = false
  value.learning.value.state = 'paused'
  value.learning.value.automaticAdmission = 'unconfigured'
  value.decision.value.state = 'idle'
  value.decision.value.error = null
  value.decision.value.enabled = true
  value.mcp.value.failed = 0
  value.mcp.value.enabled = 2
  value.bots.value.failed = 0
  value.backup.value.state = 'scheduled'
  value.backup.value.automatic = true
  value.backup.value.lastBackupAt = 1700000000000
  value.backup.value.nextBackupAt = 1700000010000
  value.backup.value.pendingRestore = true
  const result = project(value)
  expect(result.find(item => item.id === 'memory')?.state).toBe('disabled')
  expect(result.find(item => item.id === 'decision')?.state).toBe('configured')
  expect(result.find(item => item.id === 'mcp')?.state).toBe('disconnected')
  expect(result.find(item => item.id === 'backup')?.state).toBe('available')
})
it('separates historical MCP tests from current connections', () => {
  const value = snapshot(); if (!value.mcp.available || !value.bots.available) throw Error('fixture')
  const mcp = value.mcp.value, bots = value.bots.value
  mcp.enabled = 1; mcp.tested = 1
  mcp.services = [{ name: 'local', state: 'tested', failure: null, checkedAt: 12 }]
  expect(project(value).find(item => item.id === 'mcp')?.state).toBe('available')
  mcp.services[0]!.state = 'stale'; mcp.tested = 0
  expect(project(value).find(item => item.id === 'mcp')?.state).toBe('disconnected')
  mcp.services[0]!.state = 'connected'; mcp.connected = 1
  mcp.services.push({ name: 'broken', state: 'failed', failure: 'timeout', checkedAt: 23 }); mcp.enabled++; mcp.failed++
  expect(project(value).find(item => item.id === 'mcp')).toMatchObject({ state: 'partial', metric: { value: '1/2' } })
  bots.expected = bots.connected = 1
  expect(project(value).find(item => item.id === 'bots')?.state).toBe('partial')
  bots.replying = 1; expect(project(value).find(item => item.id === 'bots')?.state).toBe('available')
})
it('deduplicates running conversation identities and keeps local tasks separate', () => {
  const value = snapshot(); if (!(value.memory.available && value.learning.available && value.backup.available && value.sessions.available && value.decision.available)) throw Error('fixture')
  value.memory.value.preparation = preparing(); value.sessions.value = [currentSession, otherSession, otherSession]
  value.learning.value.state = 'running'
  value.learning.value.active = { batchId: 'batch' as never, sessionId: otherSession, phase: 'extracting' }
  value.learning.value.automaticAdmission = 'ready'; value.decision.value.state = 'busy'; value.backup.value.busy = true
  expect(project(value).find(item => item.id === 'jobs')?.reading).toBe('2')
  value.learning.value.active.sessionId = null
  expect(project(value).find(item => item.id === 'jobs')?.reading).toBe('3')
  value.learning.value.active.sessionId = currentSession
  expect(project(value).find(item => item.id === 'jobs')?.reading).toBe('3')
  value.learning.value.active = null
  expect(project(value).find(item => item.id === 'jobs')?.state).toBe('unknown')
})
it('contains individual source failures', () => {
  const value = snapshot()
  value.memory = { available: false }
  value.learning = { available: false }
  value.decision = { available: false }
  value.mcp = { available: false }
  value.bots = { available: false }
  value.backup = { available: false }
  value.sessions = { available: false }
  expect(project(value).every(item => item.state === 'unknown')).toBe(true)
})

it('counts background activity in a profile without the backup service', () => {
  const value = snapshot()
  if (!value.sessions.available) throw Error('fixture')
  value.sessions.value = [currentSession, otherSession]
  value.backup = { available: false }
  const view = { snapshot: value, verified: true, reading: false }
  const rows = indicators(view, currentSession, t, false)
  expect(rows.find(item => item.id === 'jobs')).toMatchObject({ state: 'available', metric: { value: 1 }, note: en.stockJobsScope })
  expect(rows.find(item => item.id === 'jobs')?.rows.map(row => row.label)).not.toContain(en.backupJobs)
  expect(rows.some(item => item.id === 'backup')).toBe(false)
  expect(project(value).find(item => item.id === 'jobs')?.state).toBe('unknown')
})

it('keeps explicit cancellation neutral and marks a changing decision configuration unverified', () => {
  const value = snapshot(); if (!(value.memory.available && value.decision.available)) throw Error('fixture')
  value.memory.value.semanticEnabled = true; value.memory.value.semanticState = 'failed'; value.memory.value.semanticError = 'cancelled'
  value.memory.value.preparation = { ...preparing(), state: 'cancelled' }
  value.decision.value.enabled = true; value.decision.value.state = 'failed'; value.decision.value.error = 'cancelled'
  expect(project(value).find(item => item.id === 'memory')?.state).toBe('partial')
  expect(project(value).find(item => item.id === 'decision')?.state).toBe('configured')
  value.decision.value.error = 'configuration-changed'
  expect(project(value).find(item => item.id === 'decision')?.state).toBe('configured')
  value.decision.value.error = null; value.decision.value.state = 'unconfigured'
  expect(project(value).find(item => item.id === 'decision')?.state).toBe('unavailable')
})

it('identifies the project task and the individual enabled decision purposes', () => {
  const value = snapshot(); if (!(value.memory.available && value.learning.available && value.decision.available)) throw Error('fixture')
  value.memory.value.preparation = { ...preparing(), scope: { kind: 'project', key: '/workspace/atlas' } }
  value.learning.value.state = 'running'; value.learning.value.active = { batchId: 'batch' as never, sessionId: null, phase: 'extracting' }
  value.decision.value.knowledge = true; value.decision.value.tool = true
  const result = project(value)
  expect(result.find(item => item.id === 'memory')?.rows).toContainEqual({ label: 'Preparation scope', value: 'Project · /workspace/atlas' })
  expect(result.find(item => item.id === 'jobs')?.learning?.busy).toBe(true)
  expect(result.find(item => item.id === 'decision')?.rows).toContainEqual({ label: 'Knowledge', value: 'On' })
  expect(result.find(item => item.id === 'decision')?.rows).toContainEqual({ label: 'Tool review', value: 'On' })
  value.learning.value.state = 'idle'
  expect(project(value).find(item => item.id === 'jobs')?.learning?.rows).toContainEqual({ label: 'Status', value: 'Idle' })
})

it('retains usable semantic, decision and learning paths without treating background activity as health', () => {
  const value = snapshot()
  if (!(value.memory.available && value.learning.available && value.decision.available && value.mcp.available)) throw Error('fixture')
  const memory = value.memory.value, learning = value.learning.value, decision = value.decision.value
  memory.semanticEnabled = true; memory.semanticState = 'ready'
  memory.coverage = { covered: 70, total: 70 }
  expect(project(value)[0]).toMatchObject({ state: 'available', metric: { value: '70/70' } })
  memory.preparation = { ...preparing(), state: 'completed', prepared: 70, remaining: 0 }
  expect(project(value)[0]).toMatchObject({ state: 'available', note: en.memoryReady })
  memory.coverage = { covered: 70, total: 71 }
  expect(project(value)[0]).toMatchObject({ state: 'partial', metric: { value: '70/71' }, note: en.memoryPartial })
  decision.enabled = true; decision.state = 'ready'; decision.checkedAt = 1
  expect(project(value).find(item => item.id === 'decision')).toMatchObject({ state: 'available', note: en.decisionReady })
  decision.state = 'busy'
  expect(project(value).find(item => item.id === 'decision')).toMatchObject({ state: 'available', busy: true })
  decision.checkedAt = null
  expect(project(value).find(item => item.id === 'decision')?.state).toBe('checking')
  learning.mode = 'automatic'; learning.state = 'idle'
  expect(project(value).find(item => item.id === 'jobs')?.learning).toMatchObject({ state: 'partial', note: en.learningReview })
  learning.automaticAdmission = 'ready'
  expect(project(value).find(item => item.id === 'jobs')?.learning).toMatchObject({ state: 'available', note: en.learningAuto })
  value.mcp.value.enabled = 1; value.mcp.value.services.push({ name: 'New', state: 'unknown', failure: null, checkedAt: null })
  expect(project(value).find(item => item.id === 'mcp')?.state).toBe('disconnected')
})
