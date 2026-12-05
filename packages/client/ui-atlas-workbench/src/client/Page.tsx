/** 记忆库素材列表与编辑；沿用原有便签数据。 @module */
import { useRef, useState } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { AnchoredPanel, IconBrainOutlineRegular, IconStickyNoteOutlineRegular, IconBookOpenOutlineRegular, IconFileTextOutlineRegular, IconBadgeCheckOutlineRegular, IconUserOutlineRegular, Button, Input, Select, EmptyIllustration, Menu, Modal, Tooltip, IconFlatListOutlineRegular, IconGridOutlineRegular, IconRefreshOutlineRegular, IconSearchOutlineRegular, IconCloseOutlineRegular, IconEditOutlineRegular, IconEllipsisOutlineRegular, IconInfoOutlineRegular, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  HostObservable,
  InjectFace,
  PropsLocale,
  PropsRuntime,
  PropsRenderFactories,
} from '@deepseek-ai/dsh-client-ui-slots'
import type {
  AtlasNote,
  MaterialSource,
  NoteId,
  NoteWrite,
  WorkbenchCatalog,
} from '@deepseek-ai/dsh-atlas-workbench/types'
import type { MemoryMaterialsOwnerProps } from '@deepseek-ai/dsh-client-ui-atlas-memory/client'
import css from './Page.module.css'
import { CandidateEditor } from './CandidateEditor.tsx'
import { NoteEditor } from './NoteEditor.tsx'
import { collectionStatus } from './collection-status.ts'
import { MaterialDocument } from './MaterialDocument.tsx'
import { MaterialCardPreview } from './MaterialCardPreview.tsx'
import { extractMarkdownPlainText } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { MaterialEditorView, MaterialWorkspace } from './material-editor.ts'

/** 加载状态由目录源拥有，跨页面草稿由注册持有。 */
export interface CatalogState {
  readonly catalog: WorkbenchCatalog
  readonly state: 'loading' | 'ready' | 'error'
}
/** 页面依赖的真实业务操作。 */
export interface WorkbenchInjected {
  readonly hooks: { readonly catalog: HostObservable<CatalogState>; readonly editor: HostObservable<MaterialEditorView> }
  readonly refresh: () => Promise<void>
  readonly saveNote: (request: NoteWrite) => Promise<AtlasNote>
  readonly deleteNote: (note: AtlasNote) => Promise<void>
  readonly notify: (kind: 'saved' | 'failed') => void
  readonly openSource: (source: MaterialSource) => Promise<void>
  readonly uploadImage: (id: NoteId, file: File, signal: AbortSignal) => Promise<ImageAttachmentRef>
  readonly openEditor: (note: AtlasNote) => void
  readonly updateEditor: (initial: MaterialWorkspace, changes: { draft?: Partial<MaterialWorkspace['draft']>; reference?: string; uploading?: boolean }) => void
  readonly saveEditor: (initial: MaterialWorkspace) => Promise<AtlasNote | undefined>
  readonly copyEditor: () => Promise<AtlasNote | undefined>
  readonly useSavedEditor: () => void
  readonly closeEditor: () => void
}

type Props = PropsRuntime<'atlas.memory.materials'> & InjectFace<WorkbenchInjected> & PropsLocale<'atlas.workbench'> & PropsRenderFactories

const memoryKindIcons: Record<MemoryMaterialsOwnerProps['memories'][number]['kind'], React.JSX.Element> = {
  original: <IconFileTextOutlineRegular size={14} />,
  fact: <IconBadgeCheckOutlineRegular size={14} />,
  profile: <IconUserOutlineRegular size={14} />,
  method: <IconBookOpenOutlineRegular size={14} />,
}

/** 统一浏览记忆和素材；分页只改变展示，不修改领域数据。 @param props 记忆摘要、素材源及操作。 @returns 内容列表与独立编辑区。 */
export function WorkbenchPage(props: Props) {
  const { t } = props
  const collectionLabel = t(props.includeMaterials ? 'collectionTitle' : 'methodsTitle')
  const snapshot = props.useCatalog(value => value)
  const editor = props.useEditor(value => value)
  const workspaces = props.useWorkspaces(value => value.items)
  const sessions = props.useSessions(value => value.byId)
  const [candidate, setCandidate] = useState<{ note: AtlasNote; remember: boolean } | null>(null)
  const [noteId, setNoteId] = useState<NoteId | null>(null)
  const [scope, setScope] = useState('all')
  const [status, setStatus] = useState('available')
  const [more, setMore] = useState(false)
  const [showMaterialHelp, setShowMaterialHelp] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const surface = useRef<HTMLElement>(null)
  const noteAnchor = useRef<HTMLElement | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [search, setSearch] = useState('')
  const [contentFilter, setFilter] = useState<'all' | 'memory' | 'method' | 'material'>('memory')
  const filter = props.includeMaterials ? contentFilter : 'method'
  const [layout, setLayout] = useState<'cards' | 'list'>('list')
  const [color, setColor] = useState('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(12)
  const note = props.includeMaterials && props.selectedMemory === null ?
    snapshot.catalog.notes.find(item => item.id === noteId) ?? null : null
  const source = note?.source
  type Item = { kind: 'memory'; value: MemoryMaterialsOwnerProps['memories'][number] } | { kind: 'material'; value: AtlasNote }
  const items: Item[] = [
    ...props.memories.map(value => ({ kind: 'memory' as const, value })),
    ...(props.includeMaterials ? snapshot.catalog.notes.map(value => ({ kind: 'material' as const, value })) : []),
  ]
  const scopes = [...new Map(props.memories.map(({ scope: value }) => {
    const title = value.kind === 'personal' ? t('scope.personal') : value.kind === 'project' ?
      `${t('scope.project')} · ${workspaces.find(item => item.path === value.key)?.title || value.key}` :
      `${t('scope.session')} · ${sessions[value.key]?.displayTitle || value.key}`
    return [JSON.stringify(value), title] as const
  }))]
  const showsMaterials = props.includeMaterials && (filter === 'all' || filter === 'material')
  const materialLoadFailed = showsMaterials && snapshot.state === 'error'
  const loading = (filter !== 'material' && props.loadingMemory) || (showsMaterials && snapshot.state === 'loading')
  const query = search.trim().toLocaleLowerCase()
  const now = Date.now()
  const searchLabel = t(filter === 'method' ? 'searchMethods' : filter === 'all' ? 'search' : filter === 'material' ? 'searchMaterials' : 'searchMemories')
  const collection = items.filter(item => filter === 'all' || item.kind === filter ||
    filter === 'method' && item.kind === 'memory' && item.value.kind === 'method')
  const rows = collection.filter(item =>
    (item.kind === 'material' ? color === 'all' || item.value.color === color : ((scope === 'all' || JSON.stringify(item.value.scope) === scope) &&
      (status === 'all' || collectionStatus(item.value, now) === status || status === 'confirmed' && item.value.status === 'confirmed' || status === 'disabled' && !item.value.enabled))) &&
    (item.kind === 'memory' ? item.value.searchText : `${item.value.title} ${item.value.text} ${item.value.assets.join(' ')}`).toLocaleLowerCase().includes(query))
    .sort((left, right) => Number(right.kind === 'material' && right.value.pinned) - Number(left.kind === 'material' && left.value.pinned) ||
      right.value.updatedAt - left.value.updatedAt || left.value.id.localeCompare(right.value.id))
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const materialIndex = note === null ? -1 : rows.findIndex(item => item.kind === 'material' && item.value.id === note.id)
  const currentPage = materialIndex < 0 ? Math.min(page, pageCount) : Math.floor(materialIndex / pageSize) + 1
  const visible = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const editorOpen = props.creatingMaterial || editor.workspace !== null || candidate !== null
  const closeEditor = (): void => { props.closeEditor(); setCandidate(null); props.onCloseMaterial(); props.onMaterialEditing(false, 'material') }
  const resetMaterialDetail = (): void => { setNoteId(null); setMore(false); setShowMaterialHelp(false) }
  const clearDetail = (): void => { resetMaterialDetail(); props.onSelectMemory(null) }
  const resetFilters = (value: typeof filter): void => {
    clearDetail(); setScope('all'); setStatus(value === 'all' ? 'all' : 'available'); setColor('all'); setPage(1)
  }
  const selectCollection = (value: typeof filter): void => {
    resetFilters(value)
    setFilter(value); setLayout(value === 'material' ? 'cards' : 'list')
    props.onCollectionChange?.(value === 'method' ? 'memory' : value)
  }
  const revealSavedMaterial = (saved: AtlasNote): void => {
    selectCollection('material'); setSearch(''); setNoteId(saved.id); props.notify('saved')
  }
  const refresh = (): void => {
    if (showsMaterials) void props.refresh()
    if (filter !== 'material') void props.onRefreshMemory()
  }
  const closeDetail = (): void => {
    setPage(currentPage); resetMaterialDetail()
    const trigger = [...surface.current?.querySelectorAll<HTMLButtonElement>('[data-note-id]') ?? []]
      .find(button => button.dataset.noteId === noteId)
    trigger?.focus({ preventScroll: true })
  }
  const showType = props.includeMaterials && filter === 'all'
  const showScope = filter !== 'material'
  const filtersChanged = query !== '' || (showScope ? scope !== 'all' || status !== (showType ? 'all' : 'available') : color !== 'all')
  const filteredEmpty = collection.length > 0 || filtersChanged
  const emptyKey = collection.length > 0 ? 'empty' : filter === 'method' ? 'emptyMethods' :
    filter === 'memory' ? 'emptyMemories' : filter === 'material' ? 'emptyMaterials' : 'emptyLibrary'
  return <section ref={surface} className={css.page} aria-label={collectionLabel} data-show-type={showType} data-show-scope={showScope}>
    <div hidden={editorOpen}>
      <div className={css.toolbar}>
        <Input ref={searchInput} className={css.search ?? ''} icon={<IconSearchOutlineRegular size={16} />} type="search"
          value={search} aria-label={searchLabel} placeholder={searchLabel}
          onChange={(event) => { clearDetail(); setSearch(event.target.value); setPage(1) }} />
        {props.includeMaterials && <div className={css.collectionKinds} role="group" aria-label={t('filterType')}>
          {(['memory', 'method', 'material', 'all'] as const).map(value => <Button key={value} variant="ghost" aria-pressed={filter === value}
            onClick={() => { if (value !== filter) selectCollection(value) }}>{t(value === 'method' ? 'methodsTitle' : `filter.${value}`)}</Button>)}
        </div>}
        {(!props.includeMaterials || filter !== 'material') && <div className={css.filters}>
          <Select className={css.filterControl} aria-label={t('scope')} value={scope} onChange={(value) => { clearDetail(); setScope(value); setPage(1) }}
            options={[{ value: 'all', label: t('allScopes') }, ...scopes.map(([value, label]) => ({ value, label }))]} />
          <Select className={css.filterControl} aria-label={t('memoryStatus')} value={status}
            onChange={(value) => { clearDetail(); setStatus(value); setPage(1) }}
            options={[{ value: 'all', label: t('allStatuses') }, ...(['available', 'candidate', 'confirmed', 'withdrawn', 'disabled', 'future', 'expired', 'needs-review'] as const)
              .filter(value => value === 'candidate' ? props.memories.some(item => item.status === 'candidate') : value !== 'needs-review' || props.memories.some(item => item.reviewRequired))
              .map(value => ({ value, label: t(`status.${value}`) }))]} />
        </div>}
        {filter === 'material' && <Select value={color} aria-label={t('color')} options={[
          { value: 'all', label: t('allColors') }, ...(['neutral', 'yellow', 'blue', 'green', 'pink'] as const).map(value => ({ value, label: t(value) })),
        ]} onChange={(value) => { clearDetail(); setColor(value); setPage(1) }} />}
        <div className={css.toolbarActions}>
          <div className={css.modes} role="group" aria-label={t('displayMode')}>
            <Tooltip label={t('layout.cards')} portal><Button variant="ghost" aria-label={t('layout.cards')} aria-pressed={layout === 'cards'} onClick={() => { setLayout('cards') }}><IconGridOutlineRegular size={17} /></Button></Tooltip>
            <Tooltip label={t('layout.list')} portal><Button variant="ghost" aria-label={t('layout.list')} aria-pressed={layout === 'list'} onClick={() => { setLayout('list') }}><IconFlatListOutlineRegular size={17} /></Button></Tooltip>
          </div>
          <Tooltip label={t('refresh')} portal>
            <Button variant="ghost" aria-label={t('refresh')} disabled={loading} onClick={refresh}><IconRefreshOutlineRegular size={17} /></Button>
          </Tooltip>
        </div>
      </div>
      {showType && (scope !== 'all' || status !== 'all') && <p className={`${css.hint} ${css.filterHint}`}>{t('materialFilterHint')}</p>}
      {rows.length > 0 && <div className={css.collectionHead} data-layout={layout}>
        <span className={css.count}>{t('total', { count: rows.length })}</span>
        {layout === 'list' && <>
          {showType && <span className={css.columnLabel}>{t('filterType')}</span>}
          {showScope && <span className={css.columnLabel}>{t('classificationScope')}</span>}
        </>}
      </div>}
      {materialLoadFailed && <p className={css.error} role="alert">{t('loadFailed')}</p>}
      <div className={css.collection} data-layout={layout} role="list" aria-label={collectionLabel} aria-busy={loading}>
        {loading && rows.length === 0 && <div className={css.loadingCards} role="status" aria-label={t('loading')}>
          {[0, 1, 2, 3, 4, 5].map(index => <div className={css.contentCard} aria-hidden="true" key={index}><span className={css.skeleton} /><span className={css.skeleton} /><span className={css.skeleton} /></div>)}
        </div>}
        {visible.map((item) => {
          const practice = item.kind === 'memory' && item.value.kind === 'method'
          const originalTitle = item.value.title || item.value.text.slice(0, 40)
          const title = practice ? extractMarkdownPlainText(originalTitle) : originalTitle
          const availability = item.kind === 'memory' ? collectionStatus(item.value, now) : null
          const showDisabled = item.kind === 'memory' && !item.value.enabled && availability !== 'disabled'
          return <div role="listitem" key={`${item.kind}:${item.value.id}`}>
            <button type="button" className={css.contentCard} ref={(element) => { if (item.kind === 'material' && item.value.id === noteId) noteAnchor.current = element }}
              data-memory-id={item.kind === 'memory' ? item.value.id : undefined} data-note-id={item.kind === 'material' ? item.value.id : undefined}
              data-material-color={item.kind === 'material' ? item.value.color : undefined}
              aria-pressed={item.kind === 'memory' ? props.selectedMemory === item.value.id : noteId === item.value.id}
              onClick={(event) => {
                resetMaterialDetail()
                noteAnchor.current = event.currentTarget
                if (item.kind === 'memory') props.onSelectMemory(item.value.id)
                else { props.onSelectMemory(null); setNoteId(item.value.id) }
              }}>
              {showType && <span className={css.cardHeading}><span className={css.badge} data-kind={item.kind}>{item.kind === 'material' ? <IconStickyNoteOutlineRegular size={14} /> : memoryKindIcons[item.value.kind]}{t(`filter.${item.kind}`)}</span></span>}
              <strong>{title}{availability !== null && <span className={css.availability}>{t(`status.${availability}`)}</span>}{showDisabled && <span className={css.availability}>{t('status.disabled')}</span>}</strong>
              {item.kind === 'material' && layout === 'cards' && <MaterialCardPreview note={item.value} useResource={props.useResource} t={t} />}
              {item.value.text && item.value.text !== title && <span className={css.preview}>{item.kind === 'material' || practice ?
                extractMarkdownPlainText(item.value.text, { mode: 'first-paragraph' }) : item.value.text}</span>}
              {item.kind === 'memory' && <span className={css.recordScope}>{item.value.label}</span>}
            </button>
          </div>
        })}
      </div>
      {rows.length === 0 && !loading && !materialLoadFailed && <div className={css.empty} data-filtered={filteredEmpty || undefined}>
        {!filteredEmpty && <EmptyIllustration variant="memory" />}
        <p role="status">{t(emptyKey)}</p>
        {filtersChanged ? <Button variant="outline" size="sm" onClick={() => {
          resetFilters(filter); setSearch(''); searchInput.current?.focus()
        }}>{t('resetFilters')}</Button> : collection.length > 0 && showScope && status !== 'all' &&
          <Button variant="outline" size="sm" onClick={() => { setStatus('all'); setPage(1); searchInput.current?.focus() }}>{t('showAllStatuses')}</Button>}
      </div>}
      {rows.length > 12 && <nav className={css.pagination} aria-label={t('pagination')}>
        <label className={css.pageSize}>{t('pageSize')}<Select aria-label={t('pageSize')} value={String(pageSize)} onChange={(value) => { clearDetail(); setPageSize(Number(value)); setPage(1) }}
          options={[12, 24, 48].map(value => ({ value: String(value), label: String(value) }))} /></label>
        <div className={css.actions}>
          <Tooltip label={t('previous')} portal><Button variant="outline" disabled={currentPage === 1} aria-label={t('previous')} onClick={() => { clearDetail(); setPage(currentPage - 1) }}><IconChevronLeftOutlineRegular size={16} /></Button></Tooltip>
          <span aria-live="polite">{t('page', { current: currentPage, total: pageCount })}</span>
          <Tooltip label={t('next')} portal><Button variant="outline" disabled={currentPage === pageCount} aria-label={t('next')} onClick={() => { clearDetail(); setPage(currentPage + 1) }}><IconChevronRightOutlineRegular size={16} /></Button></Tooltip>
        </div>
      </nav>}
      {note !== null && !editorOpen && <AnchoredPanel key={note.id} anchorRef={noteAnchor} className={css.inspector} label={t('materialDetails')} onClose={closeDetail}>
        <header className={css.inspectorHeader}>
          <h2>{note.title || extractMarkdownPlainText(note.text, { mode: 'first-paragraph' }).slice(0, 40) || t('filter.material')}</h2>
          <Tooltip label={t('close')} portal><Button variant="ghost" size="sm" aria-label={t('close')} onClick={closeDetail}><IconCloseOutlineRegular size={16} /></Button></Tooltip>
        </header>
        <div className={css.inspectorBody}><MaterialDocument note={note} value={note.text} label={t('text')} useResource={props.useResource} t={t} /></div>
        <div className={css.actions}><Button variant="primary" onClick={() => { props.openEditor(structuredClone(note)); props.onMaterialEditing(true, 'material') }}><IconEditOutlineRegular size={16} />{t('edit')}</Button>
          <Button variant="ghost" onClick={() => { setCandidate({ note: structuredClone(note), remember: true }); props.onMaterialEditing(true, 'candidate') }}><IconBrainOutlineRegular size={16} />{t('rememberExcerpt')}</Button>
          <Menu portal open={more} onClose={() => { setMore(false) }} items={[
            { id: 'candidate', label: t('makeCandidate') },
            { id: 'help', label: t('materialHelp'), icon: <IconInfoOutlineRegular size={16} /> },
            { id: 'delete', label: t('delete'), danger: true },
          ]} onSelect={(id) => {
            setMore(false)
            if (id === 'candidate') { setCandidate({ note: structuredClone(note), remember: false }); props.onMaterialEditing(true, 'candidate') }
            else if (id === 'help') setShowMaterialHelp(value => !value)
            else if (id === 'delete') setDeleting(true)
          }} anchor={<Tooltip label={t('more')} portal>
            <Button variant="ghost" aria-label={t('more')} aria-haspopup="menu" aria-expanded={more} onClick={() => { setMore(!more) }}><IconEllipsisOutlineRegular size={18} /></Button>
          </Tooltip>} />
        </div>
        {showMaterialHelp && <p className={css.hint} role="status">{t('materialHint')}</p>}
        {source && <details className={css.detailSection}><summary>{t('sourceAnswer')}</summary>
          <MaterialDocument note={note} value={source.text} label={t('sourceAnswer')} useResource={props.useResource} t={t} />
          <Button variant="outline" size="sm" onClick={() => { void props.openSource(source) }}>{t('sourceSession')}</Button>
        </details>}
        {note.assets.length > 0 && <details className={css.detailSection}>
          <summary>{t('assets')} ({note.assets.length})</summary>
          <ul className={css.detailReferences}>{note.assets.map(value => <li key={value}>{value}</li>)}</ul>
        </details>}
      </AnchoredPanel>}
    </div>
    {(props.creatingMaterial || editor.workspace !== null) && <NoteEditor view={editor} update={(initial, changes) => {
      props.updateEditor(initial, changes)
      if (changes.draft || changes.reference !== undefined || changes.uploading) props.onMaterialEditing(true, 'material')
    }}
    save={async (initial) => {
      const saved = await props.saveEditor(initial)
      if (saved) revealSavedMaterial(saved)
      return saved
    }} copy={async () => {
      const saved = await props.copyEditor()
      if (saved) revealSavedMaterial(saved)
      return saved
    }} useSaved={props.useSavedEditor} onClose={closeEditor} uploadImage={props.uploadImage} useResource={props.useResource} t={t} />}
    {candidate !== null && (candidate.remember ? props.renderFactorySlot('atlas.memory.remember', {
      source: { text: candidate.note.text, label: `${candidate.note.title} · ${t('revision', { version: candidate.note.version })} · ${candidate.note.id}` },
      onClose: closeEditor,
    }) : <CandidateEditor note={candidate.note} onCandidate={props.onCandidate} renderFactorySlot={props.renderFactorySlot}
      onViewCandidates={props.onViewCandidates} onClose={closeEditor} t={t} />)}
    <Modal open={deleting} title={t('deleteConfirm')} description={t('deleteHint')} closeLabel={t('close')} onClose={() => { if (!deletingBusy) setDeleting(false) }} footer={<div className={css.actions}><Button disabled={deletingBusy} variant="outline" onClick={() => { setDeleting(false) }}>{t('cancel')}</Button><Button variant="primary" disabled={deletingBusy} onClick={() => {
      if (note === null || deletingBusy) return
      setDeletingBusy(true)
      void props.deleteNote(note).then(() => { setDeleting(false); clearDetail(); props.notify('saved') }).catch(() => { props.notify('failed') }).finally(() => { setDeletingBusy(false) })
    }}>{t('confirmDelete')}</Button></div>} />
  </section>
}
