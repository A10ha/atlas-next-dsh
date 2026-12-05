/** 从权威快照派生显示，不把缺少配置或未知状态计为故障。 @module */
import type { DashboardSnapshot } from '@deepseek-ai/dsh-atlas-dashboard/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { DashboardView } from './model.ts'

/** 固定图标与详情的功能身份。 */
export type Feature = 'memory' | 'jobs' | 'decision' | 'mcp' | 'bots' | 'learning' | 'backup'
/** 颜色只表达已知事实；配置存在不表示远端已连接。 */
export type IndicatorState = 'disabled' | 'neutral' | 'available' | 'partial' | 'unavailable' | 'unknown' | 'checking' | 'configured' | 'disconnected'
/** 详情只包含脱敏文字与真实数量。 */
export interface Indicator {
  id: Feature
  state: IndicatorState
  rows: { label: string; value: string | number }[]
  note: string
  busy?: boolean
  metric?: { label: string; value: string | number }
  reading?: string
  progress?: { value: number; max: number }
  openClassification?: boolean
  learning?: Pick<Indicator, 'state' | 'rows' | 'note' | 'busy'>
}
const features: readonly Feature[] = ['memory', 'jobs', 'decision', 'mcp', 'bots', 'backup']
const date = (value: number | null, t: TranslateNS<'atlas.dashboard'>): string => value === null ? t('notRecorded') : new Date(value).toLocaleString()

/** 当前范围任务必须和连接修订一致，才能显示旧计数。
 * @param value 已核实的记忆事实。
 * @returns 任务计数是否仍属于当前配置。
 */
export function currentPreparation(value: Extract<DashboardSnapshot['memory'], { available: true }>['value']): boolean {
  return value.preparation === null || value.preparation.settingsRevision === value.settingsRevision
}

/** 一个来源失败不改变其他图标，断连撤下所有旧成功和计数。
 * @param view 对象层当前快照及核实状态。
 * @param sessionId 主界面当前会话，统计后台时排除。
 * @param t 产品文案。
 * @param includeBackup 当前宿主是否装配整应用备份。
 * @returns 按固定顺序排列的可用领域指示，学习详情归入后台活动。
 */
export function indicators(view: DashboardView, sessionId: SessionId | undefined, t: TranslateNS<'atlas.dashboard'>, includeBackup = true): Indicator[] {
  const displayed = includeBackup ? features : features.filter(id => id !== 'backup')
  const unknown = (id: Feature): Indicator => ({ id, state: view.reconnecting || view.snapshot === null && view.reading ? 'checking' : 'unknown', rows: [], note: t(view.reconnecting ? 'reconnecting' : view.snapshot === null && view.reading ? 'checking' : 'readFailed') })
  const snapshot = view.snapshot
  if (!view.verified || snapshot === null) return displayed.map(unknown)
  const { memory, learning, decision, mcp, bots, backup, sessions } = snapshot
  const classification = memory.available ? memory.value.classification : null
  const classificationBusy = classification !== null &&
    (classification.state === 'running' || classification.state === 'pausing' || classification.state === 'stopping')
  const values = new Map<Feature, Indicator>()
  if (memory.available) {
    const value = memory.value, task = currentPreparation(value) ? value.preparation : null
    const coverage = value.coverage
    const complete = coverage != null && coverage.covered === coverage.total
    const checking = value.semanticState === 'idle' || value.semanticState === 'loading' && value.checkedAt === null
    const connectionReady = value.semanticState === 'ready' || value.semanticState === 'loading' && value.checkedAt !== null && value.semanticError === null
    const state = !value.recall ? 'disabled' : !value.semanticEnabled ? 'available' : checking ? 'checking'
      : connectionReady && complete ? 'available' : 'partial'
    const scope = value.preparation?.scope
    const scopeLabel = !scope || scope.kind === 'personal' ? t('personal') : `${t(scope.kind)} · ${scope.key}`
    const liveCount = coverage == null ? undefined : `${coverage.covered}/${coverage.total}`
    const row: Indicator = { id: 'memory', state, busy: task?.state === 'running' || value.semanticState === 'loading',
      metric: { label: t(liveCount !== undefined || task ? 'prepared' : 'recall'), value: liveCount ?? (task ? `${task.prepared}/${task.total}` : t(value.recall ? 'local' : 'off')) },
      rows: [{ label: t('semantic'), value: t(value.semanticEnabled ? value.semanticState : 'off') }, { label: t('lastCheck'), value: date(value.checkedAt, t) }],
      note: t(!value.recall ? 'recallOff' : !value.semanticEnabled ? 'localReady' : checking ? 'memoryChecking'
        : !connectionReady ? 'memoryConnectionFailed' : coverage == null ? 'readFailed' : !complete ? 'memoryPartial'
          : coverage.total === 0 ? 'memoryEmpty' : 'memoryReady') }
    if (value.semanticEnabled || task) row.rows.push({ label: t('scope'), value: scopeLabel })
    if (task !== null) {
      row.rows.push({ label: t('task'), value: t(task.state) },
        { label: t('prepared'), value: task.prepared }, { label: t('total'), value: task.total },
        { label: t('remaining'), value: task.remaining }, { label: t('failedCount'), value: task.failedCount })
      if (task.state === 'running' || !value.semanticEnabled || liveCount === `${task.prepared}/${task.total}`) row.reading = `${task.prepared}/${task.total}`
      if (row.reading !== undefined && task.total > 0) row.progress = { value: task.prepared, max: task.total }
    }
    values.set('memory', row)
  }
  if (learning.available) {
    const value = learning.value
    const off = value.state === 'manual' || value.state === 'paused'
    const failed = value.state === 'failed' || value.state === 'unconfigured'
    const automatic = value.mode === 'automatic'
    const admitted = value.automaticAdmission === 'ready'
    const state = off ? 'disabled' : failed ? 'unavailable' : automatic && !admitted ? 'partial' : 'available'
    values.set('learning', { id: 'learning', state,
      busy: value.state === 'running',
      rows: [{ label: t('mode'), value: t(`mode.${value.mode}`) }, { label: t('status'), value: t(value.state === 'running' ? 'learningRunning' : value.state === 'idle' ? 'neutral' : value.state) },
        { label: t('automaticAdmission'), value: t(value.automaticAdmission === 'ready' ? 'admissionReady' : value.automaticAdmission) }],
      note: t(off ? 'learningOff' : failed ? 'learningFailed' : automatic && admitted ? 'learningAuto' : 'learningReview') })
  }
  if (decision.available) {
    const value = decision.value
    const busy = value.state === 'busy'
    const outdated = value.error === 'configuration-changed' || value.error === 'cancelled'
    const state = !value.enabled ? 'disabled' : outdated ? 'configured'
      : value.error !== null || value.state === 'unconfigured' ? 'unavailable'
        : value.state === 'ready' || busy && value.checkedAt !== null ? 'available' : busy ? 'checking' : 'configured'
    values.set('decision', { id: 'decision', state,
      busy: value.state === 'busy', metric: { label: t('purposes'), value: Number(value.knowledge) + Number(value.tool) },
      rows: [{ label: t('status'), value: t(value.error === 'configuration-changed' ? 'configured' : value.error === 'cancelled' ? 'cancelled' : value.state === 'busy' ? 'working' : value.state) }, { label: t('knowledge'), value: t(value.knowledge ? 'on' : 'off') },
        { label: t('tool'), value: t(value.tool ? 'on' : 'off') }, { label: t('active'), value: value.active }, { label: t('lastCheck'), value: date(value.checkedAt, t) }],
      note: t(state === 'disabled' ? 'decisionOff' : state === 'available' ? 'decisionReady' : state === 'unavailable' ? 'decisionFailed' : 'decisionUntested') })
  }
  if (mcp.available) {
    const value = mcp.value
    const usable = value.services.filter(service => service.state === 'connected' || service.state === 'tested' || service.state === 'partial').length
    const state = value.enabled === 0 ? 'disabled' : usable === value.enabled && value.failed === 0 ? 'available' : usable > 0 ? 'partial'
      : value.failed === value.enabled ? 'unavailable' : value.services.some(service => service.checking) ? 'checking' : 'disconnected'
    const rows: Indicator['rows'] = [{ label: t('connectedServices'), value: value.connected }, { label: t('tested'), value: value.tested }]
    for (const service of value.services.filter(service => service.state !== 'connected' && service.state !== 'tested')) {
      rows.push({ label: service.name, value: t(service.failure === null
        ? (service.state === 'unknown' ? service.checking ? 'checking' : 'disconnected' : service.state) : `failure.${service.failure}`) })
    }
    const latest = value.services.reduce((time, service) => Math.max(time, service.checkedAt ?? 0), 0)
    if (latest) rows.push({ label: t('lastCheck'), value: date(latest, t) })
    values.set('mcp', { id: 'mcp', state, metric: { label: t('usableServices'), value: `${usable}/${value.enabled}` }, rows, note: t(state === 'disabled' ? 'mcpOff' : state === 'partial' ? 'mcpPartial' : state === 'unavailable' ? 'mcpUnavailable' : 'mcpScope') })
  }
  if (bots.available) {
    const value = bots.value
    values.set('bots', { id: 'bots', state: !value.expected ? 'disabled' : value.replying === value.expected ? 'available' : value.connected > 0 ? 'partial' : value.failed === value.expected ? 'unavailable' : 'disconnected',
      metric: { label: t('replying'), value: `${value.replying}/${value.expected}` },
      rows: [{ label: t('configuredBots'), value: value.configured }, { label: t('connected'), value: value.connected },
        { label: t('pausedBots'), value: value.paused }, { label: t('failures'), value: value.failed }], note: t(value.expected === 0 ? 'botsOff' : value.replying === value.expected ? 'botsReady' : 'botsLimited') })
  }
  if (includeBackup && backup.available) {
    const value = backup.value
    values.set('backup', { id: 'backup', state: value.state === 'failed' ? 'partial' : value.automatic || value.busy || value.pendingRestore ? 'available' : 'disabled', busy: value.busy,
      metric: { label: t('automatic'), value: t(value.state) },
      rows: [{ label: t('automatic'), value: t(value.automatic ? 'on' : 'off') }, { label: t('status'), value: t(value.state) },
        { label: t('lastBackup'), value: date(value.lastBackupAt, t) }, { label: t('nextBackup'), value: date(value.nextBackupAt, t) },
        { label: t('pendingRestore'), value: t(value.pendingRestore ? 'on' : 'off') }], note: t(value.state === 'failed' ? 'backupPartial' : value.automatic ? 'backupOn' : 'backupScope') })
  }
  if (memory.available && currentPreparation(memory.value) && learning.available && !(learning.value.state === 'running' && learning.value.active === null) && (!includeBackup || backup.available) && sessions.available) {
    const active = new Set(sessions.value.filter(id => id !== sessionId))
    const run = learning.value.active
    if (run?.sessionId !== null && run?.sessionId !== undefined) active.delete(run.sessionId)
    const preparationCount = memory.value.preparation?.state === 'running' ? 1 : 0
    const backupCount = includeBackup && backup.available && backup.value.busy ? 1 : 0
    const classificationCount = Number(classificationBusy)
    const count = active.size + preparationCount + classificationCount + backupCount
    values.set('jobs', { id: 'jobs', state: count > 0 || learning.value.state === 'running' ? 'available' : 'neutral',
      busy: count > 0, metric: { label: t('count'), value: count }, ...(count > 0 ? { reading: String(count) } : {}),
      rows: [{ label: t('count'), value: count }, { label: t('nativeJobs'), value: active.size },
        { label: t('task'), value: preparationCount }, { label: t('classificationJobs'), value: classificationCount },
        ...includeBackup ? [{ label: t('backupJobs'), value: backupCount }] : []], note: t(includeBackup ? 'jobsScope' : 'stockJobsScope') })
  }
  if (classification !== null) {
    const row = values.get('jobs') ?? unknown('jobs')
    row.openClassification = true
    row.busy = row.busy || classificationBusy
    if (classification.state === 'failed' && row.state === 'neutral') row.state = 'partial'
    row.note = t(classification.state === 'failed' ? 'classificationFailed' : 'classificationHint')
    row.rows.unshift({ label: t('classification'), value: t(`classification.${classification.state}`) },
      { label: t('reviewed'), value: `${classification.done}/${classification.total}` },
      { label: t('applied'), value: classification.applied })
    row.rows.push({ label: t('classificationScope'), value: classification.scope.kind === 'personal' ? t('personal') :
      `${t(classification.scope.kind)} · ${classification.scope.key}` },
    { label: t('withoutEvidence'), value: classification.skipped }, { label: t('failedCount'), value: classification.failed },
    { label: t('active'), value: classification.inFlight })
    if (classificationBusy || classification.state === 'paused') {
      row.reading = `${classification.done}/${classification.total}`
      if (classification.total > 0) row.progress = { value: classification.done, max: classification.total }
    }
    values.set('jobs', row)
  }
  const jobs = values.get('jobs') ?? unknown('jobs')
  jobs.learning = values.get('learning') ?? unknown('learning')
  if (learning.available && learning.value.state === 'failed' && jobs.state !== 'unknown' && jobs.state !== 'checking') jobs.state = 'partial'
  values.set('jobs', jobs)
  return displayed.map(id => values.get(id) ?? unknown(id))
}
