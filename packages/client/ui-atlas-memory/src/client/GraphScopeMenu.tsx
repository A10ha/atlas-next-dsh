/** 图谱范围菜单在固定宽度的入口内逐级选择，只有完整范围才触发查询。 @module */
import { useId, useRef, useState } from 'react'
import { Button, Input, Menu, MenuItemButton, IconChevronDownOutlineRegular, IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular, IconCheckOutlineRegular, IconSearchOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryPageProps } from './MemoryPage.tsx'
import css from './EntityView.module.css'

type ScopeKind = MemoryScope['kind']
type Branch = Exclude<ScopeKind, 'personal'>
interface Choice { key: string; label: string }

/**
 * 项目与会话各有可检索的二级列表，手动路径和会话 ID 也在列表内确认。
 * @param props 已应用的范围、可选项和应用操作。
 * @returns 图谱和列表共用的范围控件。
 */
export function GraphScopeMenu({ value, optionsFor, onSelect, disabled, t }: {
  value: MemoryScope
  optionsFor(this: void, kind: Branch): readonly Choice[]
  onSelect(this: void, kind: ScopeKind, key: string): void
  disabled?: boolean | undefined
  t: MemoryPageProps['t']
}) {
  const id = useId()
  const [page, setPage] = useState<'root' | Branch | null>(null)
  const [query, setQuery] = useState('')
  const results = useRef<HTMLDivElement>(null)
  const branch = page === 'project' || page === 'session' ? page : null
  const available = branch === null ? [] : optionsFor(branch)
  const current = value.kind === 'personal' ? undefined :
    (value.kind === branch ? available : optionsFor(value.kind)).find(option => option.key === value.key)
  const selected = value.kind === 'personal' ? t('scope.personal') : current?.label ?? value.key
  const options = value.kind !== 'personal' && value.kind === branch && !current
    ? [{ key: value.key, label: value.key }, ...available] : available
  const term = query.trim()
  const normalized = term.toLocaleLowerCase()
  const choices = options.filter(({ label, key }) =>
    label.toLocaleLowerCase().includes(normalized) || key.toLocaleLowerCase().includes(normalized))
  const labelCounts = new Map<string, number>()
  for (const { label } of options) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1)
  const canUseKey = term !== '' && (branch === 'session' || /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(term)) &&
    !options.some(option => option.key === term)
  const choose = (kind: ScopeKind, key: string): void => { setPage(null); onSelect(kind, key) }
  const searchLabel = t(branch === 'session' ? 'searchSessions' : 'searchProjects')
  return <Menu className={css.scopeControl} listClassName={branch === null ? undefined : css.scopeChoices}
    open={page !== null && !disabled} portal autoFocus={page === 'root'} listId={id}
    listLabel={branch === null ? t('scope') : t(`scope.${branch}`)} onClose={() => { setPage(null) }}
    anchor={<Button variant="outline" className={css.scopeTrigger} title={selected} aria-label={`${t('scope')} · ${selected}`}
      aria-haspopup="menu" aria-expanded={page !== null && !disabled} aria-controls={page === null ? undefined : id}
      disabled={disabled} onClick={() => { setPage(page === null ? 'root' : null) }}
      onKeyDown={(event) => { if (event.key === 'ArrowDown' && page === null) { event.preventDefault(); setPage('root') } }}>
      <span>{selected}</span><IconChevronDownOutlineRegular size={14} aria-hidden="true" /></Button>}>
    {branch === null ? (['personal', 'project', 'session'] as const).map((kind) => {
      const enter = (): void => {
        if (kind === 'personal') choose(kind, '')
        else { setQuery(''); setPage(kind) }
      }
      return <div key={kind} onKeyDown={(event) => {
        if (kind !== 'personal' && event.key === 'ArrowRight') { event.preventDefault(); enter() }
      }}><MenuItemButton onSelect={enter} current={kind === value.kind}>
          <span className={css.scopeRow}>{t(`scope.${kind}`)}
            {kind !== 'personal' ? <IconChevronRightOutlineRegular size={14} /> : value.kind === kind && <IconCheckOutlineRegular size={14} />}</span>
        </MenuItemButton></div>
    }) : <>
      <div className={css.scopeSearch}>
        <Button size="sm" variant="ghost" aria-label={t('back')} onClick={() => { setPage('root') }}>
          <IconChevronLeftOutlineRegular size={14} />{t(`scope.${branch}`)}</Button>
        <Input key={branch} type="search" autoFocus value={query} aria-label={searchLabel} placeholder={searchLabel}
          icon={<IconSearchOutlineRegular size={16} />} onChange={(event) => { setQuery(event.target.value) }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'ArrowDown') { event.preventDefault(); results.current?.querySelector('button')?.focus() }
            if (event.key === 'Enter') { event.preventDefault(); if (choices[0]) choose(branch, choices[0].key) }
            if (event.key !== 'Tab') event.stopPropagation()
          }} />
      </div>
      <div className={css.scopeResults} ref={results} onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); setPage('root') }
      }}>
        {choices.length === 0 && <p role="status">{t('noScopeMatches')}</p>}
        {choices.map(option => <MenuItemButton key={option.key}
          current={value.kind === branch && value.key === option.key} onSelect={() => { choose(branch, option.key) }}>
          <span className={css.scopeRow} title={option.key}><span>{option.label}
            {option.label !== option.key &&
              (labelCounts.get(option.label) !== 1 || !option.label.toLocaleLowerCase().includes(normalized)) &&
              <small>{option.key}</small>}</span>
          {value.kind === branch && value.key === option.key && <IconCheckOutlineRegular size={14} />}</span>
        </MenuItemButton>)}
        {canUseKey && <MenuItemButton separatorBefore={choices.length > 0}
          onSelect={() => { choose(branch, term) }}>{t(branch === 'project' ? 'useScopePath' : 'useScopeId')}</MenuItemButton>}
      </div>
    </>}
  </Menu>
}
