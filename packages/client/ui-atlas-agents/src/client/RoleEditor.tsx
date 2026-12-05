/** 角色表单按任务组织配置，资源模式同时控制 Skill 授权。 @module */
import { Button, Checkbox, Select, Switch, IconSparkleRegular, Tooltip, IconSettingsOutlineRegular, IconInfoOutlineRegular, IconTrashOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Capability, ResourceSelection, Role, RoleCatalog } from '@deepseek-ai/dsh-atlas-agents/types'
import type { ConfigPageProps } from './Page.tsx'
import { ActionIcon } from './ActionIcon.tsx'
import css from './Roles.module.css'

/** 角色表单的当前值与用户动作。 */
export type RoleEditorProps = Pick<ConfigPageProps, 't'> & {
  role: Role
  catalog: RoleCatalog
  busy: boolean
  saved: boolean
  onChange: (patch: Partial<Role>) => void
  onGenerate: () => void
  onManage: (tab: 'skills' | 'mcp') => void
  onDelete: () => void
}

const capabilities: Exclude<Capability, 'skills'>[] = ['read', 'write', 'terminal', 'web', 'delegate', 'schedule']

/**
 * 编辑角色配置，删除和默认角色限制保持可见。
 * @param props 当前草稿、资源目录与编辑操作。
 * @returns 基本信息、能力、资源和高级配置。
 */
export function RoleEditor({ t, role, catalog, busy, saved, onChange, onGenerate, onManage, onDelete }: RoleEditorProps) {
  const builtIn = catalog.builtInRoleIds?.includes(role.id) === true
  const skillPolicyAvailable = catalog.resources.skillPolicyAvailable !== false
  const disabled = busy || builtIn
  const isDefault = catalog.defaultId === role.id
  const resources = (key: 'skills' | 'mcp') => {
    const items = key === 'skills'
      ? [...new Map(catalog.resources.skills.map(skill => [skill.name,
        { id: skill.name, name: skill.name, enabled: skill.enabled }])).values()]
      : catalog.resources.servers.map(server => ({ id: server.id, name: server.name, enabled: server.enabled }))
    const value = role[key]
    const mode = key === 'skills' && !role.capabilities.includes('skills') ? 'none' : value.mode
    const select = (next: ResourceSelection) => { onChange({ [key]: next, ...(key === 'skills' ? {
      capabilities: next.mode === 'none' ? role.capabilities.filter(cap => cap !== 'skills')
        : role.capabilities.includes('skills') ? role.capabilities : [...role.capabilities, 'skills'],
    } : {}) }) }
    return <section className={css.resource} aria-label={t(key)}>
      <div className={css.row}><h3>{t(key)}</h3><ActionIcon label={t(key === 'skills' ? 'manageSkills' : 'manageMcp')} disabled={disabled} onClick={() => { onManage(key) }}><IconSettingsOutlineRegular size={16} /></ActionIcon></div>
      <Select aria-label={t(key)} disabled={disabled} value={mode}
        options={(['none', 'selected', 'all'] as const).filter(option => option !== 'selected' || key !== 'skills' || skillPolicyAvailable || mode === 'selected')
          .map(option => ({ value: option, label: t(option) }))}
        onChange={(next) => { select({ ...value, mode: next as ResourceSelection['mode'] }) }} />
      {key === 'skills' && !skillPolicyAvailable && <p className={css.help}>{t('stockSkillPolicy')}</p>}
      {mode === 'selected' && <div className={css.choices}>
        {items.length === 0 && <p className={css.help}>{t(key === 'skills' ? 'emptySkills' : 'emptyMcp')}</p>}
        {items.map(item => <div className={css.choice} key={item.id}>
          <Checkbox label={item.name} disabled={disabled} checked={value.names.includes(item.id)} onChange={(checked) => {
            select({ mode: 'selected', names: checked ? [...value.names, item.id] : value.names.filter(name => name !== item.id) })
          }} />{!item.enabled && <span className={css.unavailable}>{t('disabled')}</span>}
        </div>)}
        {value.names.filter(id => !items.some(item => item.id === id)).map(id => <div className={css.choice} key={id}>
          <Checkbox label={id} disabled={disabled} checked onChange={() => {
            select({ ...value, names: value.names.filter(name => name !== id) })
          }} />
          <span className={css.unavailable}>{t('unavailable')}</span>
        </div>)}
      </div>}
    </section>
  }
  return <div className={css.editor}>
    {builtIn && <p className={css.help}>{t('builtInModeHint')}</p>}
    <section className={css.section} aria-label={t('roleBasics')}>
      <div className={css.row}><h2>{t('roleBasics')}</h2><div className={css.status}>
        <Tooltip label={t('defaultRoleHint')} disabled={!isDefault} openOnClick portal><span tabIndex={isDefault ? 0 : undefined}>{t(isDefault ? 'default' : role.enabled ? 'enabled' : 'disabled')}</span></Tooltip>
        <Switch label={t('enableRole')} checked={role.enabled} disabled={disabled || isDefault} onChange={(enabled) => { onChange({ enabled }) }} />
      </div></div>
      <div className={css.fields}><label>{t('name')}<input disabled={disabled} required value={role.name} onChange={(event) => { onChange({ name: event.target.value }) }} /></label>
        <label>{t('purpose')}<input disabled={disabled} value={role.description} onChange={(event) => { onChange({ description: event.target.value }) }} /></label></div>
      <div className={css.row}><h3>{t('prompt')}</h3><ActionIcon label={t('roleAiEdit')} disabled={disabled} onClick={onGenerate}><IconSparkleRegular size={16} /></ActionIcon></div>
      <textarea aria-label={t('prompt')} disabled={disabled} rows={9} value={role.prompt} onChange={(event) => { onChange({ prompt: event.target.value }) }} />
    </section>
    <section className={css.section} aria-label={t('capabilities')}><div className={css.sectionTitle}><h2>{t('capabilities')}</h2><Tooltip label={t('permissions')} side="bottom" portal openOnClick><Button size="sm" className={css.info} aria-label={t('permissions')}><IconInfoOutlineRegular size={14} /></Button></Tooltip></div>
      <div className={css.capabilities}>{capabilities.map(cap => <Checkbox key={cap} className={css.capability} disabled={disabled}
        label={t(`cap.${cap}`)} checked={role.capabilities.includes(cap)} onChange={(checked) => {
          onChange({ capabilities: checked ? [...role.capabilities, cap] : role.capabilities.filter(value => value !== cap) })
        }} />)}</div>
      {role.capabilities.includes('delegate') && <div className={css.delegates}><h3>{t('delegates')}</h3>
        {role.delegates.length === 0 && <p className={css.help}>{t('inheritDelegate')}</p>}
        <div className={css.choices}>{catalog.roles
          .filter(value => value.id !== role.id && (value.enabled || role.delegates.includes(value.id)))
          .map(value => <div className={css.choice} key={value.id}>
            <Checkbox disabled={disabled} label={value.name} checked={role.delegates.includes(value.id)} onChange={(checked) => {
              onChange({ delegates: checked ? [...role.delegates, value.id] : role.delegates.filter(id => id !== value.id) })
            }} />{!value.enabled && <span className={css.unavailable}>{t('disabled')}</span>}
          </div>)}
        {role.delegates.filter(id => !catalog.roles.some(value => value.id === id)).map(id => <div className={css.choice} key={id}>
          <Checkbox disabled={disabled} label={id} checked onChange={() => {
            onChange({ delegates: role.delegates.filter(value => value !== id) })
          }} />
          <span className={css.unavailable}>{t('unavailable')}</span>
        </div>)}</div>
      </div>}
    </section>
    <section className={css.section} aria-label={t('selectedResources')}><h2>{t('selectedResources')}</h2>
      <div className={css.resourceGrid}>{resources('skills')}{resources('mcp')}</div>
    </section>
    <details className={css.advanced}><summary>{t('advanced')}</summary><div className={css.advancedBody}>
      <label>{t('template')}<Select aria-label={t('template')} disabled={disabled} value={role.template}
        options={(['standard', 'ptc', 'minimal', 'cordis'] as const).map(value => ({ value, label: t(value === 'standard' ? 'native' : value) }))}
        onChange={(value) => { onChange({ template: value as Role['template'] }) }} /></label>
      <p className={css.help}>{t('templateHint')}</p>
    </div></details>
    {saved && !builtIn && <div className={css.deleteRow}>
      <ActionIcon label={t('remove')} className={css.danger} disabled={busy || isDefault} onClick={onDelete}><IconTrashOutlineRegular size={16} /></ActionIcon>
    </div>}
  </div>
}
