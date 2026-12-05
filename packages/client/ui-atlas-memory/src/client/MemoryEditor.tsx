/** 记忆创建与修订共用的内容编辑工作区。 @module */
import { useState } from 'react'
import {
  Button, Input, Select, Modal, Tooltip,
  IconInfoOutlineRegular, IconCheckOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasEntityId, MemoryEntity, MemoryEntry, MemoryKind, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryInjected } from './MemoryPage.tsx'
import type { MethodWorkspace } from './method-draft.ts'
import { EntityReferences } from './EntityReferences.tsx'
import { localDateTime, sameEntityScope } from './entity-ui.ts'
import entityCss from './EntityManagement.module.css'
import css from './MemoryPage.module.css'

/** 编辑已保存快照；原始来源只读，确认和失效操作留在详情。 @param props 当前版本与提交操作。 @returns 编辑工作区。 */
export function MemoryEditor({ entry, entities, scopeName, kind: initialKind, busy, error, onCreate, onEdit, onClose, onAdvanced,
  teaching, onTeaching, renderFactorySlot, t }: PropsRenderFactories & {
    entry: MemoryEntry | null
    entities: readonly MemoryEntity[]
    scopeName?: (scope: MemoryScope) => string
    kind: MemoryKind
    busy: boolean
    error: string | null
    onCreate: MemoryInjected['onCreate']
    onEdit: MemoryInjected['onEdit']
    onClose(this: void): void
    onAdvanced?: (() => void) | undefined
    teaching?: MethodWorkspace['teaching']
    onTeaching?: ((value: NonNullable<MethodWorkspace['teaching']>) => void) | undefined
    t: TranslateNS<'atlas.memory'>
  }) {
  const [text, setText] = useState(teaching?.text ?? entry?.text ?? '')
  const [title, setTitle] = useState(teaching?.title ?? entry?.title ?? '')
  const [source, setSource] = useState(entry?.source.text ?? '')
  const [sourceLabel, setSourceLabel] = useState(entry?.source.label ?? t('manualSource'))
  const [kind, setKind] = useState(initialKind)
  const [scope, setScope] = useState<MemoryScope>(teaching?.scope ?? entry?.scope ?? { kind: 'personal' })
  const [scopeChosen, setScopeChosen] = useState(teaching?.scopeChosen ?? entry !== null)
  const [candidate, setCandidate] = useState(false)
  const [selectedEntities, setSelectedEntities] = useState<AtlasEntityId[]>(entry?.entities ?? [])
  const [validFrom, setValidFrom] = useState(localDateTime(entry?.validFrom))
  const [validUntil, setValidUntil] = useState(localDateTime(entry?.validUntil))
  const [discarding, setDiscarding] = useState(false)
  const dirty = text !== (entry?.text ?? '') || source !== (entry?.source.text ?? '') ||
    sourceLabel !== (entry?.source.label ?? t('manualSource')) || title !== (entry?.title ?? '') ||
    kind !== initialKind || JSON.stringify(scope) !== JSON.stringify(entry?.scope ?? { kind: 'personal' }) || candidate ||
    JSON.stringify(selectedEntities) !== JSON.stringify(entry?.entities ?? []) || validFrom !== localDateTime(entry?.validFrom) ||
    validUntil !== localDateTime(entry?.validUntil)
  const invalidTime = validFrom !== '' && validUntil !== '' && Date.parse(validUntil) <= Date.parse(validFrom)
  const canSave = !busy && !invalidTime && text.trim() !== '' && scopeChosen &&
    (scope.kind === 'personal' || scope.key !== '') && (entry === null || dirty)
  const heading = t(kind === 'method' ? entry === null ? 'newMethod' : 'kind.method' : entry !== null ? 'editMemory' : 'newMemory')
  const close = (): void => {
    if (dirty) setDiscarding(true)
    else onClose()
  }
  return <section className={`${css.editor} ${css.recordEditor}`} aria-label={heading}>
    <header className={css.editorHeader}>
      <h1>{heading}</h1>
    </header>
    <form onSubmit={(event) => {
      event.preventDefault()
      if (!canSave) return
      const savedTitle = title.trim() || text.trim().split('\n')[0]?.slice(0, 120) || t('newMemory')
      const times = {
        validFrom: validFrom === localDateTime(entry?.validFrom) ? entry?.validFrom ?? null : validFrom === '' ? null : Date.parse(validFrom),
        validUntil: validUntil === localDateTime(entry?.validUntil) ? entry?.validUntil ?? null : validUntil === '' ? null : Date.parse(validUntil),
      }
      const request = entry === null ? onCreate({ kind, scope, title: savedTitle, text,
        source: { text: source || text, label: sourceLabel.trim() || t('manualSource') }, candidate, entities: selectedEntities, ...times }) :
        onEdit({ id: entry.id, ifVersion: entry.version, action: 'revise', text, title: savedTitle, scope, source: entry.source,
          entities: selectedEntities, ...(kind === 'method' ? { adoptMethod: true as const } : {}), ...times })
      void request.then((saved) => { if (saved) onClose() })
    }}>
      <fieldset disabled={busy} className={`${css.fields} ${css.recordFields}`}>
        <label>{t(kind === 'method' ? 'practice.content' : 'text')}<textarea required maxLength={32000} rows={kind === 'method' ? 6 : 4} value={text} placeholder={kind === 'method' ? t('practice.contentHint') : undefined} onChange={(event) => { setText(event.target.value); onTeaching?.({ text: event.target.value, title, scope, scopeChosen }) }} /></label>
        {kind === 'method' && <p className={css.meta}>{t('practice.guidance')}</p>}
        <div className={css.editorScope}>
          <span aria-hidden="true">{t('scope')}</span>
          {renderFactorySlot('atlas.memory.scope', { value: scope, onChange: (value) => {
            if (!sameEntityScope(scope, value)) setSelectedEntities([])
            setScope(value); setScopeChosen(true)
            onTeaching?.({ text, title, scope: value, scopeChosen: true })
          }, disabled: busy, compact: true, unselected: !scopeChosen })}
        </div>
        <EntityReferences entities={entities} scope={scope} scopeLabel={scopeName?.(scope)} value={selectedEntities}
          onChange={setSelectedEntities} disabled={busy} t={t} />
        <details className={css.editorOptions}><summary>{t('editor.options')}</summary>
          <div className={css.fields}>
            <label>{t('titleField')}<Input value={title} placeholder={t('autoTitle')}
              onChange={(event) => {
                setTitle(event.target.value); onTeaching?.({ text, title: event.target.value, scope, scopeChosen })
              }} /></label>
            {entry === null && kind !== 'method' && <>
              <label>{t('kind')}<Select aria-label={t('kind')} value={kind}
                onChange={(value) => { setKind(value as MemoryKind) }}
                options={(['original', 'fact', 'profile'] as const).map(value => ({ value, label: t(`kind.${value}`) }))} /></label>
              <label>{t('saveAs')}<Select aria-label={t('saveAs')} value={candidate ? 'candidate' : 'confirmed'}
                onChange={(value) => { setCandidate(value === 'candidate') }}
                options={(['confirmed', 'candidate'] as const).map(value => ({ value, label: t(`status.${value}`) }))} /></label>
            </>}
            <details><summary>{t(entry === null ? 'evidence' : 'viewSource')}</summary>
              {entry === null ? <div className={css.fields}>
                <label>{t('source')}<textarea rows={4} value={source} onChange={(event) => { setSource(event.target.value) }} /></label>
                <label>{t('sourceLabel')}<Input value={sourceLabel} placeholder={t('manualSource')}
                  onChange={(event) => { setSourceLabel(event.target.value) }} /></label>
                <div><Tooltip label={t('manualEvidenceHint')} openOnClick portal>
                  <Button type="button" size="sm" variant="ghost" aria-label={t('sourceHelp')}>
                    <IconInfoOutlineRegular size={16} />
                  </Button>
                </Tooltip></div>
              </div> : <div>
                <p className={css.meta}>{entry.source.label}</p><blockquote className={css.bodyText}>{entry.source.text}</blockquote>
              </div>}
            </details>
            <details><summary>{t('valid.title')}</summary><div className={entityCss.fields}>
              <label>{t('valid.from')}<Input type="datetime-local" value={validFrom}
                onChange={(event) => { setValidFrom(event.target.value) }} /></label>
              <label>{t('valid.until')}<Input type="datetime-local" value={validUntil}
                onChange={(event) => { setValidUntil(event.target.value) }} /></label>
            </div><p className={entityCss.hint}>{t('valid.hint')}</p></details>
          </div>
        </details>
      </fieldset>
      {onAdvanced !== undefined && <Button type="button" variant="ghost" disabled={busy || dirty} onClick={onAdvanced}>{t('practice.advanced')}</Button>}
      {invalidTime && <p className={css.error} role="alert">{t('valid.invalid')}</p>}
      {error !== null && <p className={css.error} role="alert">{error}</p>}
      <footer className={css.editorFooter}>
        <Button type="button" variant="outline" onClick={close} disabled={busy}>{t('back')}</Button>
        <Button type="submit" variant="primary" disabled={!canSave}>
          <IconCheckOutlineRegular size={16} />
          {t(busy ? 'saving' : kind === 'method' ? entry === null ? 'practice.remember' : 'practice.saveAndUse' : entry !== null ? 'revise' : candidate ? 'saveCandidate' : 'saveConfirmed')}{scopeChosen && ` · ${t(`answer.scope.${scope.kind}`)}`}
        </Button>
      </footer>
    </form>
    <Modal open={discarding} title={t('discardTitle')} description={t('discardHint')} closeLabel={t('close')}
      onClose={() => { setDiscarding(false) }} footer={<div className={css.actions}>
        <Button variant="outline" onClick={() => { setDiscarding(false) }}>{t('keepEditing')}</Button>
        <Button variant="primary" onClick={onClose}>{t('discard')}</Button>
      </div>} />
  </section>
}
