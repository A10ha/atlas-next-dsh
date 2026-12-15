/** 记忆库的浏览、详情与编辑入口；领域状态通过注入读取。 @module */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { methodCheckState } from '@deepseek-ai/dsh-atlas-memory/recall-evidence'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, Menu, Tooltip, Toast, IconChevronDownOutlineRegular, IconNetworkOutlineRegular, IconClockOutlineRegular, IconChecklistOutlineRegular, IconLibraryOutlineRegular, IconPlusOutlineRegular, IconInfoOutlineRegular, IconSettingsOutlineRegular, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, PropsRenderSlots, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { EntityClassificationStart, EntityClassificationControl, AtlasMemoryId, AtlasValidationId, AtlasPreparationId, MethodPrepareRequest, MemoryEntry, MemorySnapshot, MemoryGraphQuery, MemoryKind, MemoryCreateRequest, MemoryEditRequest, MemoryControls, MemoryRelation, MethodValidateRequest, MemoryScope, MemoryLearningSettings, MemoryReviewRequest, AtlasLearningBatchId, MemoryEntityCommand, MemoryEntityQuery, MemoryEntityCreateRequest } from '@deepseek-ai/dsh-atlas-memory/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MethodWorkspace } from './method-draft.ts'
import type { MemoryView } from './controller.ts'
import type { ClassificationView } from './classification-controller.ts'
import type { MemoryModelChoices } from './model-choices.ts'
import type {} from './locales.ts'
import { EntityView } from './EntityView.tsx'
import { EntityBackfillPanel } from './EntityBackfillPanel.tsx'
import { EntityEditor } from './EntityEditor.tsx'
import { MemoryEditor } from './MemoryEditor.tsx'
import { MemoryDetail } from './MemoryDetail.tsx'
import { MethodEditor } from './MethodEditor.tsx'
import { GovernanceView } from './GovernanceView.tsx'
import { awaitsReview, reviewList } from './review-list.ts'
import { LearningStatus } from './LearningStatus.tsx'
import type { MemorySourceAddress } from './MemorySourceLinks.tsx'
import type { LearningView } from './learning-controller.ts'
import type { MemoryKnowledgeLinkCommand } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryMaterialsOwnerProps } from './slot-contract.ts'
import css from './MemoryPage.module.css'

/** 页面使用的领域操作与稳定可观察源。 */
export interface MemoryInjected {
  hooks: { memory: HostObservable<MemoryView>
    models: HostObservable<MemoryModelChoices>
    learning: HostObservable<LearningView | null> }
  onRefresh(this: void): Promise<void>
  onLoadModels(this: void): Promise<void>
  onGraph(this: void, query: MemoryGraphQuery): Promise<void>
  onCandidate: MemoryMaterialsOwnerProps['onCandidate']
  onCreate(this: void, request: MemoryCreateRequest): Promise<boolean>
  onEdit(this: void, request: MemoryEditRequest): Promise<boolean>
  onOpenSource?: ((source: MemorySourceAddress) => void) | undefined
  onControls(this: void, request: { ifRevision: number; value: MemoryControls }): Promise<boolean>
  onLearning(this: void, request: { ifPolicyRevision: number; value: MemoryLearningSettings }): Promise<boolean>
  onTemporary(this: void, request: { sessionId: SessionId; temporary: boolean; ifPolicyRevision: number }): Promise<boolean>
  onReview(this: void, request: MemoryReviewRequest): Promise<boolean>
  onReviewWorkspace(this: void, value: MemoryView['reviewWorkspace']): void
  onReadLearning(this: void): Promise<void>
  onCancelLearning(this: void): Promise<void>
  onRetryLearning(this: void, id: AtlasLearningBatchId): Promise<void>
  onEntity(this: void, request: MemoryEntityCreateRequest): Promise<boolean>
  onEntityCommand(this: void, request: MemoryEntityCommand): Promise<boolean>
  onQueryEntities(this: void, request: MemoryEntityQuery): Promise<void>
  onRetrievalStatus(this: void): Promise<void>
  onRebuildIndex(this: void): Promise<void>
  onRelate(this: void, request: MemoryRelation): Promise<boolean>
  onKnowledgeLink?(this: void, request: MemoryKnowledgeLinkCommand): Promise<boolean>
  onMethodWorkspace(this: void, value: MethodWorkspace | undefined): void
  /** 保留素材编辑布局。 @param editing 是否有打开的素材工作区。 */
  onMaterialEditing(this: void, editing: boolean): void
  onPrepare(this: void, request: MethodPrepareRequest): Promise<MemoryEntry | null>
  onCancelPreparation(this: void, id: AtlasPreparationId): Promise<boolean>
  onValidate(this: void, request: MethodValidateRequest): Promise<boolean>
  onCancelValidation(this: void, id: AtlasValidationId): Promise<void>
}
/** 分类页独立订阅任务，其他记忆组件不承担这份状态。 */
export interface ClassificationInjected {
  hooks: { classification: HostObservable<ClassificationView> }
  onStartClassification(this: void, request: Omit<EntityClassificationStart, 'id'>): Promise<void>
  onControlClassification(this: void, request: EntityClassificationControl): Promise<void>
  onReadClassification(this: void): Promise<void>
}
/** 主页面由框架派生的属性。 */
export type MemoryPageProps = PropsRuntime<'main'> & InjectFace<MemoryInjected & ClassificationInjected> & PropsLocale<'atlas.memory'> &
  PropsRenderSlots<'atlas.memory.materials'> & PropsRenderFactories & { openPreferences?: ((this: void) => void) | undefined }

/** 侧栏图标。 @param props 侧栏布局。 @returns 记忆库图标。 */
export function MemoryIcon({ size }: PropsRuntime<'sidebar.panellist'>) { return <IconLibraryOutlineRegular size={size} /> }

/** 主视图保留列表状态，编辑期间不显示其他版本操作。 @param props 领域读回和操作。 @returns 记忆库。 */
export function MemoryPage(props: MemoryPageProps) {
  const { t } = props
  const view = props.useMemory(value => value)
  const learning = props.useLearning(value => value)
  const canOpenPreferences = props.useRemoteAccess('settings/describe')
  const workspaces = props.useWorkspaces(value => value.items)
  const sessions = props.useSessions(value => value.byId)
  const page = useRef<HTMLElement>(null)
  const memoryAnchor = useRef<HTMLElement | null>(null)
  const browseScroll = useRef(0)
  const [tab, setTab] = useState<'memory' | 'entities' | 'review'>(() => {
    if (view.reviewWorkspace || view.methodWorkspace?.entry && awaitsReview(view.methodWorkspace.entry)) return 'review'
    if (view.classificationNavigation) return 'entities'
    return 'memory'
  })
  const classificationNavigation = useRef(0)
  const [newMenu, setNewMenu] = useState(false)
  const [libraryVersion, setLibraryVersion] = useState(0)
  const [selected, setSelected] = useState<AtlasMemoryId | null>(view.methodWorkspace?.id ?? null)
  const [inspected, setInspected] = useState<{ entry: MemoryEntry; snapshot: MemorySnapshot } | null>(null)
  const [creating, setCreating] = useState<MemoryKind | null>(null)
  const [editor, setEditor] = useState<{ kind: 'edit'; entry: MemoryEntry } | null>(null)
  const [creatingMaterial, setCreatingMaterial] = useState(false)
  const [transientMaterialEditing, setTransientMaterialEditing] = useState(false)
  const materialEditing = view.materialEditing ?? false
  const [entityEditor, setEntityEditor] = useState(false)
  const [collection, setCollection] = useState<'pending' | 'changes'>('pending')
  const pending = useMemo(() => reviewList(view.catalog), [view.catalog])
  const rows = (view.catalog?.entries ?? []).filter(entry => entry.status !== 'forgotten' &&
    (tab === 'review' ? awaitsReview(entry) : !awaitsReview(entry)))
  const entry = rows.find(item => item.id === selected) ??
    (view.error !== null && inspected?.entry.id === selected ? inspected.entry : undefined)
  const detailSnapshot = view.catalog ?? inspected?.snapshot
  const scopeName = (scope: MemoryScope): string => scope.kind === 'project' ?
    workspaces.find(workspace => workspace.path === scope.key)?.title || t('scope.project') :
    scope.kind === 'session' ? sessions[scope.key]?.displayTitle || t('scope.session') : t('scope.personal')
  const standardEditor = creating !== null || editor !== null || view.methodWorkspace !== undefined
  const memoryEditing = standardEditor || view.reviewWorkspace !== undefined
  const editing = memoryEditing || creatingMaterial || materialEditing || transientMaterialEditing
  useLayoutEffect(() => {
    if (!editing && view.classificationNavigation && classificationNavigation.current !== view.classificationNavigation) {
      classificationNavigation.current = view.classificationNavigation
      setTab('entities'); setSelected(null); setCollection('pending')
    }
  }, [view.classificationNavigation, editing])
  const governanceVisible = tab === 'review' || view.reviewWorkspace !== undefined
  const governance = view.catalog?.governance
  const selectMemory = (id: AtlasMemoryId | null): void => {
    memoryAnchor.current = [...page.current?.querySelectorAll<HTMLElement>('[data-memory-id]') ?? []]
      .find(button => button.dataset.memoryId === id) ?? null
    setSelected(id)
    const entry = view.catalog?.entries.find(value => value.id === id)
    setInspected(entry !== undefined && view.catalog !== null ? { entry, snapshot: view.catalog } : null)
  }
  const beginEditing = (): void => { browseScroll.current = (page.current as HTMLElement).scrollTop }
  useLayoutEffect(() => { (page.current as HTMLElement).scrollTop = editing ? 0 : browseScroll.current }, [editing])
  const closeDetail = (): void => { setSelected(null); [...(page.current as HTMLElement).querySelectorAll<HTMLButtonElement>('[data-memory-id]')].find(button => button.dataset.memoryId === selected)?.focus({ preventScroll: true }) }
  const closeEditor = (): void => { setCreating(null); setEditor(null); props.onMethodWorkspace(undefined) }
  const openMethod = (value: MemoryEntry | null, advanced = false): void => {
    beginEditing(); setCreating(null); setEditor(null); setCollection('pending'); setTab(value && awaitsReview(value) ? 'review' : 'memory')
    props.onMethodWorkspace({ id: value?.id ?? randomUUID() as AtlasMemoryId, entry: value,
      instruction: value?.methodPlan?.instruction ?? value?.text ?? '', scope: value?.scope ?? { kind: 'personal' }, route: '', draft: null, attempt: null, advanced: advanced || undefined })
    if (advanced) void props.onLoadModels()
  }
  const saveNew = async (request: MemoryCreateRequest): Promise<boolean> => {
    const saved = await props.onCreate(request)
    if (saved) {
      setLibraryVersion(version => version + 1)
      setTab(request.candidate ? 'review' : 'memory')
      setCollection('pending')
    }
    return saved
  }
  const createContent = (id: string): void => {
    setNewMenu(false)
    if (id !== 'entity') beginEditing()
    setSelected(null)
    if (id === 'material') { setTab('memory'); setCreatingMaterial(true) }
    else if (id === 'entity') setEntityEditor(true)
    else if (id === 'method') openMethod(null)
    else { setTab('memory'); setCreating('fact') }
  }
  return <section ref={page} className={css.page} aria-label={t('title')}>
    {!editing && <>
      <header className={css.header}><div className={css.heading}><h1>{t('title')}</h1><Tooltip label={t('description')} openOnClick portal><Button variant="ghost" aria-label={t('help')}><IconInfoOutlineRegular size={16} /></Button></Tooltip></div>
        <div className={css.actions}>
          {canOpenPreferences && props.openPreferences !== undefined && <Tooltip label={t('preferences')} portal><Button variant="ghost" aria-label={t('preferences')}
            onClick={props.openPreferences}><IconSettingsOutlineRegular size={17} /></Button></Tooltip>}
          {tab === 'entities' && <Button variant="primary" onClick={() => { createContent('entity') }}>
            <IconPlusOutlineRegular size={16} />{t('addEntity')}
          </Button>}
          {tab === 'memory' && <Menu portal open={newMenu} onClose={() => { setNewMenu(false) }} onSelect={createContent}
            items={[{ id: 'memory', label: t('newMemory') }, { id: 'method', label: t('newMethod') }, { id: 'material', label: t('newMaterial') }]}
            anchor={<Button variant="primary" aria-haspopup="menu" aria-expanded={newMenu} onClick={() => { setNewMenu(!newMenu) }}>
              <IconPlusOutlineRegular size={16} />{t('newContent')}<IconChevronDownOutlineRegular size={14} />
            </Button>} />}
        </div>
      </header>
      <nav className={css.tabs} aria-label={t('contentTabs')}>{(['memory', 'entities', 'review'] as const).map(value =>
        <Button key={value} variant="ghost" aria-pressed={tab === value} onClick={() => {
          setTab(value); setSelected(null); setCollection('pending'); setNewMenu(false)
        }}>{value === 'memory' ? <IconLibraryOutlineRegular size={16} /> : value === 'entities' ? <IconNetworkOutlineRegular size={16} /> :
            <IconChecklistOutlineRegular size={16} />}
          {value === 'review' && pending.length > 0 ? t('review.pendingCount', { count: pending.length }) : t(`tab.${value}`)}
        </Button>)}</nav>
      {tab === 'review' && governance !== undefined && <div className={css.actions} aria-label={t('review.collections')}>
        {collection === 'pending' && governance.changes.length > 0 && <Button variant="ghost" onClick={() => {
          setSelected(null); setCollection('changes')
        }}><IconClockOutlineRegular size={16} />{t('changes.title')}</Button>}
        {learning !== null && governance.learning.mode !== 'manual' && <LearningStatus view={learning} mode={governance.learning.mode} hideIdle
          failedBatch={governance.batches.findLast(value => value.status === 'failed')?.id}
          onRefresh={props.onReadLearning} onCancel={props.onCancelLearning} onRetry={props.onRetryLearning} t={t} />}
      </div>}
    </>}
    {view.error !== null && !memoryEditing && !governanceVisible && <p role="alert" className={css.error}>{t(view.error)}</p>}
    {tab === 'entities' ? <EntityView {...props} backfill={scope => <EntityBackfillPanel key={JSON.stringify(scope)} scope={scope} {...props} />} /> : <>
      {!governanceVisible && <div key={libraryVersion} className={css.browse} hidden={memoryEditing}>
        {props.renderSlot('atlas.memory.materials', {
          memories: rows.map(item => ({ id: item.id, kind: item.kind, title: item.title, text: item.text, searchText: `${item.title} ${item.text} ${item.source.text}`,
            label: `${t(`kind.${item.kind}`)} · ${scopeName(item.scope)}${item.kind === 'method' ? ` · ${t(`practice.check.${methodCheckState(item)}`)}` : ''}`,
            scope: item.scope, status: item.status, enabled: item.enabled,
            validFrom: item.validFrom, validUntil: item.validUntil, updatedAt: item.updatedAt })),
          loadingMemory: view.loading, includeMaterials: true,
          creatingMaterial, selectedMemory: selected,
          onCloseMaterial: () => { setCreatingMaterial(false); setTransientMaterialEditing(false); props.onMaterialEditing(false) },
          onMaterialEditing: (value, kind) => {
            if (value && !editing) beginEditing()
            if (kind === 'candidate') setTransientMaterialEditing(value)
            else props.onMaterialEditing(value)
          },
          onSelectMemory: selectMemory, onRefreshMemory: props.onRefresh, onCandidate: props.onCandidate,
          onViewCandidates: () => { setTab('review'); setCollection('pending'); setSelected(null); void props.onRefresh() },
        })}
      </div>}
      {governanceVisible && !standardEditor && view.catalog === null && (view.error === null ?
        <p role="status">{t('loading')}</p> : <div className={css.actions}>
          <p role="alert" className={css.error}>{t(view.error)}</p>
          <Button variant="outline" disabled={view.loading} onClick={() => { void props.onRefresh() }}>{t('refresh')}</Button>
        </div>)}
      {!standardEditor && governanceVisible && view.catalog !== null && <GovernanceView catalog={view.catalog}
        section={collection} pending={pending} workspace={view.reviewWorkspace} actions={props} busy={view.busy}
        error={view.error === null ? null : t(view.error)} onClose={() => { setCollection('pending') }}
        onViewMemory={(id) => {
          setCollection('pending'); props.onReviewWorkspace(undefined)
          const current = view.catalog?.entries.find(value => value.id === id)
          setTab(current && awaitsReview(current) ? 'review' : 'memory')
          selectMemory(id)
        }} scopeName={scopeName} sessionName={id => sessions[id]?.displayTitle}
        renderFactorySlot={props.renderFactorySlot} t={t} />}
      {entry !== undefined && detailSnapshot !== undefined && !editing &&
        <MemoryDetail key={entry.id} entry={entry} state={detailSnapshot}
          links={view.graph?.knowledgeLinks} linksLoading={view.graphLoading}
          actions={props} busy={view.busy} t={t} anchorRef={memoryAnchor} scopeName={scopeName}
          scopeLabel={scopeName(entry.scope)} onCheckMethod={() => { openMethod(entry, true) }}
          onClose={closeDetail} onEdit={() => { if (entry.kind === 'method') openMethod(entry); else { beginEditing(); setEditor({ kind: 'edit', entry }) } }} />}
      {view.methodWorkspace !== undefined && (view.methodWorkspace.advanced ? <MethodEditor
        workspace={view.methodWorkspace} actions={props} busy={view.busy}
        error={view.error === null ? null : t(view.error)} onClose={closeEditor} renderFactorySlot={props.renderFactorySlot} t={t} /> :
        <MemoryEditor scopeName={scopeName} key={view.methodWorkspace.id} entry={view.methodWorkspace.entry} kind="method" busy={view.busy}
          entities={view.catalog?.entities ?? []} error={view.error === null ? null : t(view.error)}
          onCreate={saveNew} onEdit={props.onEdit} onClose={closeEditor}
          teaching={view.methodWorkspace.teaching}
          onTeaching={(teaching) => { if (view.methodWorkspace) props.onMethodWorkspace({ ...view.methodWorkspace, teaching }) }}
          onAdvanced={() => {
            if (view.methodWorkspace) { props.onMethodWorkspace({ ...view.methodWorkspace, advanced: true }); void props.onLoadModels() }
          }}
          renderFactorySlot={props.renderFactorySlot} t={t} />)}
      {creating !== null && creating !== 'method' && <MemoryEditor scopeName={scopeName} entry={null} kind={creating} busy={view.busy}
        entities={view.catalog?.entities ?? []}
        error={view.error === null ? null : t(view.error)} onCreate={saveNew} onEdit={props.onEdit}
        onClose={closeEditor} renderFactorySlot={props.renderFactorySlot} t={t} />}
      {editor?.kind === 'edit' && editor.entry.kind !== 'method' && <MemoryEditor scopeName={scopeName} entry={editor.entry} kind={editor.entry.kind} busy={view.busy} error={view.error === null ? null : t(view.error)} onCreate={saveNew} onEdit={props.onEdit}
        entities={view.catalog?.entities ?? []}
        onClose={closeEditor} renderFactorySlot={props.renderFactorySlot} t={t} />}
    </>}
    {entityEditor && <EntityEditor busy={view.busy} onEntity={props.onEntity} onClose={() => { setEntityEditor(false) }}
      renderFactorySlot={props.renderFactorySlot} t={t} />}
  </section>
}

/** 全局保存反馈跟随插件，不随编辑区关闭而丢失。 @param props 保存状态与关闭反馈。 @returns 保存提示。 */
export function MemoryNotice({ useMemory, dismiss, t }: InjectFace<Pick<MemoryInjected, 'hooks'>> & PropsLocale<'atlas.memory'> & { dismiss(this: void): void }) {
  const view = useMemory(value => value)
  if (view.saved) return <Toast text={t('saved')} tone="success" onDone={dismiss} />
  if (view.failureNotice === undefined) return null
  return <Toast text={t(view.failureNotice)} icon={<IconWarningOutlineRegular size={16} />} onDone={dismiss} />
}
