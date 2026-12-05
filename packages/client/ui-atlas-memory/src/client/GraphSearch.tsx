/** 当前图谱的实体和关系检索；结果定位不修改图数据。 @module */
import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Input, MenuSurface, useAnchoredPosition, IconSearchOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MemoryPageProps } from './MemoryPage.tsx'
import type { GraphMatch } from './graph-search.ts'
import { EntityTypeLabel } from './EntityTypeLabel.tsx'
import css from './EntityView.module.css'

interface Props {
  value: string
  results: readonly GraphMatch[]
  suggestions: boolean
  onChange(this: void, value: string): void
  onSelect(this: void, result: GraphMatch): void
  t: MemoryPageProps['t']
}

/**
 * 键盘保持在输入框，通过活动选项定位实体或证据关系。
 * @param props 查询、结果及定位操作。
 * @returns 带结果列表的图谱搜索。
 */
export function GraphSearch({ value, results, suggestions, onChange, onSelect, t }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState(0)
  const rows = results.slice(0, 8)
  const expanded = suggestions && open && value.trim() !== ''
  const anchor = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const position = useAnchoredPosition({ open: expanded, anchorRef: anchor, panelRef: panel, gap: 4, margin: 12 })
  const choose = (result: GraphMatch): void => { setOpen(false); onSelect(result) }
  return <div ref={anchor} className={css.searchBar}>
    <Input className={css.searchInput as string} icon={<IconSearchOutlineRegular size={16} />} type="search" role={suggestions ? 'combobox' : undefined} aria-autocomplete={suggestions ? 'list' : undefined}
      aria-label={t('searchEntities')} placeholder={t('searchEntities')} aria-controls={suggestions ? id : undefined} aria-expanded={suggestions ? expanded : undefined}
      aria-activedescendant={expanded && rows[current] !== undefined ? `${id}-${current}` : undefined} value={value}
      onFocus={() => { setOpen(true) }} onBlur={() => { setOpen(false) }}
      onChange={(event) => { onChange(event.target.value); setCurrent(0); setOpen(true) }} onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false) }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); setOpen(true)
          setCurrent(index => rows.length === 0 || !expanded ? 0 :
            (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
        }
        if (event.key === 'Enter' && expanded && rows[current] !== undefined) { event.preventDefault(); choose(rows[current]) }
      }} />
    {expanded && createPortal(<MenuSurface ref={panel} style={position ?? { visibility: 'hidden' }} id={id} role="listbox" data-canvas-obstacle aria-label={t('searchResults')} className={css.searchResults}>
      <p className={css.resultCount}>{t('searchMatches', { count: results.length })}</p>
      {rows.length === 0 && <p className={css.resultCount}>{t('noEntityMatches')}</p>}
      {rows.map((result, index) => <button id={`${id}-${index}`} key={result.kind === 'entity' ? result.id : result.key}
        type="button" role="option" aria-selected={current === index} tabIndex={-1} className={css.resultRow}
        onPointerDown={(event) => { event.preventDefault() }} onClick={() => { choose(result) }}>
        <strong>{result.label}</strong>{' '}<small>{result.kind === 'entity' ? <EntityTypeLabel type={result.type} t={t} /> : t('relationDetails')}</small>
      </button>)}
      {results.length > rows.length && <p className={css.resultCount}>{t('searchMore')}</p>}
    </MenuSurface>, document.body)}
  </div>
}
