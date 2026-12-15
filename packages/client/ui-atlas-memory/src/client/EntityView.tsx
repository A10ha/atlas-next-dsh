/** 当前范围的图谱工作区，详情与来源始终读取当前投影。 @module */
import { type ReactNode, useId, useMemo, useRef, useState } from 'react'
import { AnchoredPanel, Button, EmptyIllustration, Input, Select, Switch, Tooltip, IconCloseOutlineRegular, IconLoadingOutlineRegular,
  IconCheckOutlineRegular, IconClockOutlineRegular, IconRefreshOutlineRegular, IconNetworkOutlineRegular, IconFlatListOutlineRegular,
  IconSlidersTwoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntityType, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryPageProps } from './MemoryPage.tsx'
import { GraphCanvas } from './GraphCanvas.tsx'
import { GraphSearch } from './GraphSearch.tsx'
import { searchGraph, type GraphMatch } from './graph-search.ts'
import { graphScene, relationKey } from './graph-model.ts'
import { EntityActions } from './EntityActions.tsx'
import { entityTypeOptions, entityTypes, localDateTime } from './entity-ui.ts'
import management from './EntityManagement.module.css'
import palette from './EntityType.module.css'
import { EntityTypeLabel } from './EntityTypeLabel.tsx'
import { MemorySourceLinks } from './MemorySourceLinks.tsx'
import { KnowledgeLinkList } from './KnowledgeLinks.tsx'
import css from './EntityView.module.css'

type Props = Pick<MemoryPageProps, 'useMemory' | 'onGraph' | 'onQueryEntities' | 'onEntityCommand' |
  'onOpenSource' | 't' | 'renderFactorySlot'> & { backfill?: (scope: MemoryScope) => ReactNode }
type Selection = { kind: 'entity'; id: AtlasEntityId } | { kind: 'relation'; key: string }

/**
 * 提供图谱、等价列表和可追溯详情；筛选不修改持久数据。
 * @param props 领域投影及范围查询操作。
 * @returns 实体图谱工作区。
 */
export function EntityView({ useMemory, onGraph, onQueryEntities, onEntityCommand, onOpenSource, t, renderFactorySlot, backfill }: Props) {
  const { graph: projection, graphLoading, graphQuery, error, catalog, busy, entityPage, entityQuery, entitiesLoading } =
    useMemory(value => value)
  const graph = graphLoading || error !== null ? null : projection
  const [mode, setMode] = useState<'graph' | 'list'>('graph')
  const [search, setSearch] = useState('')
  const [type, setType] = useState<MemoryEntityType | ''>('')
  const [includeMerged, setIncludeMerged] = useState(false)
  const [filter, setFilter] = useState<'all' | 'linked' | 'isolated'>('all')
  const [toolbarPanel, setToolbarPanel] = useState<'filters' | 'time' | null>(null)
  const filterTrigger = useRef<HTMLButtonElement>(null)
  const timeTrigger = useRef<HTMLButtonElement>(null)
  const scope = graphQuery.scope
  const [candidates, setCandidates] = useState(graphQuery.includeCandidates)
  const [asOfText, setAsOfText] = useState(localDateTime(graphQuery.asOf))
  const [untilText, setUntilText] = useState(localDateTime(graphQuery.until))
  const [knownText, setKnownText] = useState(localDateTime(graphQuery.knownAt))
  const [compareText, setCompareText] = useState(localDateTime(graphQuery.compareAt))
  const asOf = asOfText === '' ? undefined : Date.parse(asOfText)
  const until = untilText === '' ? undefined : Date.parse(untilText)
  const knownAt = knownText === '' ? undefined : Date.parse(knownText)
  const compareAt = compareText === '' ? undefined : Date.parse(compareText)
  const historical = graphQuery.asOf !== undefined || graphQuery.knownAt !== undefined
  const invalidDates = [asOf, until, knownAt, compareAt].some(value => value !== undefined && !Number.isFinite(value)) ||
    until !== undefined && (asOf === undefined || until <= asOf) ||
    compareAt !== undefined && (asOf === undefined || compareAt === asOf || until !== undefined)
  const usingTime = asOfText !== '' || untilText !== '' || knownText !== '' || compareText !== ''
  const filterCount = [type !== '', mode === 'graph' && filter !== 'all', asOf === undefined && knownAt === undefined && candidates,
    mode === 'list' && includeMerged].filter(Boolean).length
  const [selection, setSelection] = useState<Selection | null>(null)
  const [memory, setMemory] = useState<AtlasMemoryId | null>(null)
  const [focus, setFocus] = useState<AtlasEntityId | null>(null)
  const [locate, setLocate] = useState<{ id: AtlasEntityId; request: number } | null>(null)
  const filtersChanged = candidates !== graphQuery.includeCandidates || asOf !== graphQuery.asOf || until !== graphQuery.until ||
    knownAt !== graphQuery.knownAt || compareAt !== graphQuery.compareAt ||
    search.trim() !== (graphQuery.query ?? '') || type !== (graphQuery.type ?? '')
  const refresh = (): void => {
    void onGraph(graphQuery)
    void onQueryEntities(entityQuery ?? { scope: graphQuery.scope, offset: 0, limit: 20 })
  }
  const workspace = useRef<HTMLDivElement>(null)
  const detailsId = useId()
  const entityAnchor = useRef<HTMLElement | null>(null)
  const scene = useMemo(() => graphScene(graph?.entities ?? [], graph?.relations ?? [], graph?.entries ?? []), [graph])
  const results = useMemo(() => searchGraph(graph, search), [graph, search])
  const matchedNodes = [...new Set([...(graph?.matchedEntityIds ?? []), ...results.flatMap(row => row.kind === 'entity' ? [row.id] : [row.from, row.to])])]
  const matchedLinks = results.flatMap(row => row.kind === 'relation' ? [row.key] : [])
  const neighborhood = new Set<AtlasEntityId>(focus === null ? [] : [focus])
  for (const { value } of scene.relations) if (value.from === focus || value.to === focus) {
    neighborhood.add(value.from); neighborhood.add(value.to)
  }
  const visible = scene.nodes.filter(node => (focus === null || neighborhood.has(node.entity.id)) &&
    (filter === 'all' || (filter === 'linked' ? node.degree > 0 : node.degree === 0)))
  const visibleIds = visible.map(node => node.entity.id)
  const typeCounts = new Map<MemoryEntityType, number>()
  for (const node of visible) {
    const type = node.entity.type ?? 'unclassified'
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1)
  }
  const visibleSet = new Set(visibleIds)
  const visibleRelations = scene.relations.filter(row => visibleSet.has(row.value.from) && visibleSet.has(row.value.to))
  const listed = (entityPage?.items ?? []).filter(row => search.trim() === '' || [row.entity.name, ...row.entity.aliases,
    row.entity.description ?? ''].some(value => value.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))
  const entity = selection?.kind === 'entity' ? catalog?.entities.find(value => value.id === selection.id && !value.removed) ??
    scene.nodes.find(node => node.entity.id === selection.id)?.entity : undefined
  const relation = selection?.kind === 'relation' ? scene.relations.find(row => relationKey(row.value) === selection.key)?.value : undefined
  const connected = scene.relations.map(row => row.value).filter(row => row.from === entity?.id || row.to === entity?.id)
  const entityIds = new Set(entity === undefined ? [] : [entity.id,
    ...(catalog?.entities.filter(value => !value.removed && value.mergedInto === entity.id).map(value => value.id) ?? [])])
  const related = graph?.entries.filter(entry => entity !== undefined &&
    (entry.entities.some(id => entityIds.has(id)) || connected.some(row => row.memoryId === entry.id))) ?? []
  const evidence = relation ? graph?.entries.find(entry => entry.id === relation.memoryId) :
    related.find(entry => entry.id === memory) ?? related[0]
  const typeEvidence = entity?.type && entity.type !== 'unclassified' && !entity.independent?.type ?
    entity.evidence?.findLast(item => item.type === entity.type) : undefined
  const typeSource = !historical && typeEvidence && catalog?.entries.find(entry => entry.id === typeEvidence.memoryId &&
    entry.revision === typeEvidence.revision && entry.status === 'confirmed' && entry.enabled)
  const datedEvidence = evidence !== undefined && (evidence.validFrom != null || evidence.validUntil != null)
  const timeline = evidence?.seriesId === undefined ? (datedEvidence ? [evidence] : []) :
    [evidence, ...[...(graph?.entries ?? []), ...(graph?.timeline ?? [])]
      .filter(value => value.id !== evidence.id && value.seriesId === evidence.seriesId)]
      .sort((a, b) => (a.validFrom ?? -Infinity) - (b.validFrom ?? -Infinity) || a.createdAt - b.createdAt)
  const formatTime = (time: number | null | undefined, empty: 'graph.noDate' | 'graph.noEnd'): string => time == null ? t(empty) :
    new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const detailsOpen = entity !== undefined || relation !== undefined
  const select = (id: AtlasEntityId): void => {
    setSelection({ kind: 'entity', id }); setMemory(null)
    if (mode === 'list') void onGraph({ ...graphQuery, query: undefined, type: undefined, entityId: id })
  }
  const clear = (): void => { setSelection(null); setMemory(null) }
  const close = (): void => {
    const host = workspace.current as HTMLDivElement
    const targets = host.querySelectorAll<HTMLButtonElement>('[data-entity-id]')
    const target = Array.from(targets).find(node => node.dataset.entityId === entity?.id)
    const fallback = host.querySelector<HTMLElement>('[data-entity-canvas]')
    ;(target ?? fallback)?.focus({ preventScroll: true })
    clear()
  }
  const chooseResult = (result: GraphMatch): void => {
    setFilter('all'); setFocus(null)
    const id = result.kind === 'entity' ? result.id : result.from
    if (result.kind === 'entity') select(result.id)
    else { setSelection({ kind: 'relation', key: result.key }); setMemory(null) }
    setLocate(previous => ({ id, request: (previous?.request ?? 0) + 1 }))
  }
  const entitiesById = useMemo(() => new Map(scene.nodes.map(node => [node.entity.id, node.entity])), [scene])
  const from = relation && entitiesById.get(relation.from)
  const to = relation && entitiesById.get(relation.to)
  const heading = useRef<HTMLHeadingElement>(null)
  const relationRows = connected.map(row =>
    <button type="button" key={relationKey(row)} className={css.detailRow} onClick={() => {
      setSearch(''); setFilter('all'); setSelection({ kind: 'relation', key: relationKey(row) }); setMemory(null); heading.current?.focus()
    }}>{entitiesById.get(row.from)?.name} → <strong>{row.label}</strong> → {entitiesById.get(row.to)?.name}</button>)
  const detailContent = <>
    <div className={css.inspectorHeading}><span>{t(entity !== undefined ? 'nodeDetails' : 'relationDetails')}</span>
      <Tooltip label={t('closeDetails')} portal><Button size="sm" variant="ghost" aria-label={t('closeDetails')} onClick={close}><IconCloseOutlineRegular size={16} /></Button></Tooltip></div>
    <div className={css.detailTitle}><h3 ref={heading} tabIndex={-1}>{entity?.name ?? relation?.label}</h3>
      {entity && <EntityTypeLabel type={entity.type} t={t} />}{entity?.mergedInto && <small>{t('entity.merged')}</small>}</div>
    {entity && <>
      {entity.description && <p className={css.body}>{entity.description}</p>}
      <dl className={css.properties}>
        {entity.aliases.length > 0 && <><dt>{t('entityAliases')}</dt><dd>{entity.aliases.join(' · ')}</dd></>}
        <dt>{t('scope')}</dt><dd>{t(`scope.${entity.scope.kind}`)}{entity.scope.kind !== 'personal' && <small>{entity.scope.key}</small>}</dd>
      </dl>
      {connected.length > 0 && <section className={css.detailSection}><h4>{t('relatedRelations')} ({connected.length})</h4>{relationRows.slice(0, 3)}
        {relationRows.length > 3 && <details><summary>{t('graph.moreRelations', { count: relationRows.length - 3 })}</summary>{relationRows.slice(3)}</details>}</section>}
    </>}
    {relation && from && to && <dl className={css.endpoints}>
      {([{ role: 'relation.from', endpoint: from }, { role: 'relation.to', endpoint: to }] as const).map(({ role, endpoint }) =>
        <div key={role}><dt>{t(role)}</dt><dd><button type="button" className={css.endpoint} onClick={() => {
          select(endpoint.id); heading.current?.focus()
        }}><strong>{endpoint.name}</strong><EntityTypeLabel type={endpoint.type} t={t} /></button></dd></div>)}
    </dl>}
    {related.length > 1 && <details className={css.detailSection}><summary>{t('linkedEvidence')} ({related.length})</summary>
      {related.map(entry => <button type="button" key={entry.id} className={css.detailRow} aria-pressed={evidence?.id === entry.id}
        onClick={() => { setMemory(entry.id) }}><strong>{entry.title}</strong>
        <small>{t(`status.${entry.status}`)} · {t('version')} {entry.revision}</small></button>)}</details>}
    {evidence ? <article className={css.detailSection} key={evidence.id}>
      <header className={css.evidenceHeading}><h4>{t('linkedEvidence')}</h4><small>{t(`status.${evidence.status}`)} · {t('version')} {evidence.revision}</small></header>
      {evidence.title && evidence.title !== evidence.text && <strong className={css.memoryTitle}>{evidence.title}</strong>}
      <p className={css.body}>{evidence.text}</p>
      <div className={css.source}><h4>{t('evidence')}</h4>
        {evidence.source.label && <p className={css.muted}>{evidence.source.label}</p>}
        <blockquote>{evidence.source.text}</blockquote>
        <MemorySourceLinks source={evidence.source} onOpen={onOpenSource} t={t} />
      </div>
    </article> : !graphLoading && <p className={css.muted}>{t(entity ? 'noEvidence' : 'relation.noEvidence')}</p>}
    {timeline.length > 0 && <details className={css.detailSection}>
      <summary>{t('graph.timeline')} ({timeline.length})</summary>
      <ol className={css.timeline}>{timeline.map(entry => <li key={entry.id} aria-current={entry.id === evidence?.id || undefined}>
        <strong>{entry.title}</strong>
        <p className={css.body}>{entry.text}</p>
        <dl className={css.properties}>
          <dt>{t('graph.effectiveFrom')}</dt><dd>{formatTime(entry.validFrom, 'graph.noDate')}</dd>
          <dt>{t('graph.effectiveUntil')}</dt><dd>{formatTime(entry.validUntil, 'graph.noEnd')}</dd>
          <dt>{t('graph.recorded')}</dt><dd>{formatTime(entry.recordedFrom ?? entry.createdAt, 'graph.noDate')}</dd>
        </dl>
        <details className={css.source}><summary>{t('evidence')}</summary><blockquote>{entry.source.text}</blockquote>
          <MemorySourceLinks source={entry.source} onOpen={onOpenSource} t={t} />
        </details>
      </li>)}</ol>
    </details>}
    {entity && <>
      {typeSource && <details className={css.detailSection}><summary>{t('backfill.source')}</summary>
        <small>{typeSource.title} · {typeSource.source.label}</small><blockquote>{typeSource.source.text}</blockquote>
        <MemorySourceLinks source={typeSource.source} onOpen={onOpenSource} t={t} />
      </details>}
      {mode === 'graph' && <Button size="sm" variant="outline" onClick={() => { setFocus(entity.id) }}>{t('focusNeighborhood')}</Button>}
      {catalog !== null && !historical && <EntityActions entity={entity} catalog={catalog} busy={busy} onEntityCommand={onEntityCommand}
        renderFactorySlot={renderFactorySlot} t={t} />}
    </>}
  </>
  const applyFilters = (nextScope: MemoryScope, resetTime = false): void => {
    if (!resetTime && invalidDates) return
    clear(); setFocus(null); setLocate(null)
    const filters = { ...(search.trim() === '' ? {} : { query: search.trim() }), ...(type === '' ? {} : { type }),
      ...(resetTime ? {} : { ...(asOf === undefined ? {} : { asOf }), ...(until === undefined ? {} : { until }),
        ...(knownAt === undefined ? {} : { knownAt }) }) }
    void onGraph({ scope: nextScope, includeCandidates: candidates, ...filters,
      ...(resetTime || compareAt === undefined ? {} : { compareAt }) })
    void onQueryEntities({ scope: nextScope, ...filters, includeMerged, offset: 0, limit: entityPage?.limit ?? 20 })
  }
  const apply = (): void => {
    if (invalidDates || graphLoading) return
    if (filtersChanged) applyFilters(scope)
    else if (toolbarPanel === null) refresh()
    const trigger = toolbarPanel === 'filters' ? filterTrigger : timeTrigger
    if (toolbarPanel !== null) trigger.current?.focus({ preventScroll: true })
    setToolbarPanel(null)
  }
  return <section className={css.section} aria-label={t('entities')}>
    <form className={css.toolbar} aria-label={t('entityToolbar')} onSubmit={(event) => {
      event.preventDefault()
      apply()
    }}>
      <GraphSearch value={search} results={results} suggestions={mode === 'graph'}
        onChange={(value) => { setSearch(value); if (mode === 'list') clear() }} onSelect={chooseResult} t={t} />
      {renderFactorySlot('atlas.memory.scope', { value: scope, onChange: (value) => { applyFilters(value) }, filterMenu: true })}
      <Button ref={filterTrigger} variant="ghost" className={`${css.toolbarTrigger} ${css.filtersTrigger}`} type="button"
        aria-haspopup="dialog" aria-expanded={toolbarPanel === 'filters'} onClick={() => {
          setToolbarPanel(toolbarPanel === 'filters' ? null : 'filters')
        }}>
        <IconSlidersTwoOutlineRegular size={16} />{t('graph.filters')}{filterCount > 0 && <span className={css.filterCount}>{filterCount}</span>}
      </Button>
      <Button ref={timeTrigger} variant="ghost" className={css.toolbarTrigger} type="button" aria-haspopup="dialog"
        data-active={usingTime || undefined} aria-expanded={toolbarPanel === 'time'} onClick={() => {
          setToolbarPanel(toolbarPanel === 'time' ? null : 'time')
        }}>
        <IconClockOutlineRegular size={16} />{t('graph.time')}
      </Button>
      <Tooltip label={t(filtersChanged ? 'applyScope' : 'refresh')} portal>
        <Button type="submit" className={css.queryTrigger} variant="ghost" disabled={graphLoading || invalidDates}
          aria-label={t(filtersChanged ? 'applyScope' : 'refresh')}>
          {filtersChanged ? <IconCheckOutlineRegular size={16} /> : <IconRefreshOutlineRegular size={16} />}
        </Button>
      </Tooltip>
      <div className={css.modes} role="group" aria-label={t('entityViews')}>
        {(['graph', 'list'] as const).map(value => <Tooltip key={value} label={t(`view.${value}`)} portal>
          <Button variant="ghost" aria-label={t(`view.${value}`)} aria-pressed={mode === value} onClick={() => {
            setMode(value); clear()
            if (value === 'graph' && graphQuery.entityId !== undefined) void onGraph({ ...graphQuery, entityId: undefined, scope, includeCandidates: candidates,
              ...(search.trim() === '' ? {} : { query: search.trim() }), ...(type === '' ? {} : { type }) })
          }}>
            {value === 'graph' ? <IconNetworkOutlineRegular size={17} /> : <IconFlatListOutlineRegular size={17} />}
          </Button></Tooltip>)}
      </div>
    </form>
    {toolbarPanel === 'filters' && <AnchoredPanel anchorRef={filterTrigger} label={t('graph.filters')} role="dialog" side="bottom"
      className={css.toolbarPanel} onClose={() => { setToolbarPanel(null) }}>
      <div className={css.filterControls}>
        <div><span>{t('entity.type')}</span><Select aria-label={t('entity.type')} className={css.filterSelect} value={type}
          options={[{ value: '', label: t('entity.type.all') }, ...entityTypeOptions(t)]}
          onChange={(value) => { setType(value as MemoryEntityType | '') }} /></div>
        {mode === 'graph' && <div><span>{t('filterEntities')}</span>
          <Select aria-label={t('filterEntities')} className={css.filterSelect} value={filter}
            options={(['all', 'linked', 'isolated'] as const).map(value => ({ value, label: t(`filter.${value}`) }))}
            onChange={(value) => { setFilter(value as typeof filter); setFocus(null); clear() }} /></div>}
        <div><span>{t('showCandidates')}</span><Switch label={t('showCandidates')} checked={asOf === undefined && knownAt === undefined && candidates}
          onChange={setCandidates} disabled={graphLoading || asOf !== undefined || knownAt !== undefined} /></div>
        {mode === 'list' && <div><span>{t('entity.includeMerged')}</span>
          <Switch label={t('entity.includeMerged')} checked={includeMerged} onChange={(value) => {
            setIncludeMerged(value); clear()
            void onQueryEntities({ ...(entityQuery ?? { scope }), includeMerged: value, offset: 0 })
          }} disabled={entitiesLoading === true} /></div>}
      </div>
      <div className={css.filterFooter}><Button size="sm" variant="primary" onClick={apply}
        disabled={graphLoading || invalidDates}>{t('graph.apply')}</Button></div>
    </AnchoredPanel>}
    {toolbarPanel === 'time' && <AnchoredPanel anchorRef={timeTrigger} label={t('graph.timeOptions')} role="dialog" side="bottom"
      className={`${css.toolbarPanel} ${css.timePanel}`} onClose={() => { setToolbarPanel(null) }}>
      <div className={css.timeControls}>
        <label><span>{t('graph.asOf')}</span><Input type="datetime-local" value={asOfText}
          onChange={(event) => { setAsOfText(event.target.value); clear() }} /></label>
        <label><span>{t('graph.rangeEnd')}</span><Input type="datetime-local" value={untilText} disabled={compareText !== ''}
          onChange={(event) => { setUntilText(event.target.value); clear() }} /></label>
        <label><span>{t('graph.compareWith')}</span><Input type="datetime-local" value={compareText} disabled={untilText !== ''}
          onChange={(event) => { setCompareText(event.target.value); clear() }} /></label>
        <label><span>{t('graph.knownAt')}</span><Input type="datetime-local" value={knownText}
          onChange={(event) => { setKnownText(event.target.value); clear() }} /></label>
      </div>
      {invalidDates && <p className={css.filterError} role="status">{t('graph.invalidDates')}</p>}
      <div className={css.filterFooter}>
        {usingTime && <Button variant="ghost" size="sm" onClick={() => {
          setAsOfText(''); setUntilText(''); setKnownText(''); setCompareText(''); applyFilters(scope, true)
          timeTrigger.current?.focus({ preventScroll: true }); setToolbarPanel(null)
        }}>{t('graph.now')}</Button>}
        <Button size="sm" variant="primary" onClick={apply} disabled={graphLoading || invalidDates}>{t('graph.apply')}</Button>
      </div>
    </AnchoredPanel>}
    {!historical && backfill?.(graphQuery.scope)}
    {!historical && <KnowledgeLinkList links={(graph?.knowledgeLinks ?? []).filter(link => entity === undefined ||
      link.from.id === entity.id || link.to.id === entity.id)} onOpen={onOpenSource} busy={busy} t={t} />}
    {graph?.comparison && <section className={css.timeComparison} aria-label={t('graph.comparison')}>
      <h3>{t('graph.comparison')}</h3>
      {graph.comparison.truncated && <p role="status">{t('graphTruncated')}</p>}
      {graph.comparison.missingEvidence ? <p>{t('graph.insufficientHistory')}</p> :
        graph.comparison.before.length + graph.comparison.after.length === 0 && <p>{t('graph.noChanges')}</p>}
      {(['before', 'after'] as const).map((side, index) => <section key={side}>
        <h4>{formatTime(index === 0 ? graphQuery.asOf : graphQuery.compareAt, 'graph.noDate')}</h4>
        {graph.comparison?.[side].map(entry => <details key={entry.id}><summary>{entry.text}</summary>
          <blockquote>{entry.source.text}</blockquote>
          <MemorySourceLinks source={entry.source} onOpen={onOpenSource} t={t} />
        </details>)}
      </section>)}
    </section>}
    <div className={css.summary}>
      {mode === 'graph' && <span>{t('graphCounts', { nodes: scene.nodes.length, edges: scene.relations.length })}</span>}
      {mode === 'graph' && (focus !== null || filter !== 'all') && <span>{t('visibleCounts', { nodes: visible.length, edges: visibleRelations.length })}</span>}
      {mode === 'graph' && <div className={css.legend} role="group" aria-label={t('graph.typeLegend')}>
        {entityTypes.filter(type => typeCounts.has(type)).map(type => <span key={type}>
          <span className={`${palette.swatch} ${palette.tone}`} data-entity-type={type} aria-hidden="true" />
          {t(`entity.type.${type}`)} {typeCounts.get(type)}
        </span>)}
      </div>}
      {mode === 'graph' && visibleRelations.length > 0 && <div className={css.relationLegend} role="group" aria-label={t('graphLegendTitle')}>
        {visibleRelations.some(row => !row.candidate) && <span><i className={css.relationSwatch} aria-hidden="true" />{t('graph.confirmedRelation')}</span>}
        {visibleRelations.some(row => row.candidate) && <span><i className={css.relationSwatch} data-candidate="true" aria-hidden="true" />{t('graph.candidateRelation')}</span>}
      </div>}
      {mode === 'graph' && graph?.matchedEntityIds !== undefined && <span>{t('entity.filteredContext')}</span>}
    </div>
    {mode === 'graph' && graph?.truncated && <p className={css.notice} role="status">{t('graphTruncated')}</p>}
    <div className={css.workspace} ref={workspace} data-mode={mode} data-details={detailsOpen}>
      <div className={css.frame} data-entity-frame data-details={detailsOpen} data-mode={mode}>
        <div className={css.plot}>
          <GraphCanvas key={JSON.stringify(graphQuery.scope)} {...scene} visible={visibleIds} matchedNodes={matchedNodes}
            matchedLinks={matchedLinks} searching={search.trim() !== ''} selectedEntity={entity?.id ?? null}
            selectedRelation={relation === undefined ? null : relationKey(relation)} locate={locate}
            available={graph !== null} active={mode === 'graph' && graph !== null && visible.length > 0} detailsOpen={detailsOpen}
            onEntity={select} onRelation={(value) => { setSelection({ kind: 'relation', key: relationKey(value) }); setMemory(null) }}
            onClear={clear} t={t} />
          {(mode === 'graph' ? graphLoading : entitiesLoading) ? <span className={css.center} role="status" aria-label={t('loading')}>
            <IconLoadingOutlineRegular className={css.spinner} size={24} /></span> : error !== null ?
            <div className={css.center} role="alert"><p>{t(error)}</p>{filtersChanged && <Button onClick={refresh}>{t('refresh')}</Button>}</div> :
            mode === 'graph' && visible.length === 0 ? <div className={css.center}><EmptyIllustration variant="memory" /><p>{t(scene.nodes.length === 0 ? 'noEntities' : 'noEntityMatches')}</p></div> :
              mode === 'list' && <div className={css.list} role="list" aria-label={t('view.list')}>
                <div className={css.listHeader} aria-hidden="true">
                  <span>{t('entityResult')}</span><span>{t('linkedEvidence')}</span><span>{t('relatedRelations')}</span></div>
                {listed.length === 0 && <div className={css.listEmpty}><EmptyIllustration variant="memory" /><p>{t('noEntityMatches')}</p></div>}
                {listed.map(row => <div role="listitem" key={row.entity.id}>
                  <button type="button" data-entity-id={row.entity.id}
                    ref={(element) => { if (entity?.id === row.entity.id) entityAnchor.current = element }}
                    className={css.listRow} aria-pressed={entity?.id === row.entity.id}
                    onClick={(event) => { entityAnchor.current = event.currentTarget; select(row.entity.id) }}>
                    <span className={css.entityLabel}>
                      <span className={`${palette.swatch} ${palette.tone}`} data-entity-type={row.entity.type ?? 'unclassified'} aria-hidden="true" />
                      <span><strong>{row.entity.name}</strong><small>{t(`entity.type.${row.entity.type ?? 'unclassified'}`)}
                        {row.entity.description !== undefined && row.entity.description !== '' && ` · ${row.entity.description}`}
                        {row.entity.mergedInto !== undefined && ` · ${t('entity.merged')}`}</small>
                      {row.entity.aliases.length > 0 && <small>{row.entity.aliases.join(' · ')}</small>}</span></span>
                    <span className={css.connectionCount}>{t('entity.memoryCount', { count: row.memoryCount })}</span>
                    <span className={css.evidenceStatus}>{t('entity.relationCount', { count: row.relationCount })}</span></button></div>)}
              </div>}
        </div>
        {(focus !== null || filter !== 'all') && <Button className={css.showAll} size="sm" variant="outline" onClick={() => { setFocus(null); setFilter('all') }}>{t('showEntireGraph')}</Button>}
        {detailsOpen && mode === 'graph' && <Button className={css.mobileDetails} size="sm" variant="outline" aria-controls={detailsId} onClick={() => {
          const detail = workspace.current?.querySelector<HTMLElement>('aside')
          detail?.focus({ preventScroll: true }); detail?.scrollIntoView({ block: 'start' })
        }}>{t('viewDetails')}</Button>}
      </div>
      {detailsOpen && (mode === 'list' ? <AnchoredPanel anchorRef={entityAnchor} className={`${css.inspector} ${css.listInspector}`}
        label={t(entity ? 'nodeDetails' : 'relationDetails')} onClose={close}>{detailContent}</AnchoredPanel> :
        <aside className={`${css.graphInspector} ${css.inspector}`} id={detailsId} tabIndex={-1}
          aria-label={t(entity !== undefined ? 'nodeDetails' : 'relationDetails')} onKeyDown={(event) => {
            if (event.key === 'Escape') { event.stopPropagation(); close() }
          }}>{detailContent}</aside>)}
    </div>
    {mode === 'list' && entityPage !== undefined && <div className={management.pagination} aria-label={t('view.list')}>
      <span>{t('entity.page', { from: entityPage.total === 0 ? 0 : entityPage.offset + 1,
        to: entityPage.offset + entityPage.items.length, total: entityPage.total })}</span>
      <Button size="sm" variant="outline" disabled={entitiesLoading || entityPage.offset === 0} onClick={() => {
        clear(); void onQueryEntities({ ...(entityQuery ?? { scope }),
          offset: Math.max(0, entityPage.offset - entityPage.limit), limit: entityPage.limit })
      }}>{t('entity.previous')}</Button>
      <Button size="sm" variant="outline" disabled={entitiesLoading || !entityPage.hasMore} onClick={() => {
        clear(); void onQueryEntities({ ...(entityQuery ?? { scope }),
          offset: entityPage.offset + entityPage.limit, limit: entityPage.limit })
      }}>{t('entity.next')}</Button>
    </div>}
  </section>
}
