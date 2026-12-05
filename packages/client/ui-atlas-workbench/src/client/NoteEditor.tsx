/** 素材正文和引用的统一编辑工作区。 @module */
import { useState } from 'react'
import { Button, Input, Modal, Tooltip, Select, IconChevronLeftOutlineRegular, IconCheckOutlineRegular, IconPlusOutlineRegular, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasNote, NoteWrite } from '@deepseek-ai/dsh-atlas-workbench/types'
import type { WorkbenchInjected } from './Page.tsx'
import { newMaterialWorkspace } from './material-editor.ts'
import type { MaterialEditorView, MaterialWorkspace } from './material-editor.ts'
import css from './Page.module.css'
import { MaterialDocument } from './MaterialDocument.tsx'

/** 草稿和未知写入由注册持有，切换页面后继续手动编辑。 @param props 草稿视图与核对操作。 @returns 素材编辑区。 */
export function NoteEditor({ view, update, save, copy, useSaved, onClose, uploadImage, t, useResource }: {
  view: MaterialEditorView
  update: WorkbenchInjected['updateEditor']
  save: WorkbenchInjected['saveEditor']
  copy: WorkbenchInjected['copyEditor']
  useSaved: WorkbenchInjected['useSavedEditor']
  uploadImage: WorkbenchInjected['uploadImage']
  onClose(this: void): void
  t: TranslateNS<'atlas.workbench'>
} & Pick<PropsRuntime<'atlas.memory.materials'>, 'useResource'>) {
  const [initial] = useState(() => newMaterialWorkspace(null))
  const current: MaterialWorkspace = view.workspace ?? initial
  const { note, draft, reference, uploading } = current
  const busy = view.busy
  const setDraft = (draft: Partial<NoteWrite>): void => { update(current, { draft }) }
  const setReference = (reference: string): void => { update(current, { reference }) }
  const [discarding, setDiscarding] = useState(false)
  const dirty = draft.title !== (note?.title ?? '') || draft.text !== (note?.text ?? '') || draft.color !== (note?.color ?? 'neutral') ||
    draft.pinned !== (note?.pinned ?? false) || JSON.stringify(draft.assets) !== JSON.stringify(note?.assets ?? []) || reference !== ''
  const close = (): void => {
    if (busy || uploading) return
    if (dirty || ['unknown', 'conflict', 'source-missing'].includes(view.status)) setDiscarding(true)
    else onClose()
  }
  const path = reference.trim()
  const canAddReference = path !== '' && !draft.assets.includes(path)
  const addReference = (): void => {
    if (canAddReference) update(current, { draft: { assets: [...draft.assets, path] }, reference: '' })
  }
  const heading = t(note === null ? 'newNote' : 'editMaterial')
  return <section className={`${css.editor} ${css.materialEditor}`} aria-label={heading}>
    <header className={css.editorHeader}>
      <Button variant="ghost" disabled={busy || uploading} onClick={close}><IconChevronLeftOutlineRegular size={16} />{t('back')}</Button>
      <h1>{heading}</h1>
    </header>
    <form onSubmit={(event) => { event.preventDefault(); if (busy || uploading) return
      void save(current).then((saved) => { if (saved) onClose() })
    }}>
      <fieldset className={css.fields} disabled={busy}>
        <label className={css.field}>{t('name')}<Input value={draft.title} placeholder={t('autoTitle')} onChange={(event) => { setDraft({ title: event.target.value }) }} /></label>
        <MaterialDocument note={note} value={draft.text} label={t('text')} disabled={busy} useResource={useResource} t={t}
          imageOwner={draft.id} uploadImage={(file, signal) => uploadImage(draft.id, file, signal)}
          onImageBusy={(uploading) => { update(current, { uploading }) }}
          onChange={(text) => { setDraft({ text }) }} />
        <div className={css.propertyFields}>
          <label className={css.inlineField}>{t('color')}<Select value={draft.color} aria-label={t('color')}
            options={(['neutral', 'yellow', 'blue', 'green', 'pink'] as const).map(value => ({ value, label: t(value) }))}
            onChange={(value) => { setDraft({ color: value as AtlasNote['color'] }) }} /></label>
          <label className={css.inlineField}><input type="checkbox" checked={draft.pinned} onChange={(event) => { setDraft({ pinned: event.target.checked }) }} />{t('pinned')}</label>
          <div className={css.referenceInput}>
            <label className={css.inlineField}>{t('referencePath')}<Input className={css.referenceField ?? ''} value={reference}
              onChange={(event) => { setReference(event.target.value) }}
              onKeyDown={(event) => {
                // oxlint-disable-next-line typescript/no-deprecated -- Safari 输入法确认可能只标记键码 229。
                if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
                event.preventDefault()
                addReference()
              }} /></label>
            <Tooltip label={t('addReference')} portal><Button type="button" variant="outline"
              aria-label={t('addReference')} disabled={!canAddReference} onClick={addReference}><IconPlusOutlineRegular size={16} /></Button></Tooltip>
          </div>
        </div>
        {draft.assets.length > 0 && <ul className={css.referenceList} aria-label={t('assets')}>
          {draft.assets.map(value => <li className={css.reference} key={value}>
            <span>{value}</span>
            <Tooltip label={t('removeReference', { path: value })} portal>
              <Button variant="ghost" type="button" aria-label={t('removeReference', { path: value })}
                onClick={() => { setDraft({ assets: draft.assets.filter(item => item !== value) }) }}>
                <IconCloseOutlineRegular size={14} />
              </Button>
            </Tooltip>
          </li>)}
        </ul>}
        {note?.source && <details><summary>{t('sourceAnswer')}</summary><MaterialDocument note={note} value={note.source.text}
          label={t('sourceAnswer')} useResource={useResource} t={t} /></details>}
      </fieldset>
      {view.status !== 'editing' && <div role="alert" className={css.error}>
        <p>{t(view.status === 'conflict' ? 'captureConflict' : view.status === 'unknown' ? 'captureUnknown' : view.status === 'source-missing' ? 'materialSourceMissing' : 'failed')}</p>
        {view.status === 'conflict' && <div className={css.actions}>
          <Button type="button" variant="outline" onClick={() => { void copy().then((saved) => { if (saved) onClose() }) }}>{t('captureSaveCopy')}</Button>
          {view.latest !== null && <Button type="button" variant="outline" onClick={useSaved}>{t('captureUseSaved')}</Button>}
        </div>}
      </div>}
      <footer className={css.editorFooter}><Button type="button" variant="outline" disabled={busy || uploading} onClick={close}>{t('cancel')}</Button><Button type="submit" variant="primary" disabled={busy || uploading || ['conflict', 'source-missing'].includes(view.status) || draft.text.trim() === '' || (note !== null && !dirty && view.status !== 'unknown')}><IconCheckOutlineRegular size={16} />{t(busy ? 'saving' : 'save')}</Button></footer>
    </form>
    <Modal open={discarding} title={t('discardTitle')} description={t('discardHint')} closeLabel={t('close')} onClose={() => { setDiscarding(false) }} footer={<div className={css.actions}><Button variant="outline" onClick={() => { setDiscarding(false) }}>{t('keepEditing')}</Button><Button variant="primary" onClick={onClose}>{t('discard')}</Button></div>} />
  </section>
}
