/** 只读记忆详情和基于已保存版本的独立操作。 @module */
import { methodCheckState } from '@deepseek-ai/dsh-atlas-memory/recall-evidence'
import { useState, type RefObject } from 'react'
import {
  AnchoredPanel, Button, Input, Select, Menu, Modal, Tooltip, extractMarkdownPlainText,
  IconCloseOutlineRegular, IconEditOutlineRegular, IconEllipsisOutlineRegular,
  IconChecklistOutlineRegular, IconFileTextOutlineRegular, IconRotateLeftOutlineRegular, IconClockOutlineRegular,
  IconNetworkOutlineRegular, IconSlidersTwoOutlineRegular, IconTrashOutlineRegular, IconPauseOutlineRegular,
  IconPlayOutlineRegular, IconCheckOutlineRegular, IconLinkOutlineRegular, IconChevronLeftOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryEntity, MemoryEntry, MemorySnapshot, MemoryEditRequest, AtlasEntityId, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryInjected } from './MemoryPage.tsx'
import css from './MemoryPage.module.css'
import detail from './MemoryDetail.module.css'
import { MemoryRelations } from './MemoryRelations.tsx'
import { KnowledgeLinkEditor, KnowledgeLinkList } from './KnowledgeLinks.tsx'
import type { MemoryKnowledgeLinkView } from '@deepseek-ai/dsh-atlas-memory/types'
import { EntityTags, EntityReferences } from './EntityReferences.tsx'
import { MemoryCorrection, type MemoryCorrectionDraft } from './MemoryCorrection.tsx'
import { entityChoiceLabel, sameEntityScope } from './entity-ui.ts'
import { awaitsReview } from './review-list.ts'
import { PracticeText } from './PracticeText.tsx'
import { MemorySourceLinks } from './MemorySourceLinks.tsx'

type DetailView = 'content' | 'source' | 'history' | 'relations' | 'properties' | 'validation' | 'references'

/** 阅读当前记录，来源与变更保留在同一详情区域。 @param props 当前记忆、范围名称和已读库。 @returns 详情检查区。 */
export function MemoryDetail({ entry, state, actions, links, linksLoading, busy, t, onEdit, onCheckMethod, onClose,
  anchorRef, scopeLabel, scopeName }: {
  anchorRef: RefObject<HTMLElement | null>
  entry: MemoryEntry
  state: MemorySnapshot
  actions: Pick<InjectFace<MemoryInjected>, 'onEdit' | 'onRelate' | 'onCancelValidation' | 'onEntityCommand' | 'onOpenSource' | 'onKnowledgeLink'> &
    Partial<Pick<InjectFace<MemoryInjected>, 'onGraph'>>
  links?: readonly MemoryKnowledgeLinkView[] | undefined
  linksLoading?: boolean | undefined
  busy: boolean
  t: TranslateNS<'atlas.memory'>
  scopeLabel?: string
  scopeName?: ((scope: MemoryScope) => string) | undefined
  onCheckMethod?(this: void): void
  onEdit(this: void): void
  onClose(this: void): void
}) {
  const [view, setView] = useState<DetailView>('content')
  const [more, setMore] = useState(false)
  const [forget, setForget] = useState(false)
  const [relating, setRelating] = useState(false)
  const [editingLink, setEditingLink] = useState<MemoryKnowledgeLinkView | null>()
  const [referenceDraft, setReferenceDraft] = useState<AtlasEntityId[]>(entry.entities)
  const [referenceVersion, setReferenceVersion] = useState(entry.version)
  const [draft, setDraft] = useState<MemoryCorrectionDraft | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const close = (): void => {
    if (busy) return
    if (draft !== null && draft.text !== draft.entry.text) setDiscarding(true)
    else onClose()
  }
  const run = (action: MemoryEditRequest['action'], revision?: number): void => {
    void actions.onEdit({ id: entry.id, ifVersion: entry.version, action, ...(revision === undefined ? {} : { revision }) })
  }
  const check = methodCheckState(entry)
  const running = entry.validations.find(probe => probe.status === 'running')
  const currentProbe = entry.validations.filter(probe => probe.revision === entry.revision).at(-1)
  const confirmable = (entry.status !== 'confirmed' || awaitsReview(entry)) && (entry.kind !== 'method' || check !== 'failed')
  const inlineEditable = entry.kind !== 'method' && entry.text.length <= 1000
  const relations = state.relations.filter(value => value.memoryId === entry.id)
  const relevantLinks = (links ?? []).filter(link => sameEntityScope(link.scope, entry.scope) &&
    (link.from.id === entry.id || link.to.id === entry.id || link.evidence.some(proof => proof.memoryId === entry.id)))
  const editorSource = editingLink == null ? entry :
    state.entries.find(row => row.id === editingLink.evidence[0]?.memoryId) ?? entry
  const relatedEntities = state.entities.filter(entity =>
    !entity.removed && entity.mergedInto === undefined && sameEntityScope(entity.scope, entry.scope))
  const showTitle = entry.title.trim() !== '' && entry.title.trim() !== entry.text.trim().split('\n')[0]?.trim()
  const sourceParagraph = (entry.source.text.trim().split(/\n\s*\n/u)[0] as string).trim()
  const sourceExcerpt = sourceParagraph.length > 360 ? `${sourceParagraph.slice(0, 360)}…` : sourceParagraph
  const kindLabel = entry.factType === undefined ? t(`kind.${entry.kind}`) : t(`facts.${entry.factType}`)
  const context = [kindLabel, scopeLabel || t(`scope.${entry.scope.kind}`), t(`status.${entry.status}`),
    ...entry.enabled ? [] : [t('disabled')]].join(' · ')
  const validity = [entry.validFrom == null ? '' : `${t('valid.from')} ${new Date(entry.validFrom).toLocaleString()}`,
    entry.validUntil == null ? '' : `${t('valid.until')} ${new Date(entry.validUntil).toLocaleString()}`].filter(Boolean).join(' · ')
  return <AnchoredPanel anchorRef={anchorRef} className={`${css.inspector} ${detail.panel}`}
    label={t('memoryDetails')} onClose={close}>
    <header className={css.inspectorHeader}>
      <span className={detail.context}>{draft === null && view === 'content' ? context : kindLabel}</span>
      <Tooltip label={t('close')} portal>
        <Button variant="ghost" size="sm" aria-label={t('close')} disabled={busy} onClick={close}>
          <IconCloseOutlineRegular size={16} />
        </Button>
      </Tooltip>
    </header>
    {draft !== null ? <MemoryCorrection draft={draft} currentVersion={entry.version} busy={busy}
      entityTags={<EntityTags scopeLabel={scopeLabel} entities={state.entities} value={entry.entities} scope={entry.scope} t={t} />}
      discarding={discarding} onDiscarding={setDiscarding} onChange={setDraft} onEdit={actions.onEdit}
      onClose={() => { setDraft(null); setDiscarding(false) }} t={t} /> : view === 'content' ? <>
      {showTitle && <h2>{entry.kind === 'method' ? extractMarkdownPlainText(entry.title) : entry.title}</h2>}
      {entry.kind === 'method' ? <PracticeText text={entry.text} t={t} /> : <p className={css.bodyText}>{entry.text}</p>}
      {validity !== '' && <p className={detail.context}>{validity}</p>}
      <EntityTags scopeLabel={scopeLabel} entities={state.entities} value={entry.entities} scope={entry.scope} t={t} />
      {entry.status === 'candidate' && entry.source.text !== entry.text &&
        <blockquote className={detail.excerpt}>{sourceExcerpt}</blockquote>}
      {entry.kind === 'method' && <p className={check === 'failed' ? css.error : detail.context} role={check === 'failed' ? 'alert' : undefined}>{t(`practice.check.${check}`)}</p>}
      {entry.kind === 'method' && currentProbe?.status === 'running' && <p role="status">{t('probe.running')}</p>}
      <div className={css.actions}>
        {confirmable && <Button variant="primary" disabled={busy} onClick={() => { run('confirm') }}>
          <IconCheckOutlineRegular size={16} />{t(entry.kind === 'method' ? 'adopt' : 'confirm')}
        </Button>}
        <Button variant={!confirmable ? 'primary' : 'outline'} disabled={busy} onClick={() => {
          if (!inlineEditable) onEdit()
          else { setDraft({ entry: structuredClone(entry), text: entry.text }); setDiscarding(false) }
        }}>
          <IconEditOutlineRegular size={16} />{t('edit')}
        </Button>
        {entry.kind === 'method' && onCheckMethod && <Button size="sm" variant="outline" onClick={onCheckMethod} disabled={busy}>
          {t('practice.advanced')}
        </Button>}
        {running !== undefined && <Button variant="outline" disabled={busy}
          onClick={() => { void actions.onCancelValidation(running.id) }}>{t('cancelProbe')}</Button>}
        <Button variant="ghost" size="sm" onClick={() => { setView('source') }}><IconFileTextOutlineRegular size={16} />{t('viewSource')}</Button>
        <Menu portal open={more} onClose={() => { setMore(false) }} items={[
          ...(inlineEditable ? [{ id: 'edit', label: t('editor.options'), icon: <IconEditOutlineRegular size={16} /> }] : []),
          { id: 'references', label: t('entity.manageReferences'), icon: <IconNetworkOutlineRegular size={16} /> },
          ...(entry.history.length > 0 ? [{ id: 'history', label: t('viewHistory'), icon: <IconClockOutlineRegular size={16} /> }] : []),
          ...(relations.length > 0 || entry.entities.length > 0 || relatedEntities.length > 1 || actions.onKnowledgeLink !== undefined ?
            [{ id: 'relations', label: t('viewRelations'), icon: <IconNetworkOutlineRegular size={16} /> }] : []),
          ...(entry.validations.length > 0 ? [{ id: 'validation', label: t('validationDetails'), icon: <IconChecklistOutlineRegular size={16} /> }] : []),
          { id: 'properties', label: t('technicalDetails'), icon: <IconSlidersTwoOutlineRegular size={16} /> },
        ]} onSelect={(id) => {
          setMore(false)
          if (id === 'edit') onEdit()
          else if (id === 'references') { setReferenceDraft(entry.entities); setReferenceVersion(entry.version); setView('references') }
          else if (id === 'relations') {
            setView('relations')
            void actions.onGraph?.({ scope: entry.scope, includeCandidates: false })
          }
          else setView(id as 'history' | 'relations' | 'properties' | 'validation')
        }} anchor={<Tooltip label={t('more')} portal>
          <Button variant="ghost" aria-label={t('more')} aria-haspopup="menu" aria-expanded={more}
            disabled={busy} onClick={() => { setMore(!more) }}><IconEllipsisOutlineRegular size={18} /></Button>
        </Tooltip>} />
      </div>
      <div className={detail.statusActions} role="group" aria-label={t('answer.memoryStatus')}>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { run(entry.enabled ? 'disable' : 'enable') }}>
          {entry.enabled ? <IconPauseOutlineRegular size={15} /> : <IconPlayOutlineRegular size={15} />}{t(entry.enabled ? 'disable' : 'enable')}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy || entry.status === 'withdrawn'} onClick={() => { run('withdraw') }}>
          <IconRotateLeftOutlineRegular size={15} />{t('withdraw')}
        </Button>
        <Button size="sm" variant="ghost" className={detail.forget} disabled={busy} onClick={() => { setForget(true) }}>
          <IconTrashOutlineRegular size={15} />{t('forget')}
        </Button>
      </div>
    </> : <>
      <Button variant="ghost" className={detail.back} onClick={() => { setView('content') }}>
        <IconChevronLeftOutlineRegular size={16} />{t('back')}
      </Button>
      {view === 'source' && <section aria-label={t('viewSource')}>
        <h2>{t('viewSource')}</h2>
        <p className={detail.context}>{entry.source.label}</p><blockquote>{entry.source.text}</blockquote>
        <MemorySourceLinks source={entry.source} onOpen={actions.onOpenSource} t={t} />
      </section>}
      {view === 'references' && <section className={css.fields}>
        <EntityReferences scopeLabel={scopeLabel} initiallyOpen entities={state.entities} scope={entry.scope} value={referenceDraft}
          onChange={setReferenceDraft} disabled={busy} t={t} />
        {referenceVersion !== entry.version && <p role="alert">{t('error.conflict')}</p>}
        <div className={css.actions}>
          <Button variant="primary" disabled={busy || referenceVersion !== entry.version || JSON.stringify(referenceDraft) === JSON.stringify(entry.entities)} onClick={() => {
            void actions.onEntityCommand({ action: 'references', memoryId: entry.id, ifVersion: referenceVersion, entities: referenceDraft })
              .then((saved) => { if (saved) setView('content') })
          }}>{t('revise')}</Button>
          <Button variant="outline" disabled={busy} onClick={() => { setReferenceDraft(entry.entities); setView('content') }}>{t('cancel')}</Button>
        </div>
      </section>}
      {view === 'history' && <section aria-label={t('viewHistory')}>
        <h2>{t('viewHistory')}</h2>
        {entry.history.toReversed().map(version => <article className={css.probe} key={version.revision}>
          <div className={detail.row}>
            <h3>{t('version')} {version.revision}</h3>
            <Button variant="outline" disabled={busy} onClick={() => { run('rollback', version.revision) }}><IconRotateLeftOutlineRegular size={16} />{t('rollback')}</Button>
          </div>
          {version.title !== undefined && version.title.trim() !== version.text.trim().split('\n')[0]?.trim() && <h3>{version.title}</h3>}
          {version.scope !== undefined && <p className={detail.context}>{scopeName?.(version.scope) ?? t(`scope.${version.scope.kind}`)}</p>}
          <p className={css.bodyText}>{version.text}</p>
          <p className={detail.context}>{version.source.label}</p><blockquote>{version.source.text}</blockquote>
          <MemorySourceLinks source={version.source} onOpen={actions.onOpenSource} t={t} />
        </article>)}
      </section>}
      {view === 'properties' && <section aria-label={t('technicalDetails')}>
        <h2>{t('technicalDetails')}</h2>
        <dl className={css.metadata}>
          <dt>{t('scope')}</dt>
          <dd>{t(`scope.${entry.scope.kind}`)}{entry.scope.kind !== 'personal' && <code>{entry.scope.key}</code>}</dd>
          <dt>{t('version')}</dt><dd>{entry.revision}</dd>
          {entry.entities.length > 0 && <>
            <dt>{t('entity.references')}</dt><dd>{entry.entities.map((id) => {
              const entity = state.entities.find(value => value.id === id && !value.removed)
              return entity === undefined ? t('entity.referenceUnavailable') : entityChoiceLabel(entity, t)
            }).join(' · ')}</dd>
          </>}
        </dl>
      </section>}
      {view === 'relations' && <section className={detail.relations} aria-label={t('viewRelations')}>
        <h2>{t('viewRelations')}</h2>
        <MemoryRelations scopeLabel={scopeLabel} entry={entry} entities={state.entities} relations={relations} t={t} />
        {linksLoading && <p role="status">{t('loading')}</p>}
        <KnowledgeLinkList links={relevantLinks} onOpen={actions.onOpenSource} busy={busy} t={t}
          onEdit={actions.onKnowledgeLink === undefined ? undefined : setEditingLink}
          onRemove={actions.onKnowledgeLink === undefined ? undefined : (link) => {
            void actions.onKnowledgeLink?.({ action: 'remove', id: link.id, ifRevision: link.revision })
          }} />
        {actions.onKnowledgeLink !== undefined && entry.enabled && entry.status === 'confirmed' &&
          <Button variant="outline" disabled={busy} onClick={() => { setEditingLink(null) }}>
            <IconLinkOutlineRegular size={16} />{t('links.add')}
          </Button>}
        {actions.onKnowledgeLink === undefined && relatedEntities.length > 1 && <Button variant="outline" disabled={busy} onClick={() => { setRelating(true) }}>
          <IconLinkOutlineRegular size={16} />{t('addRelation')}
        </Button>}
      </section>}
      {view === 'validation' && <section aria-label={t('validationDetails')}>
        <h2>{t('validationDetails')}</h2>
        {entry.validations.toReversed().map(probe => <article className={css.probe} key={probe.id}>
          <h3>{t(`probe.${probe.status}`)} · {t('version')} {probe.revision}</h3>
          <p>{probe.prompt}</p><pre>{probe.output}</pre>
          <p className={detail.context}>{t('usage')}: {probe.inputTokens} / {probe.outputTokens}</p>
          {probe.status === 'running' && <Button variant="outline" disabled={busy}
            onClick={() => { void actions.onCancelValidation(probe.id) }}>{t('cancelProbe')}</Button>}
        </article>)}
      </section>}
    </>}
    <Modal open={forget} title={t('forgetTitle')} description={t('forgetDescription')} closeLabel={t('close')}
      onClose={() => { setForget(false) }} footer={<div className={css.actions}>
        <Button variant="outline" disabled={busy} onClick={() => { setForget(false) }}>{t('cancel')}</Button>
        <Button variant="primary" disabled={busy} onClick={() => { run('forget') }}>{t('forget')}</Button>
      </div>} />
    {relating && <RelationEditor entry={entry} entities={relatedEntities} actions={actions} t={t} busy={busy}
      onClose={() => { setRelating(false) }} />}
    {editingLink !== undefined && actions.onKnowledgeLink !== undefined &&
      <KnowledgeLinkEditor entry={editorSource} state={state} existing={editingLink ?? undefined} t={t} busy={busy}
        onSave={actions.onKnowledgeLink} onClose={() => { setEditingLink(undefined) }} />}
  </AnchoredPanel>
}

function RelationEditor({ entry, entities, actions, t, busy, onClose }: {
  entry: MemoryEntry
  entities: readonly MemoryEntity[]
  actions: Pick<InjectFace<MemoryInjected>, 'onRelate'>
  t: TranslateNS<'atlas.memory'>
  busy: boolean
  onClose(this: void): void
}) {
  const initialFrom = entry.entities.find(id => entities.some(entity => entity.id === id)) ?? ''
  const [from, setFrom] = useState<string>(initialFrom)
  const [to, setTo] = useState('')
  const [label, setLabel] = useState('')
  const [failed, setFailed] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const close = (): void => {
    if (busy) return
    if (from !== initialFrom || to !== '' || label !== '') setDiscarding(true)
    else onClose()
  }
  return <><Modal open title={t('addRelation')} closeLabel={t('close')} onClose={close}>
    <form className={css.fields} onSubmit={(event) => {
      event.preventDefault()
      void actions.onRelate({ from: from as AtlasEntityId, to: to as AtlasEntityId, label, memoryId: entry.id })
        .then((saved) => { if (saved) onClose(); else setFailed(true) })
    }}>
      <fieldset className={css.fields} disabled={busy}>
        <label>{t('from')}<Select required aria-label={t('from')} value={from} onChange={setFrom} placeholder={t('chooseEntity')}
          options={entities.map(entity => ({ value: entity.id, label: entityChoiceLabel(entity, t) }))} /></label>
        <label>{t('to')}<Select required aria-label={t('to')} value={to} onChange={setTo} placeholder={t('chooseEntity')}
          options={entities.map(entity => ({ value: entity.id, label: entityChoiceLabel(entity, t) }))} /></label>
        <label>{t('relation')}<Input required value={label} onChange={(event) => { setLabel(event.target.value) }} /></label>
      </fieldset>
      <p className={css.meta}>{t('evidence')}: {entry.title} · {t('version')} {entry.revision}</p>
      {failed && <p role="alert">{t('error.invalid')}</p>}
      <div className={css.actions}>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>{t('cancel')}</Button>
        <Button type="submit" variant="primary" disabled={busy || from === '' || to === ''}>{t('addRelation')}</Button>
      </div>
    </form>
  </Modal><Modal open={discarding} title={t('discardTitle')} description={t('discardHint')} closeLabel={t('close')}
    onClose={() => { setDiscarding(false) }} footer={<div className={css.actions}>
      <Button variant="outline" onClick={() => { setDiscarding(false) }}>{t('keepEditing')}</Button>
      <Button variant="primary" onClick={onClose}>{t('discard')}</Button>
    </div>} /></>
}
