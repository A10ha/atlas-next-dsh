/** Skill 导入审阅、来源管理与角色绑定共用原生目录。 @module */
import { useState } from 'react'
import { Button, Select, Switch, Menu, MenuItemButton, EmptyIllustration, MarkdownText, StateDot, IconPlusOutlineRegular, IconSearchOutlineRegular, IconEditOutlineRegular, IconTrashOutlineRegular, IconEllipsisOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ManagedSkill, Role, RoleCatalog, SkillImportPreview } from '@deepseek-ai/dsh-atlas-agents/types'
import type { ConfigPageProps } from './Page.tsx'
import { ConfigModal as Modal } from './ConfigModal.tsx'
import { ActionIcon } from './ActionIcon.tsx'
import pageCss from './Page.module.css'
import { SkillMarketDialog, SkillTrashDialog } from './DiscoveryDialogs.tsx'
import { SkillEditor } from './SkillEditor.tsx'
import css from './Skill.module.css'

function uses(role: Role, name: string): boolean {
  return role.capabilities.includes('skills') && (role.skills.mode === 'all'
    || role.skills.mode === 'selected' && role.skills.names.includes(name))
}

/** Skill 管理器只接收使用到的状态和操作；null 导航保留当前角色草稿。 */
export type SkillManagerProps = Pick<ConfigPageProps, 'useStore' | 'actions' | 't' | 'readSkill' | 'saveSkill' | 'deleteSkill'
  | 'enableSkill' | 'previewSkillImport' | 'importSkill' | 'saveDirectories' | 'saveRole'
  | 'browseSkillMarket' | 'previewMarketSkill' | 'importMarketSkill' | 'releaseMarketSkill' | 'cancelGeneration' | 'trashedSkills' | 'restoreSkill'> & {
    catalog: RoleCatalog | undefined
    onRole: (role: Role | null) => void
  }

/**
 * 展示可管理技能，所有保存、启停与绑定通过现有原生服务完成。
 * @param props 资源目录、共享草稿和窄操作。
 * @returns 技能列表、文档与导入审阅流程。
 */
export function SkillManager(props: SkillManagerProps) {
  const { catalog, t, actions } = props
  const state = props.useStore(value => value)
  const [filter, setFilter] = useState('all')
  const [importing, setImporting] = useState(false)
  const [path, setPath] = useState('')
  const [preview, setPreview] = useState<SkillImportPreview | null>(null)
  const [removing, setRemoving] = useState<ManagedSkill | null>(null)
  const [binding, setBinding] = useState<string | null>(null)
  const [sources, setSources] = useState(false), [more, setMore] = useState(false)
  const [discovering, setDiscovering] = useState(false), [trash, setTrash] = useState(false)
  const [directories, setDirectories] = useState<string | null>(null)
  const [discard, setDiscard] = useState<Role | null>(null)
  const labels = { code: { copyLabel: t('skillCopy'), copiedLabel: t('skillCopied') }, footnotes: t('skillFootnotes') }
  const open = async (skill: ManagedSkill, editing = false) => {
    const document = await props.readSkill(skill)
    if (document !== null) actions.skill({ name: skill.name, description: skill.description, document,
      previous: document, path: skill.path, editable: skill.managed, editing })
  }
  const review = async (source: string) => {
    setImporting(true); setPath(source); setPreview(null)
    if (source.trim() === '') return
    const result = await props.previewSkillImport(source.trim())
    setPreview(result)
  }
  const confirmImport = async () => {
    if (preview === null) return
    const result = await props.importSkill(path.trim(), preview.fingerprint)
    if (result !== null) { setImporting(false); setPreview(null); actions.skill(null) }
    else setPreview(null)
  }
  const importDialog = <Modal key="skill-import" open={importing} wide title={t('skillImportReview')} closeLabel={t('close')} onClose={() => { if (!state.busy) setImporting(false) }}
    footer={<><Button disabled={state.busy} onClick={() => { setImporting(false) }}>{t('cancel')}</Button>
      <Button variant="primary" disabled={state.busy || preview === null || preview.exists} onClick={() => { void confirmImport() }}>{t('skillImportConfirm')}</Button></>}>
    <p className={css.help}>{t('skillImportHint')}</p><div className={css.importPath}><label>{t('skillImportPath')}
      <input aria-label={t('skillImportPath')} disabled={state.busy} value={path} onChange={(event) => { setPath(event.target.value); setPreview(null) }} /></label>
    <Button disabled={state.busy || !path.trim()} onClick={() => { void review(path) }}>{t('skillPreviewImport')}</Button></div>
    {preview !== null && <section className={css.importPreview}><h3>{preview.name}</h3><p>{preview.description}</p>
      {preview.exists && <p className={css.error} role="alert">{t('skillExists')}</p>}
      {catalog?.resources.skills.some(skill => skill.name === preview.name && !skill.managed) && <p className={css.help}>{t('skillDuplicateHint')}</p>}
      <details><summary>{t('skillPackageFiles')} ({preview.files.length})</summary><ul>{preview.files.map(file => <li key={file.path}>{file.path}</li>)}</ul></details>
      <div className={css.document}><MarkdownText text={preview.document.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '')} labels={labels} /></div>
    </section>}
  </Modal>
  if (catalog === undefined) return <div className={css.manager} data-skill-manager>{importDialog}</div>
  const skills = catalog.resources.skills
  const names = [...new Set(skills.map(skill => skill.name))]
  const visible = skills.filter(skill => (filter === 'all' || filter === 'enabled' && skill.enabled
    || filter === 'disabled' && !skill.enabled || filter === 'managed' && skill.managed || filter === 'external' && !skill.managed)
    && `${skill.name} ${skill.description} ${skill.source} ${skill.path}`.toLocaleLowerCase().includes(state.search.toLocaleLowerCase()))
  const remove = async () => {
    if (removing === null) return
    const draft = state.skill
    const document = draft?.editable && draft.name === removing.name ? draft.previous : await props.readSkill(removing)
    if (document === null) return
    if (await props.deleteSkill(removing.name, document)) {
      if (state.skill?.name === removing.name && state.skill.editable) actions.skill(null)
      setRemoving(null)
    }
  }
  const bind = async (role: Role) => {
    if (binding === null) return
    const bound = uses(role, binding)
    const selected = role.skills.mode === 'selected' ? role.skills.names : []
    const next = bound ? selected.filter(name => name !== binding) : [...new Set([...selected, binding])]
    await props.saveRole({ ...role, skills: { mode: next.length === 0 ? 'none' : 'selected', names: next },
      capabilities: role.capabilities.includes('skills') ? role.capabilities : [...role.capabilities, 'skills'] }, role.revision)
  }
  const editRole = (role: Role) => {
    const draft = state.role
    if (draft !== null && JSON.stringify(draft) !== JSON.stringify(catalog.roles.find(value => value.id === draft.id))) setDiscard(role)
    else { setBinding(null); props.onRole(role) }
  }
  return <div className={css.manager} data-skill-manager>
    <header className={pageCss.header}><h1>{t('skills')}</h1><div className={pageCss.actions}>
      {state.skill === null && <><Menu open={more} onClose={() => { setMore(false) }} portal align="end" autoFocus
        anchor={<ActionIcon label={t('skillMore')} disabled={state.busy} aria-haspopup="menu" aria-expanded={more} onClick={() => { setMore(!more) }}><IconEllipsisOutlineRegular size={16} /></ActionIcon>}>
        <MenuItemButton onSelect={() => { setMore(false); setSources(true) }}>{t('skillSources')}</MenuItemButton>
        <MenuItemButton onSelect={() => { setMore(false); setTrash(true) }}>{t('skillRecent')}</MenuItemButton>
      </Menu><Button size="sm" variant="outline" disabled={state.busy} onClick={() => { setDiscovering(true) }}><IconSearchOutlineRegular size={16} />{t('discover')}</Button>
      <Button size="sm" variant="outline" disabled={state.busy} onClick={() => { void review('') }}>{t('skillImport')}</Button>
      <Button size="sm" variant="primary" disabled={state.busy} onClick={() => { actions.skill({ name: '', description: '', document: '', previous: null, path: null, editable: true, editing: true }) }}><IconPlusOutlineRegular size={16} />{t('newSkill')}</Button></>}
    </div></header>
    {state.skill === null ? <>
      <div className={css.toolbar}><div className={css.filters}>
        <input aria-label={t('skillSearch')} placeholder={t('skillSearch')} value={state.search} onChange={(event) => { actions.search(event.target.value) }} />
        <Select aria-label={t('status')} value={filter} options={[
          { value: 'all', label: t('skillAll') }, { value: 'enabled', label: t('enabled') }, { value: 'disabled', label: t('disabled') },
          { value: 'managed', label: t('skillManaged') }, { value: 'external', label: t('skillExternal') },
        ]} onChange={setFilter} />
      </div></div>
      <div className={css.summary}><span>{t('skills')}: {names.length}</span><span>{t('enabled')}: {names.filter(name => skills.some(skill => skill.name === name && skill.enabled)).length}</span></div>
      {visible.length === 0 ? <div className={css.empty}><EmptyIllustration variant="memory" /><p>{t(skills.length === 0 ? 'skillNoItems' : 'skillNoResults')}</p>
      </div>
        : <div className={css.list}>{visible.map(skill => <article className={css.card} key={skill.path || skill.name}
          data-skill-name={skill.name} data-skill-path={skill.path}>
          <div className={css.cardHead}><Button className={css.name} variant="ghost" disabled={state.busy} onClick={() => { void open(skill) }}>{skill.name}</Button>
            {catalog.resources.skillPolicyAvailable !== false && <Switch checked={skill.enabled} disabled={state.busy} label={`${t('enabled')} ${skill.name}`}
              onChange={(enabled) => { void props.enableSkill(skill.name, enabled) }} />}</div>
          <p className={css.description}>{skill.description}</p>
          <div className={css.badges}><span>{t(skill.managed ? 'skillManaged' : 'skillExternal')}</span><span>
            <StateDot state={!skill.enabled ? 'idle' : skill.effective ? 'done' : 'idle'} />{t(!skill.enabled ? 'disabled' : skill.effective ? 'skillEffective' : 'skillShadowed')}</span></div>
          <p className={css.source}>{skill.path || skill.source}</p>
          {skills.filter(value => value.name === skill.name).length > 1 && <p className={css.help}>{t('skillDuplicateHint')}</p>}
          <p className={css.usage}>{t('mcpUsedBy')}: {catalog.roles.filter(role => uses(role, skill.name)).map(role => role.name).join(' · ') || t('skillNoRoles')}</p>
          <div className={css.actions}>
            {skill.managed && <ActionIcon label={t('skillEdit')} disabled={state.busy} onClick={() => { void open(skill, true) }}><IconEditOutlineRegular size={16} /></ActionIcon>}
            {catalog.resources.skillPolicyAvailable !== false && <Button size="sm" disabled={state.busy} onClick={() => { setBinding(skill.name) }}>{t('skillManageBindings')}</Button>}
            {skill.managed && <ActionIcon label={t('remove')} className={css.danger} disabled={state.busy} onClick={() => { setRemoving(skill) }}><IconTrashOutlineRegular size={16} /></ActionIcon>}
          </div>
        </article>)}</div>}
    </> : <SkillEditor key={state.skill.path ?? 'new'} {...props} catalog={catalog} onImport={(source) => { void review(source) }} onBindings={setBinding} onDelete={setRemoving} />}
    {discovering && <SkillMarketDialog {...props} busy={state.busy} onClose={() => { setDiscovering(false) }} />}
    {trash && <SkillTrashDialog {...props} busy={state.busy} onClose={() => { setTrash(false) }} />}
    {!catalog.resources.complete && <p className={css.error} role="status">{t('skillIncomplete')}</p>}
    {importDialog}
    <Modal open={removing !== null} title={t('skillDeleteTitle')} closeLabel={t('close')} onClose={() => { if (!state.busy) setRemoving(null) }}
      footer={<><Button disabled={state.busy} onClick={() => { setRemoving(null) }}>{t('cancel')}</Button><Button variant="primary" disabled={state.busy} onClick={() => { void remove() }}>{t('remove')}</Button></>}>
      <p>{removing?.name}</p><p>{t('skillDeleteHint')}</p>
      {removing !== null && <p className={css.help}>{t('skillDeleteRoles')}: {catalog.roles.filter(role => uses(role, removing.name)).map(role => role.name).join(' · ') || t('skillNoRoles')}</p>}
    </Modal>
    <Modal open={binding !== null} wide title={t('skillBindings')} closeLabel={t('close')} onClose={() => { if (!state.busy) setBinding(null) }}>
      <p>{binding}</p><p className={css.help}>{t('skillBindingsHint')}</p><div className={css.bindings}>{catalog.roles.map(role => <div key={role.id} className={css.binding}
        data-skill-role={role.id}>
        <div><strong>{role.name}</strong><p className={css.help}>{state.role?.id === role.id ? t('skillRoleDraft') : role.template === 'minimal' ? t('minimalHint')
          : role.capabilities.includes('skills') && role.skills.mode === 'all' ? t('skillFollowsAll') : t(role.enabled ? 'enabled' : 'disabled')}</p></div>
        {state.role?.id === role.id || role.template === 'minimal' || role.capabilities.includes('skills') && role.skills.mode === 'all'
          ? <Button size="sm" disabled={state.busy} onClick={() => { if (state.role?.id === role.id) { setBinding(null); props.onRole(null) } else editRole(role) }}>{t('returnRole')}</Button>
          : <Button size="sm" variant={binding !== null && uses(role, binding) ? 'outline' : 'primary'} disabled={state.busy} onClick={() => { void bind(role) }}>{t(binding !== null && uses(role, binding) ? 'skillUnbind' : 'skillBind')}</Button>}
      </div>)}</div>
    </Modal>
    <Modal open={sources} wide title={t('skillSources')} closeLabel={t('close')} onClose={() => { if (!state.busy) setSources(false) }}
      footer={<><Button disabled={state.busy} onClick={() => { setSources(false) }}>{t('cancel')}</Button><Button variant="primary" disabled={state.busy} onClick={() => {
        void props.saveDirectories((directories ?? catalog.resources.directories.join('\n')).split('\n').map(value => value.trim()).filter(Boolean)).then((ok) => { if (ok) { setDirectories(null); setSources(false) } })
      }}>{t('saveDirectories')}</Button></>}>
      <label className={css.field}>{t('directories')}<textarea aria-label={t('directories')} placeholder={t('directoriesHint')} disabled={state.busy} rows={5}
        value={directories ?? catalog.resources.directories.join('\n')} onChange={(event) => { setDirectories(event.target.value) }} /></label>
      {catalog.resources.diagnostics.map((issue, index) => <p key={index} className={css.error}>{issue.path}: {issue.message}</p>)}
    </Modal>
    <Modal open={discard !== null} title={t('confirmDiscard')} closeLabel={t('close')} onClose={() => { setDiscard(null) }}
      footer={<><Button onClick={() => { setDiscard(null) }}>{t('cancel')}</Button><Button variant="primary" onClick={() => {
        if (discard !== null) { setBinding(null); props.onRole(discard); setDiscard(null) }
      }}>{t('confirmDiscard')}</Button></>}><p>{t('discardHint')}</p></Modal>
  </div>
}
