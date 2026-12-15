/** 待审核页签展示候选条目、学习提案和近期变化。 @module */
import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasMemoryId, MemorySnapshot, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import { canSupportProposal } from '@deepseek-ai/dsh-atlas-memory/recall-evidence'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MemoryInjected } from './MemoryPage.tsx'
import type { MemoryView } from './controller.ts'
import type { reviewList } from './review-list.ts'
import { ProposalReview } from './ProposalReview.tsx'
import { bindMemoryClaim, conflictingMemoryFacts } from '@deepseek-ai/dsh-atlas-memory/recall-evidence'
import { sameEntityScope, suggestedEntitySelections } from './entity-ui.ts'
import css from './GovernanceView.module.css'

/** 列表只读权威提案与回执，所有写入保留版本检查。 @param props 当前库与插件持有的审阅草稿。 @returns 治理集合或提案对照。 */
export function GovernanceView({ catalog, pending, section, workspace, actions, busy, error, onClose, onViewMemory,
  scopeName, sessionName, renderFactorySlot, t }: PropsRenderFactories & {
    catalog: MemorySnapshot
    pending: ReturnType<typeof reviewList>
    section: 'pending' | 'changes'
    workspace: MemoryView['reviewWorkspace']
    actions: Pick<InjectFace<MemoryInjected>, 'onReview' | 'onReviewWorkspace' | 'onEdit' | 'onOpenSource'>
    busy: boolean
    error: string | null
    onClose(this: void): void
    onViewMemory(this: void, id: AtlasMemoryId): void
    scopeName(this: void, scope: MemoryScope): string
    sessionName(this: void, id: SessionId): string | undefined
    t: TranslateNS<'atlas.memory'>
  }) {
  const [visible, setVisible] = useState(20)
  const governance = catalog.governance
  const proposal = governance?.proposals.find(value => value.id === workspace?.id)
  if (governance !== undefined && workspace !== undefined && proposal !== undefined) {
    const batch = governance.batches.find(value => value.id === proposal.batchId)
    const target = catalog.entries.find(value => value.id === proposal.targetId)
    const previous = proposal.change === 'create' ? undefined : target?.version === proposal.ifVersion ? target : null
    const stale = proposal.status !== 'pending' || batch === undefined || batch.policyRevision !== governance.policyRevision ||
      batch.exclusionRevision !== governance.exclusionRevision || previous === null
    const sources = batch?.sources
    const entitySelections = workspace.entitySelections ?? suggestedEntitySelections(proposal.entitySuggestions ?? [],
      catalog.entities, workspace.draft?.scope ?? proposal.scope)
    const evidence = proposal.citations.every(citation => sources?.some(source => source.id === citation.sourceId)) ?
      proposal.citations.map((citation) => {
        const source = sources?.find(value => value.id === citation.sourceId)
        const title = source?.kind === 'conversation' ? sessionName(source.sessionId) : undefined
        const open = actions.onOpenSource
        return { quote: citation.quote, label: source?.kind === 'conversation' ?
          title ?? t('review.conversationSource') : t('review.materialSource'),
        ...(source?.kind === 'conversation' && open !== undefined ? { open: () => { open(source) } } : {}) }
      }) : []
    const claim = proposal.claim
    return <ProposalReview key={proposal.id} value={{ title: proposal.title, text: proposal.text, scope: proposal.scope,
      kind: proposal.kind, factType: proposal.factType }}
    canChangeKind={proposal.change === 'create' && proposal.claim === undefined && proposal.effectiveDate === undefined}
    transition={proposal.change === 'revise' && proposal.kind === 'fact' && previous?.status === 'confirmed' && previous.enabled ?
      { suggested: proposal.effectiveDate, previous } : proposal.change === 'create' && proposal.claim !== undefined ?
        { suggested: proposal.effectiveDate, end: proposal.endDate } : undefined}
    claim={claim}
    conflicts={claim === undefined ? undefined : (scope, start, end) => {
      const fact = bindMemoryClaim(catalog, scope, claim)
      return fact === undefined ? [] : conflictingMemoryFacts(catalog, scope, fact, { validFrom: start, validUntil: end })
        .filter(entry => entry.id !== previous?.id)
    }}
    related={batch && !stale ? catalog.entries.filter(entry => canSupportProposal(entry, proposal, batch)) : []}
    previous={previous} scopeLabel={scopeName(proposal.scope)}
    {...(previous == null ? {} : { previousScopeLabel: scopeName(previous.scope) })}
    evidence={evidence} reason={proposal.reason} stale={stale} busy={busy} error={error} draft={workspace.draft}
    {...(proposal.entitySuggestions === undefined || proposal.entitySuggestions.length === 0 ? {} : { entityReview: {
      suggestions: proposal.entitySuggestions, entities: catalog.entities, scope: workspace.draft?.scope ?? proposal.scope,
      selections: entitySelections, onSelection: (entitySelections) => {
        actions.onReviewWorkspace({ ...workspace, entitySelections })
      },
    } })}
    {...(proposal.linkSuggestions === undefined || proposal.linkSuggestions.length === 0 ||
        workspace.draft !== null && (!sameEntityScope(workspace.draft.scope, proposal.scope) ||
          workspace.draft.kind !== undefined && workspace.draft.kind !== proposal.kind) ? {} : { linkReview: {
        items: proposal.linkSuggestions, selected: workspace.linkSelections ?? [],
        resolve: endpoint => endpoint.kind === 'entity' ? endpoint.name : endpoint.kind === 'proposed-method' ?
          t('links.proposedMethod') : catalog.entries.find(entry => entry.id === endpoint.id)?.title ?? t('review.beforeUnavailable'),
        onChange: (linkSelections) => { actions.onReviewWorkspace({ ...workspace, linkSelections }) },
      } })}
    onDraft={(draft) => { actions.onReviewWorkspace({ ...workspace, draft,
      ...(draft !== null && !sameEntityScope(draft.scope, workspace.draft?.scope ?? proposal.scope)
        ? { entitySelections: undefined, linkSelections: undefined } : {}),
      ...(draft?.kind !== undefined && draft.kind !== proposal.kind ? { linkSelections: undefined } : {}) }) }}
    onAccept={async (revision, supportTarget, effectiveFrom, replaceTarget, effectiveUntil) => {
      const { title, text, scope, kind, factType } = revision
      const saved = await actions.onReview({ id: proposal.id, ifPolicyRevision: governance.policyRevision, action: 'accept',
        ...(supportTarget ? { supportTarget } : { revision: { title, text, scope,
          ...(kind === undefined || kind === proposal.kind ? {} : { kind }),
          ...(factType === undefined || factType === proposal.factType ? {} : { factType }) } }),
        entitySelections, ...(workspace.linkSelections === undefined ? {} : { linkSelections: workspace.linkSelections }),
        ...(effectiveFrom === undefined ? {} : { effectiveFrom }),
        ...(replaceTarget === undefined ? {} : { replaceTarget }),
        ...(effectiveUntil === undefined ? {} : { effectiveUntil }) })
      if (saved) actions.onReviewWorkspace(undefined)
      return saved
    }} onIgnore={async () => {
      const saved = await actions.onReview({ id: proposal.id, ifPolicyRevision: governance.policyRevision, action: 'ignore' })
      if (saved) actions.onReviewWorkspace(undefined)
      return saved
    }} onBlockSource={async () => {
      const saved = await actions.onReview({ id: proposal.id, ifPolicyRevision: governance.policyRevision, action: 'block-source' })
      if (saved) actions.onReviewWorkspace(undefined)
      return saved
    }} onClose={() => { actions.onReviewWorkspace(undefined) }} renderFactorySlot={renderFactorySlot} t={t} />
  }
  const changes = governance?.changes.toReversed() ?? []
  const rows = section === 'pending' ? pending : changes
  return <section className={css.collection} aria-label={t(section === 'pending' ? 'review.pending' : 'changes.title')}>
    {section === 'changes' && <header className={css.header}>
      <Button variant="ghost" onClick={onClose}>{t('back')}</Button><h2>{t('changes.title')}</h2>
    </header>}
    {governance === undefined && <p role="status">{t('learning.unavailable')}</p>}
    {workspace !== undefined && proposal === undefined && <p role="status">{t('review.unavailable')} <Button variant="ghost" onClick={() => { actions.onReviewWorkspace(undefined) }}>{t('back')}</Button></p>}
    {rows.length === 0 && <p className={css.hint}>{t(section === 'pending' ? 'review.empty' : 'changes.empty')}</p>}
    {section === 'pending' ? <ul className={css.list}>{pending.slice(0, visible).map(row => <li key={`${row.kind}:${row.value.id}`}>
      <button className={css.proposal} type="button" data-memory-id={row.kind === 'entry' ? row.value.id : undefined}
        onClick={() => {
          if (row.kind === 'entry') onViewMemory(row.value.id)
          else actions.onReviewWorkspace({ id: row.value.id, draft: null })
        }}>
        <strong>{row.value.title || t('review.staleTitle')}</strong>
        <span className={css.hint}>{t(`kind.${row.value.kind}`)} · {scopeName(row.value.scope)}
          {row.value.status === 'stale' && ` · ${t('review.staleTitle')}`}</span>
        {row.value.text && row.value.text !== row.value.title && <span className={css.excerpt}>{row.value.text}</span>}
      </button>
    </li>)}</ul> : <ul className={css.list}>{changes.slice(0, visible).map((change) => {
      const entry = catalog.entries.find(value => value.id === change.entryId)
      const readable = entry !== undefined && entry.status !== 'forgotten'
      const undo = change.undo
      const reversible = readable && undo !== undefined && entry.version === change.version
      return <li className={css.change} key={change.id}>
        <div className={css.summary}>
          <span>{readable ? entry.title : t(change.action === 'forget' ? 'changes.forgotten' : 'changes.unavailable')}</span>
          <span className={css.hint}>{t(`changes.action.${change.action}`)} · {t(`changes.basis.${change.basis}`)}</span>
        </div>
        <div className={css.actions}>
          {readable && <Button variant="ghost" size="sm" onClick={() => { onViewMemory(entry.id) }}>{t('viewDetails')}</Button>}
          {reversible && <Button variant="outline" size="sm" disabled={busy} onClick={() => {
            void actions.onEdit({ id: change.entryId, ifVersion: change.version, action: undo.action,
              ...(undo.revision === undefined ? {} : { revision: undo.revision }) })
          }}>{t('changes.undo')}</Button>}
        </div>
      </li>
    })}</ul>}
    {rows.length > visible && <Button variant="ghost" onClick={() => { setVisible(visible + 20) }}>{t('changes.more')}</Button>}
    {error !== null && <p className={css.error} role="alert">{error}</p>}
  </section>
}
