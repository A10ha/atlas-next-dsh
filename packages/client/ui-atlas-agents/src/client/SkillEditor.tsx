/** Skill 的普通新建表单、Markdown 阅读和完整源码编辑共享同一份草稿。 @module */
import { useId, useMemo, useState } from 'react'
import { Button, MarkdownText, IconChevronLeftOutlineRegular, IconEditOutlineRegular, IconTrashOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ManagedSkill, RoleCatalog } from '@deepseek-ai/dsh-atlas-agents/types'
import type { ConfigPageProps } from './Page.tsx'
import type { ConfigView } from './view-store.ts'
import { ConfigModal as Modal } from './ConfigModal.tsx'
import { ActionIcon } from './ActionIcon.tsx'
import css from './Skill.module.css'
import pageCss from './Page.module.css'

type SkillDraft = NonNullable<ConfigView['skill']>

function instructionBody(document: string): string {
  return document.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '')
}
function newDocument(draft: SkillDraft): string {
  const frontmatter = ['---', `name: ${JSON.stringify(draft.name)}`, `description: ${JSON.stringify(draft.description.trim())}`, '---']
  return frontmatter.join('\n') + '\n\n' + draft.document + (draft.document.endsWith('\n') ? '' : '\n')
}

/** Skill 编辑器只接收共享草稿与持久化、资源关联动作。 */
export type SkillEditorProps = Pick<ConfigPageProps, 'useStore' | 'actions' | 't' | 'saveSkill'> & {
  catalog: RoleCatalog
  onBindings: (name: string) => void
  onImport: (path: string) => void
  onDelete: (skill: ManagedSkill) => void
}

/**
 * 新建受管 Skill 或阅读、编辑已发现的 Skill；外部来源仅提供导入副本。
 * @param props 共享草稿、原生目录与保存、角色关联动作。
 * @returns 保留未保存输入并以原文检测冲突的 Skill 详情。
 */
export function SkillEditor({ useStore, actions, t, saveSkill, catalog, onBindings, onImport, onDelete }: SkillEditorProps) {
  const draft = useStore(value => value.skill), busy = useStore(value => value.busy)
  const [preview, setPreview] = useState(false), [validated, setValidated] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmation, setConfirmation] = useState<'back' | 'cancel' | null>(null)
  const id = useId()
  const labels = useMemo<MarkdownLabels>(() => ({
    code: { copyLabel: t('skillCopy'), copiedLabel: t('skillCopied') }, footnotes: t('skillFootnotes'),
  }), [t])
  if (draft === null) return null
  const isNew = draft.previous === null, editing = draft.editable && (isNew || draft.editing), disabled = busy || saving
  const skill = catalog.resources.skills.find(value => draft.path === null
    ? value.managed && value.name === draft.name : value.path === draft.path)
  const path = skill?.path ?? draft.path
  const dirty = isNew ? draft.name !== '' || draft.description !== '' || draft.document !== '' : draft.document !== draft.previous
  const errors: Record<string, string> = {}
  if (isNew) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(draft.name)) errors.name = t('skillNameInvalid')
    else if (catalog.resources.skills.some(value => value.managed && value.name === draft.name)) errors.name = t('skillExists')
    if (!draft.description.trim()) errors.description = t('skillDescriptionRequired')
    if (!draft.document.trim()) errors.document = t('skillBodyRequired')
  } else if (!draft.document.trim()) errors.document = t('skillDocumentRequired')
  const shownErrors = validated ? errors : {}
  const change = (patch: Partial<SkillDraft>) => {
    if (!disabled && draft.editable) { actions.skill({ ...draft, ...patch }) }
  }
  const finish = (kind: 'back' | 'cancel') => {
    if (kind === 'cancel' && draft.previous !== null) actions.skill({ ...draft, document: draft.previous, editing: false })
    else actions.skill(null)
    setConfirmation(null); setPreview(false); setValidated(false)
  }
  const leave = (kind: 'back' | 'cancel') => { if (dirty) setConfirmation(kind); else finish(kind) }
  const save = async () => {
    if (!draft.editable) return
    setValidated(true)
    if (Object.keys(errors).length > 0) { setPreview(false); return }
    const document = isNew ? newDocument(draft) : draft.document
    setSaving(true)
    try {
      if (!await saveSkill(draft.name, document, draft.previous)) return
      actions.skill({ ...draft, document, previous: document, editing: false })
      setPreview(false); setValidated(false)
    } finally { setSaving(false) }
  }
  return <section className={css.editor}>
    <div className={pageCss.editorActions}>
      <ActionIcon label={t('back')} disabled={disabled} onClick={() => { leave('back') }}><IconChevronLeftOutlineRegular size={16} /></ActionIcon>
      <div className={pageCss.actions}>{editing ? <>
        {!isNew && <Button size="sm" disabled={disabled} onClick={() => { leave('cancel') }}>{t('cancel')}</Button>}
        <Button size="sm" disabled={disabled} aria-pressed={preview} onClick={() => { setPreview(!preview) }}>{t(preview ? 'skillSource' : 'skillPreview')}</Button>
        <Button size="sm" variant="primary" disabled={disabled} onClick={() => { void save() }}>{t('save')}</Button>
      </> : <>
        {draft.editable && <ActionIcon label={t('skillEdit')} disabled={disabled} onClick={() => { change({ editing: true }); setPreview(false) }}><IconEditOutlineRegular size={16} /></ActionIcon>}
        {!draft.editable && path !== null && <Button size="sm" disabled={disabled} onClick={() => { onImport(path.replace(/[\\/]SKILL\.md$/iu, '')) }}>{t('skillImportConfirm')}</Button>}
      </>}
      {!isNew && <Button size="sm" disabled={disabled} onClick={() => { onBindings(draft.name) }}>{t('skillManageBindings')}</Button>}
      {!isNew && draft.editable && skill?.managed && <ActionIcon label={t('remove')} className={css.danger} disabled={disabled} onClick={() => { onDelete(skill) }}><IconTrashOutlineRegular size={16} /></ActionIcon>}
      </div>
    </div>
    {!isNew && <header><h2>{draft.name}</h2><p className={css.help}>{skill?.description ?? draft.description}</p></header>}
    <div className={css.layout}><div className={css.fields}>
      {isNew && <>
        <div className={css.field}><label htmlFor={`${id}-name`}>{t('skillName')}</label>
          <input id={`${id}-name`} disabled={disabled} value={draft.name} aria-invalid={!!shownErrors.name}
            aria-describedby={`${id}-name-hint${shownErrors.name ? ` ${id}-name-error` : ''}`}
            onChange={(event) => { change({ name: event.target.value }) }} />
          <p id={`${id}-name-hint`} className={css.help}>{t('skillNameHint')}</p>
          {shownErrors.name && <p id={`${id}-name-error`} className={css.error} role="alert">{shownErrors.name}</p>}</div>
        <div className={css.field}><label htmlFor={`${id}-description`}>{t('skillDescription')}</label>
          <textarea id={`${id}-description`} disabled={disabled} rows={3} value={draft.description}
            aria-invalid={!!shownErrors.description} aria-describedby={shownErrors.description ? `${id}-description-error` : undefined}
            onChange={(event) => { change({ description: event.target.value }) }} />
          {shownErrors.description && <p id={`${id}-description-error`} className={css.error} role="alert">{shownErrors.description}</p>}</div>
      </>}
      {editing && !preview ? <div className={css.field}>
        <label htmlFor={`${id}-document`}>{t(isNew ? 'skillBody' : 'skillDocument')}</label>
        <textarea id={`${id}-document`} className={css.source} disabled={disabled} rows={20} spellCheck={false} value={draft.document}
          aria-label={t('skillDocument')}
          aria-invalid={!!shownErrors.document} aria-describedby={`${id}-document-hint${shownErrors.document ? ` ${id}-document-error` : ''}`}
          onChange={(event) => { change({ document: event.target.value }) }} />
        <p id={`${id}-document-hint`} className={css.help}>{t(isNew ? 'skillBodyHint' : 'skillSourceHint')}</p>
        {shownErrors.document && <p id={`${id}-document-error`} className={css.error} role="alert">{shownErrors.document}</p>}
      </div> : <section className={css.document} aria-label={t('skillPreview')}>
        <MarkdownText text={isNew ? draft.document : instructionBody(draft.document)} labels={labels} />
      </section>}
    </div>
    {!isNew && <aside className={css.metadata}>
      <div className={css.badges}><span>{t(draft.editable ? 'managed' : 'external')}</span>
        {skill && <><span>{t(skill.enabled ? 'skillEnabled' : 'skillDisabled')}</span>
          <span>{t(skill.effective ? 'skillEffective' : 'skillShadowed')}</span></>}
      </div>
      {!draft.editable && <p className={css.help}>{t('readOnly')}</p>}
      {skill && !skill.effective && <p className={css.help}>{t('skillDuplicateHint')}</p>}
      <dl>{skill && <><dt>{t('source')}</dt><dd>{skill.source}</dd></>}
        {path !== null && <><dt>{t('skillSourcePath')}</dt><dd className={css.source}>{path}</dd></>}
      </dl>
      {skill && <section><h3>{t('skillInvocation')}</h3>
        <p>{t(skill.modelInvocable ? 'skillModelAllowed' : 'skillModelBlocked')}</p>
        <p>{t(skill.userInvocable ? 'skillUserAllowed' : 'skillUserBlocked')}</p>
      </section>}
    </aside>}
    </div>
    <Modal open={confirmation !== null} title={t('confirmDiscard')} closeLabel={t('close')} onClose={() => { setConfirmation(null) }} footer={<>
      <Button size="sm" disabled={disabled} onClick={() => { setConfirmation(null) }}>{t('cancel')}</Button>
      <Button variant="primary" disabled={disabled} onClick={() => { if (confirmation !== null) finish(confirmation) }}>{t('discard')}</Button>
    </>}><p>{t('discardHint')}</p></Modal>
  </section>
}
