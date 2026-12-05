/** 原生记忆工具行读取持久回执身份，不解析或重放会话日志。 @module */
import { Button, DisclosureRow, IconBrainOutlineRegular, TextShimmer, extractMarkdownPlainText } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { MemoryResult } from '@deepseek-ai/dsh-atlas-memory/types'
import { methodCheckState } from '@deepseek-ai/dsh-atlas-memory/recall-evidence'
import type { MemoryInjected } from './MemoryPage.tsx'
import { entityChoiceLabel } from './entity-ui.ts'
import css from './MemoryToolView.module.css'
import { PracticeText } from './PracticeText.tsx'

const failureCodes = [
  'not-found', 'conflict', 'invalid', 'validation-required', 'feedback-required', 'capture-disabled',
  'preparation-failed', 'unsupported-method', 'cancelled', 'permission-denied', 'authorization-required',
  'source-unavailable', 'excluded', 'temporary', 'policy-changed',
] satisfies Extract<MemoryResult<never>, { ok: false }>['code'][]

/** 显示实际保存的知识并只撤销未被后续操作改变的版本。 @param props 原生调用阶段、当前库与版本操作。 @returns 原生工具回执行。 */
export function MemoryToolView(props: ToolCallViewProps & PropsLocale<'atlas.memory'> &
  InjectFace<Pick<MemoryInjected, 'hooks' | 'onEdit'>>) {
  const { t } = props
  const view = props.useMemory(value => value)
  const workspaces = props.useWorkspaces(value => value.items)
  const sessions = props.useSessions(value => value.byId)
  const { expanded, toggle } = props.useDisclosure()
  const settled = props.phase === 'result' ? props.block : null
  const meta = settled?.meta
  const rawError = typeof meta === 'object' && meta !== null && 'atlasMemoryErrorCode' in meta ? meta.atlasMemoryErrorCode : undefined
  const errorCode = failureCodes.find(code => code === rawError)
  const receiptId = typeof meta === 'object' && meta !== null && 'atlasMemoryReceiptId' in meta &&
    typeof meta.atlasMemoryReceiptId === 'string' ? meta.atlasMemoryReceiptId : undefined
  const receipt = view.catalog?.governance?.changes.find(value => value.id === receiptId)
  const inspectId = typeof meta === 'object' && meta !== null && 'atlasMemoryInspectId' in meta &&
    typeof meta.atlasMemoryInspectId === 'string' ? meta.atlasMemoryInspectId : undefined
  const entry = view.catalog?.entries.find(value => value.id === (receipt?.entryId ?? inspectId))
  const failed = rawError !== undefined || settled?.isError === true
  const readable = entry !== undefined && entry.status !== 'forgotten' && !failed
  const forgotten = !failed && (receipt?.action === 'forget' || entry?.status === 'forgotten')
  const undo = receipt?.undo
  const reversible = receipt !== undefined && readable && undo !== undefined && entry.version === receipt.version
  const scopeLabel = !readable ? '' : entry.scope.kind === 'project' ?
    workspaces.find(workspace => entry.scope.kind === 'project' && workspace.path === entry.scope.key)?.title || t('scope.project') :
    entry.scope.kind === 'session' ? sessions[entry.scope.key]?.displayTitle || t('scope.session') : t('scope.personal')
  const action = props.block.args.text('action')
  const remembers = action === 'teach' || action === 'capture' || action === 'remember-answer'
  const entityAction = action === 'entities' || action === 'entity-create' || action === 'entity'
  const entityIds = typeof meta === 'object' && meta !== null && 'atlasMemoryEntityIds' in meta &&
    Array.isArray(meta.atlasMemoryEntityIds) ? meta.atlasMemoryEntityIds.filter((id): id is string => typeof id === 'string') :
    entityAction && readable ? entry.entities : []
  const entities = view.catalog?.entities.filter(entity => entityIds.includes(entity.id) && !entity.removed) ?? []
  const authorization = t(action === 'forget' ? 'receipt.clarifyForget' : action === 'correct' ? 'receipt.clarifyCorrect' :
    action === 'scope' ? 'receipt.clarifyScope' : action === 'disable' || action === 'enable' ? 'receipt.clarifyEnabled' : 'error.authorization-required')
  const summary = errorCode === 'authorization-required' ? authorization : errorCode !== undefined ? t(`error.${errorCode}`) : rawError !== undefined ? t('error.generic') :
    settled?.isError === true ? t('receipt.failed') : readable && entry.kind === 'method' &&
      receipt?.version === entry.version && (entry.status === 'candidate' || entry.status === 'confirmed') &&
      remembers ? t(entry.status === 'candidate' ? 'status.candidate' : 'practice.remembered') : receipt !== undefined ?
        t(`changes.action.${receipt.action}`) :
        settled === null ? t('receipt.running') : entityAction ?
          t(action === 'entities' ? 'entity.tool.search' : action === 'entity-create' ? 'entity.tool.create' : 'entity.tool.manage') : t('receipt.completed')
  return <DisclosureRow icon={<IconBrainOutlineRegular size={14} />} title={t(entityAction ? 'entity.tool.title' : 'receipt.title')}
    open={expanded} expandable={props.phase !== 'preparing'} onToggle={toggle} running={settled === null}
    expandOnRowClick keepContentWhenOpen collapsedContent={<><span className={css.separator} data-shimmer-decoration aria-hidden="true" />
      <span className={css.summary} data-error={failed || undefined}><TextShimmer>{summary}{readable &&
        receipt?.version === entry.version &&
        remembers ? ' · ' + t(`answer.scope.${entry.scope.kind}`) : ''}</TextShimmer></span></>}
    headerAccessory={reversible ?
      <Button variant="ghost" size="sm" disabled={view.busy} onClick={() => {
        void props.onEdit({ id: receipt.entryId, ifVersion: receipt.version, action: undo.action,
          ...(undo.revision === undefined ? {} : { revision: undo.revision }) })
      }}>{t('changes.undo')}</Button> : undefined}>
    <div className={css.body}>
      <div className={css.card}>
        {entityAction && settled !== null && !failed ? <section aria-label={t('entity.tool.title')}>
          {entities.length === 0 ? <p className={css.hint}>{t(entityIds.length === 0 ? 'noEntityMatches' : 'entity.referenceUnavailable')}</p> :
            entities.map(entity => <p key={entity.id} className={css.text}>{entityChoiceLabel(entity, t)}</p>)}
        </section> : readable ? <section aria-label={t('receipt.currentKnowledge')}>
          {receipt !== undefined && entry.version !== receipt.version && <p className={css.hint}>{t('receipt.changed')}</p>}
          {(entry.kind !== 'method' || entry.title.trim() !== entry.text.trim().split('\n')[0]?.trim()) &&
            <p className={css.title}>{entry.kind === 'method' ? extractMarkdownPlainText(entry.title) : entry.title}</p>}
          <p className={css.hint}>{scopeLabel} · {t(`status.${entry.status}`)}{!entry.enabled && ` · ${t('disabled')}`}</p>
          {entry.kind === 'method' ? <PracticeText text={entry.text} t={t} /> : <p className={css.text}>{entry.text}</p>}
          {entry.kind === 'method' && <>
            <p className={css.hint}>{t(`practice.check.${methodCheckState(entry)}`)}</p>
            <details><summary>{t('viewSource')}</summary><blockquote className={css.text}>{entry.source.text}</blockquote></details>
            {entry.status === 'candidate' && receipt?.version === entry.version && methodCheckState(entry) !== 'failed' &&
              <Button variant="primary" size="sm" disabled={view.busy} onClick={() => {
                void props.onEdit({ id: entry.id, ifVersion: entry.version, action: 'confirm' })
              }}>{t('adopt')}</Button>}
          </>}
        </section> : <p className={css.text}>{failed ? summary : forgotten ? t('receipt.forgotten') :
          receiptId !== undefined || inspectId !== undefined ? t('receipt.unavailable') : summary}</p>}
      </div>
      {props.inspect !== undefined && <Button variant="ghost" size="sm" onClick={props.inspect}>{t('receipt.inspect')}</Button>}
    </div>
  </DisclosureRow>
}
