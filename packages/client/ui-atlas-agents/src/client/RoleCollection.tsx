/** 角色列表将筛选和主要操作保持在集合内。 @module */
import { useState } from 'react'
import { Button, EmptyIllustration, Menu, MenuItemButton, Select, IconAgentPresetOutlineRegular, IconEllipsisOutlineRegular, IconPlayOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Role, RoleCatalog } from '@deepseek-ai/dsh-atlas-agents/types'
import type { ConfigPageProps } from './Page.tsx'
import { ActionIcon } from './ActionIcon.tsx'
import css from './Roles.module.css'

/** 角色集合的筛选值与动作。 */
export type RoleCollectionProps = Pick<ConfigPageProps, 't'> & {
  catalog: RoleCatalog
  search: string
  busy: boolean
  onSearch: (value: string) => void
  onEdit: (role: Role) => void
  onCopy: (role: Role) => void
  onDefault: (role: Role) => void
  onTrial: (role: Role) => void
}

/**
 * 按名称、用途和状态查找角色，次要操作使用共享菜单。
 * @param props 原生角色目录、筛选值与操作。
 * @returns 角色集合与无结果状态。
 */
export function RoleCollection({ t, catalog, search, busy, onSearch, onEdit, onCopy, onDefault, onTrial }: RoleCollectionProps) {
  const [filter, setFilter] = useState('all')
  const [menu, setMenu] = useState<string | null>(null)
  const query = search.trim().toLocaleLowerCase()
  const roles = catalog.roles.filter(role => `${role.name} ${role.description}`.toLocaleLowerCase()
    .includes(query)
    && (filter === 'all' || (filter === 'enabled' ? role.enabled : !role.enabled)))
  const group = (advanced: boolean) => roles.filter(role => role.advanced === advanced)
    .map(role => <article key={role.id} className={css.card}>
      <button type="button" className={css.identity} disabled={busy} onClick={() => { onEdit(role) }}>
        <span className={css.icon}><IconAgentPresetOutlineRegular size={20} /></span><span className={css.identityText}>
          <span className={css.title}><strong>{role.name}</strong>{catalog.defaultId === role.id && <span className={css.defaultBadge}>{t('default')}</span>}
            {!role.enabled && <span className={css.badge}>{t('disabled')}</span>}</span>
          {role.description && <span className={css.description}>{role.description}</span>}
          {role.template !== 'standard' && <span className={css.meta}>{t(role.template)}</span>}
        </span>
      </button>
      <div className={css.actions}><Button size="sm" variant="outline" disabled={busy || !role.enabled} onClick={() => { onTrial(role) }}><IconPlayOutlineRegular size={16} />{t('trial')}</Button>
        {!catalog.builtInRoleIds?.includes(role.id) && <Menu open={menu === role.id} onClose={() => { setMenu(null) }} portal align="end" autoFocus
          anchor={<ActionIcon label={`${t('roleMore')} ${role.name}`} disabled={busy} aria-haspopup="menu" aria-expanded={menu === role.id} onClick={() => { setMenu(menu === role.id ? null : role.id) }}><IconEllipsisOutlineRegular size={16} /></ActionIcon>}>
          <MenuItemButton onSelect={() => { setMenu(null); onCopy(role) }}>{t('copy')}</MenuItemButton>
          {catalog.defaultId !== role.id && <MenuItemButton disabled={busy || !role.enabled} onSelect={() => { setMenu(null); onDefault(role) }}>{t('setDefault')}</MenuItemButton>}
        </Menu>}
      </div>
    </article>)
  return <div className={css.collection}>
    <div className={css.toolbar}><input type="search" aria-label={t('roleSearch')} placeholder={t('roleSearch')} value={search} onChange={(event) => { onSearch(event.target.value) }} />
      <Select aria-label={t('roleFilter')} value={filter} onChange={setFilter} options={[
        { value: 'all', label: t('roleAll') }, { value: 'enabled', label: t('enabled') }, { value: 'disabled', label: t('disabled') },
      ]} /></div>
    {roles.length === 0 ? <div className={css.empty}><EmptyIllustration variant="memory" /><p>{t(catalog.roles.length === 0 ? 'roleEmpty' : 'emptySearch')}</p>
      {(search || filter !== 'all') && <Button onClick={() => { onSearch(''); setFilter('all') }}>{t('roleClearFilters')}</Button>}</div>
      : <>{group(false)}{roles.some(role => role.advanced) && <details className={css.templates} open={search.trim() !== '' || filter !== 'all' || undefined}>
        <summary>{t('advancedRoles')}<span className={css.badge}>{roles.filter(role => role.advanced).length}</span></summary>{group(true)}
      </details>}</>}
  </div>
}
