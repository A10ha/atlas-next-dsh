/** 待判断变更的正文对照与显式处理；草稿由插件工作区持有。 @module */
import { useState } from 'react'
import { Button, Checkbox, IconChevronLeftOutlineRegular, Input, Modal, Select } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryEntry, MemoryFactClaim, MemoryFactType, MemoryScope, ProposedKnowledgeLink } from '@deepseek-ai/dsh-atlas-memory/types'
import css from './ProposalReview.module.css'
import { EntitySuggestions, type EntitySuggestionReview } from './EntitySuggestions.tsx'
import { sameEntityScope } from './entity-ui.ts'

/** 可调整的提案内容，不包含审批身份或来源快照。 */
export type ProposalContent = Pick<MemoryEntry, 'title' | 'text' | 'scope'> & {
  kind?: MemoryEntry['kind'] | undefined
  factType?: MemoryFactType | null | undefined
}

/** 显示当前授权提案；undefined 旧值表示新增，null 表示旧版本无法核实。 @param props 对照内容、外部草稿与版本绑定操作。 @returns 提案审阅区。 */
export function ProposalReview({ value, previous, related = [], transition, claim, conflicts, scopeLabel, previousScopeLabel,
  evidence, reason, stale, busy, error,
  draft, onDraft, onAccept, onIgnore, onBlockSource, onClose, renderFactorySlot, entityReview, linkReview,
  canChangeKind, t }: PropsRenderFactories & {
    value: ProposalContent
    related?: readonly MemoryEntry[]
    transition?: { suggested: string | null | undefined; previous?: MemoryEntry; end?: string | undefined } | undefined
    claim?: MemoryFactClaim | undefined
    conflicts?: ((scope: MemoryScope, start: number | undefined, end: number | null | undefined) => MemoryEntry[]) | undefined
    previous: ProposalContent | null | undefined
    scopeLabel: string
    previousScopeLabel?: string | undefined
    evidence: readonly { label: string; quote: string; open?: () => void }[]
    reason?: string | undefined
    stale: boolean
    busy: boolean
    error: string | null
    draft: ProposalContent | null
    onDraft(this: void, value: ProposalContent | null): void
    onAccept(this: void, value: ProposalContent, supportTarget?: Pick<MemoryEntry, 'id' | 'version'>, effectiveFrom?: number,
      replaceTarget?: Pick<MemoryEntry, 'id' | 'version'>, effectiveUntil?: number): Promise<boolean>
    onIgnore(this: void): Promise<boolean>
    onBlockSource(this: void): Promise<boolean>
    onClose(this: void): void
    t: TranslateNS<'atlas.memory'>
    entityReview?: EntitySuggestionReview | undefined
    canChangeKind?: boolean | undefined
    linkReview?: { items: readonly ProposedKnowledgeLink[]
      selected: readonly number[]
      resolve(this: void, endpoint: ProposedKnowledgeLink['from']): string
      onChange(this: void, items: number[]): void } | undefined
  }) {
  const [discarding, setDiscarding] = useState<'close' | 'edit' | null>(null)
  const [expandedEvidence, setExpandedEvidence] = useState<number[]>([])
  const [starts, setStarts] = useState(transition?.suggested == null ? '' : `${transition.suggested}T00:00`)
  const [ends, setEnds] = useState(transition?.end === undefined ? '' : `${transition.end}T00:00`)
  const [dated, setDated] = useState(transition?.suggested !== undefined)
  const [replacement, setReplacement] = useState<Pick<MemoryEntry, 'id' | 'version'>>()
  const effectiveFrom = dated ? Date.parse(starts) : undefined
  const end = dated && replacement === undefined && ends !== '' ? Date.parse(ends) : undefined
  const nextScope = (draft ?? value).scope
  const kinds = ['fact', 'method', 'profile', 'original'] as const
  const factTypes = ['definition', 'conclusion'] as const
  const classification = value.factType != null ? t(`facts.${value.factType}`) :
    value.kind === undefined ? undefined : t(`kind.${value.kind}`)
  const proposedLabel = t(previous === undefined ? 'review.addition' : 'review.after')
  const competing = conflicts?.(nextScope, Number.isFinite(effectiveFrom) ? effectiveFrom : transition?.previous?.validFrom ?? undefined,
    Number.isFinite(end) ? end : transition?.previous?.validUntil) ?? []
  const selected = competing.find(entry => entry.id === replacement?.id && entry.version === replacement.version)
  const prior = transition?.previous ?? selected
  const overlapping = selected === undefined ? competing : competing.filter(entry => entry.id !== selected.id &&
    (selected.validUntil == null || (entry.validFrom ?? -Infinity) < selected.validUntil))
  const invalidTime = effectiveFrom !== undefined && (!Number.isFinite(effectiveFrom) ||
    effectiveFrom <= (prior?.validFrom ?? -Infinity) || effectiveFrom >= (prior?.validUntil ?? Infinity) ||
    prior !== undefined && !sameEntityScope(nextScope, prior.scope) ||
    end !== undefined && (!Number.isFinite(end) || end <= effectiveFrom) ||
    transition?.end !== undefined && prior === undefined && end === undefined)
  const selectedEntitiesStale = entityReview?.selections.some(selection => selection.entityId !== undefined &&
    !entityReview.entities.some(entity => entity.id === selection.entityId && !entity.removed && entity.mergedInto === undefined &&
      sameEntityScope(entity.scope, entityReview.scope) && (entity.revision ?? 1) === selection.ifRevision)) ?? false
  const acceptDisabled = busy || stale || selectedEntitiesStale || evidence.length === 0 || invalidTime || overlapping.length > 0 ||
    replacement !== undefined && selected === undefined
  const close = (): void => {
    if (draft !== null) setDiscarding('close')
    else onClose()
  }
  const dateControls = transition === undefined ? null : <div className={css.dateControls}>
    {transition.suggested === undefined && selected === undefined && <Button type="button" size="sm" variant="ghost" aria-pressed={dated}
      disabled={busy || stale} onClick={() => { setDated(!dated) }}>{t('review.datedChange')}</Button>}
    {dated && <label>{t('review.effectiveFrom')}<Input type="datetime-local" required value={starts} disabled={busy || stale}
      onChange={(event) => { setStarts(event.target.value) }} /></label>}
    {dated && prior === undefined && <label>{t('graph.effectiveUntil')}<Input type="datetime-local" value={ends} disabled={busy || stale}
      onChange={(event) => { setEnds(event.target.value) }} /></label>}
    {dated && (prior !== undefined || invalidTime && starts !== '') && <p className={css.hint}>
      {t(starts !== '' && invalidTime ? 'review.invalidPeriod' : 'review.datedHint')}</p>}
  </div>
  const conflictReview = claim === undefined ? null : <section className={css.context} aria-label={t('review.claim')}>
    <p className={css.hint}>{claim.subject} · {claim.property} · {claim.value}</p>
    {competing.length > 0 && <h3>{t('review.conflicts')}</h3>}
    {competing.map(entry => <section key={entry.id} className={css.evidence}>
      <h4>{entry.title}</h4><p className={css.content}>{entry.text}</p><blockquote>{entry.source.text}</blockquote>
      {transition?.previous === undefined && <Button type="button" size="sm" variant="outline" disabled={busy || stale}
        aria-pressed={selected?.id === entry.id} onClick={() => {
          setReplacement(selected?.id === entry.id ? undefined : { id: entry.id, version: entry.version }); setDated(true)
        }}>
        {t('review.replaceFact')}</Button>}
    </section>)}
  </section>
  const sourceReview = <aside className={css.reviewAside}>
    <section className={css.sourceReview} aria-label={t('evidence')}>
      <h3>{t('evidence')}</h3>
      {evidence.length === 0 ? <p className={css.notice}>{t('review.sourceUnavailable')}</p> : evidence.map((source, index) => {
        const long = source.quote.length > 360 || source.quote.split('\n').length > 4
        const expanded = expandedEvidence.includes(index)
        return <figure className={css.sourceQuote} key={index}>
          <figcaption>{source.label}</figcaption>
          <blockquote className={long && !expanded ? css.excerpt : css.content}>
            {long && !expanded && source.quote.length > 360 ? `${source.quote.slice(0, 360)}…` : source.quote}
          </blockquote>
          {long && <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={() => {
            setExpandedEvidence(expanded ? expandedEvidence.filter(value => value !== index) : [...expandedEvidence, index])
          }}>{t(expanded ? 'review.hideQuote' : 'review.showQuote')}</Button>}
          {source.open !== undefined && <Button variant="outline" size="sm" onClick={source.open}>{t('source.openMessage')}</Button>}
        </figure>
      })}
    </section>
    {entityReview !== undefined && <EntitySuggestions review={entityReview} disabled={busy || stale} t={t} />}
    {linkReview !== undefined && <section className={css.sourceReview} aria-label={t('links.suggested')}>
      <h3>{t('links.suggested')}</h3>
      {linkReview.items.map((link, index) => <figure key={index} className={css.sourceQuote}>
        <Checkbox label={[linkReview.resolve(link.from), t(`links.predicate.${link.predicate}`), linkReview.resolve(link.to)].join(' · ')}
          checked={linkReview.selected.includes(index)} disabled={busy || stale}
          onChange={(enabled) => {
            linkReview.onChange(enabled ? [...linkReview.selected, index] : linkReview.selected.filter(value => value !== index))
          }} />
        <p className={css.content}>{link.detail}</p><blockquote>{link.quote}</blockquote>
      </figure>)}
    </section>}
  </aside>
  const reviewFeedback = <>
    {stale && <p className={css.notice} role="status">{t('review.stale')}</p>}
    {selectedEntitiesStale && <p className={css.notice} role="alert">{t('error.conflict')}</p>}
    {error !== null && <p className={css.error} role="alert">{error}</p>}
  </>
  return <section className={css.review} aria-label={t('review.title')}>
    <header className={css.header}>
      <Button size="sm" variant="ghost" disabled={busy} onClick={close}><IconChevronLeftOutlineRegular size={14} />{t('back')}</Button>
      <h2>{t('review.title')}</h2>
    </header>
    {reason && <p className={css.reason}><strong>{t('review.reason')}</strong>{reason}</p>}
    {draft === null ? <>
      <div className={css.reviewLayout}><div className={css.reviewMain}>
        <div className={css.comparison}>
          {previous !== undefined && <section aria-label={t('review.before')}>
            <header><h3>{t('review.before')}</h3>{previous !== null && <span>{previousScopeLabel ?? scopeLabel}</span>}</header>
            {previous === null ? <p className={css.hint}>{t('review.beforeUnavailable')}</p> : <>
              {previous.title !== previous.text.split('\n')[0] && <h4>{previous.title}</h4>}
              <p className={css.content}>{previous.text}</p>
            </>}
          </section>}
          <section aria-label={proposedLabel}>
            <header><h3>{proposedLabel}</h3><span>{classification === undefined ? scopeLabel : classification + ' · ' + scopeLabel}</span></header>
            {value.title !== value.text.split('\n')[0] && <h4>{value.title}</h4>}
            <p className={css.content}>{value.text}</p>
          </section>
        </div>
        {conflictReview}{dateControls}
        {related.length > 0 && <details className={css.context}>
          <summary>{t('review.related')}</summary>
          {related.map(entry => <section className={css.evidence} key={entry.id}>
            <h3>{entry.title}</h3><p className={css.content}>{entry.text}</p>
            <Button variant="outline" size="sm" disabled={busy || stale || selectedEntitiesStale || evidence.length === 0}
              onClick={() => { void onAccept(value, { id: entry.id, version: entry.version }) }}>{t('review.addEvidence')}</Button>
          </section>)}
        </details>}
      </div>{sourceReview}</div>
      <footer className={css.decisionBar}>
        {reviewFeedback}
        <div className={css.actions}>
          <Button variant="ghost" disabled={busy} onClick={() => { void onIgnore() }}>{t('review.ignore')}</Button>
          <Button variant="ghost" disabled={busy || evidence.length === 0}
            onClick={() => { void onBlockSource() }}>{t('review.blockSource')}</Button>
        </div>
        <div className={css.actions}>
          <Button variant="outline" disabled={busy || stale || evidence.length === 0}
            onClick={() => { onDraft({ title: value.title, text: value.text, scope: value.scope }) }}>{t('review.adjust')}</Button>
          <Button variant="primary" disabled={acceptDisabled}
            onClick={() => { void onAccept(value, undefined, effectiveFrom, replacement, end) }}>{t('review.accept')}</Button>
        </div>
      </footer>
    </> : <form className={css.reviewForm} onSubmit={(event) => {
      event.preventDefault()
      if (!acceptDisabled) void onAccept(draft, undefined, effectiveFrom, replacement, end)
    }}>
      <div className={css.reviewLayout}><div className={css.reviewMain}>
        <fieldset className={css.edit} disabled={busy || stale}>
          <label>{t('text')}<textarea required rows={6} value={draft.text}
            onChange={(event) => { onDraft({ ...draft, text: event.target.value }) }} /></label>
          <label>{t('titleField')}<Input required maxLength={240} value={draft.title}
            onChange={(event) => { onDraft({ ...draft, title: event.target.value }) }} /></label>
          {canChangeKind && <label>{t('kind')}<Select aria-label={t('kind')} value={draft.kind ?? value.kind ?? 'fact'}
            options={kinds.map(kind => ({ value: kind, label: t(`kind.${kind}`) }))}
            onChange={(selected) => {
              const kind = kinds.find(item => item === selected)
              if (kind !== undefined) onDraft({ ...draft, kind, factType: kind === 'fact' ? draft.factType : null })
            }} /></label>}
          {(draft.kind ?? value.kind) === 'fact' && <label>{t('facts.type')}<Select aria-label={t('facts.type')}
            value={(draft.factType === undefined ? value.factType : draft.factType) ?? ''}
            options={[{ value: '', label: t('kind.fact') }, ...factTypes.map(kind => ({ value: kind, label: t(`facts.${kind}`) }))]}
            onChange={(selected) => { onDraft({ ...draft, factType: factTypes.find(item => item === selected) ?? null }) }} /></label>}
          {renderFactorySlot('atlas.memory.scope', { value: draft.scope,
            onChange: (scope) => { onDraft({ ...draft, scope }) }, disabled: busy || stale, compact: true })}
        </fieldset>
        {conflictReview}{dateControls}
      </div>{sourceReview}</div>
      <footer className={`${css.decisionBar} ${css.editDecision}`}>
        {reviewFeedback}
        <div className={css.actions}>
          <Button type="button" variant="outline" disabled={busy} onClick={() => { setDiscarding('edit') }}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" disabled={acceptDisabled}>{t('review.acceptRevision')}</Button>
        </div>
      </footer>
    </form>}
    <Modal open={discarding !== null} title={t('discardTitle')} description={t('discardHint')} closeLabel={t('close')}
      onClose={() => { setDiscarding(null) }} footer={<div className={css.actions}>
        <Button variant="outline" disabled={busy} onClick={() => { setDiscarding(null) }}>{t('keepEditing')}</Button>
        <Button variant="primary" disabled={busy} onClick={() => {
          onDraft(null)
          if (discarding === 'close') onClose()
          setDiscarding(null)
        }}>{t('discard')}</Button>
      </div>} />
  </section>
}
