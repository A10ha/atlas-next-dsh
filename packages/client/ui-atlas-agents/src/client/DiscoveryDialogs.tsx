/** 资源发现使用现有配置弹窗与原生导入操作，不新增全局面板。 @module */
import { useEffect, useRef, useState } from 'react'
import { Button, IconLoadingOutlineRegular, IconRefreshOutlineRegular, IconSearchOutlineRegular, MarkdownText, Select } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CatalogSourceState, McpCatalogPage, McpServer, SkillMarketId, SkillMarketPage, SkillMarketPreview, SkillMarketPreviewId, TrashedSkill } from '@deepseek-ai/dsh-atlas-agents/types'
import type { ConfigPageProps } from './Page.tsx'
import { ActionIcon } from './ActionIcon.tsx'
import { ConfigModal } from './ConfigModal.tsx'
import css from './Discovery.module.css'

type Translation = Pick<ConfigPageProps, 't'>
const names = { 'mcp-registry': 'catalogRegistry', clawhub: 'catalogClawhub', anthropic: 'catalogAnthropic' } as const

function SourceStatus({ sources, t }: Translation & { sources: readonly CatalogSourceState[] }) {
  return <ul className={css.sources}>{sources.map(source => <li key={source.source}>
    <div><strong>{t(names[source.source])}</strong>
      {(source.state === 'cached' || source.state === 'stale') && <span>{t(source.state === 'cached' ? 'catalogCached' : 'catalogStale')}</span>}
      {source.fetchedAt !== null && <time dateTime={new Date(source.fetchedAt).toISOString()}>
        {new Date(source.fetchedAt).toLocaleString()}</time>}
    </div>
    {source.error !== null && <p className={css.error}>{t(source.error === 'rate-limited' ? 'catalogRateLimited' : source.error === 'too-large' ? 'catalogTooLarge' : source.error === 'invalid-response' ? 'catalogInvalid' : 'catalogNetwork')}</p>}
  </li>)}</ul>
}

/** MCP 发现只接收瞬时目录操作与创建草稿动作。 */
export type McpCatalogDialogProps = Pick<ConfigPageProps, 't' | 'browseMcpCatalog' | 'cancelGeneration'> & {
  busy: boolean
  onClose: () => void
  onChoose: (config: Omit<McpServer, 'id' | 'revision' | 'namespace'>) => void
}

/**
 * 在官方目录中搜索、分页并选择明确的接入配置，之后交回原有编辑器。
 * @param props 目录读取、取消和配置审阅操作。
 * @returns 统一配置弹窗。
 */
export function McpCatalogDialog({ t, busy, browseMcpCatalog, cancelGeneration, onClose, onChoose }: McpCatalogDialogProps) {
  const [query, setQuery] = useState(''), [loadedQuery, setLoadedQuery] = useState('')
  const [page, setPage] = useState<McpCatalogPage | null>(null), [choices, setChoices] = useState<Record<string, string>>({})
  useEffect(() => {
    let current = true
    void browseMcpCatalog({ query: '' }).then((value) => { if (current && value !== null) setPage(value) })
    return () => { current = false; cancelGeneration() }
  }, [browseMcpCatalog, cancelGeneration])
  const short = query.trim() !== '' && Array.from(query.trim()).length < 3
  const read = async (more = false, refresh = false) => {
    const term = more ? loadedQuery : query.trim()
    const value = await browseMcpCatalog({ query: term, ...more && page?.cursor ? { cursor: page.cursor } : {}, refresh })
    if (value === null) return
    setLoadedQuery(term)
    if (!more) setChoices({})
    setPage({ ...value,
      items: more ? [...new Map([...(page?.items ?? []), ...value.items].map(item => [item.name, item])).values()] : value.items })
  }
  return <ConfigModal open wide title={t('discoverMcp')} closeLabel={t('close')} onClose={onClose}>
    <p className={css.help}>{t('catalogNote')}</p>
    <form className={css.search} onSubmit={(event) => { event.preventDefault(); if (!short && !busy) void read() }}>
      <input aria-label={t('catalogSearch')} placeholder={t('catalogSearch')} value={query} disabled={busy} onChange={(event) => { setQuery(event.target.value) }} />
      <ActionIcon type="submit" variant="primary" label={t('search')} disabled={busy || short}><IconSearchOutlineRegular size={16} /></ActionIcon>
      <ActionIcon label={t('refresh')} disabled={busy || short} onClick={() => { void read(false, true) }}><IconRefreshOutlineRegular size={16} /></ActionIcon>
    </form>
    {short && <p className={css.help}>{t('catalogQueryShort')}</p>}
    {busy ? <div className={css.loading}><IconLoadingOutlineRegular size={24} aria-label={t('loading')} /><Button onClick={cancelGeneration}>{t('cancel')}</Button></div> : null}
    {page !== null && <>
      <SourceStatus sources={[page.source]} t={t} />
      <div className={css.results}>{page.items.map((item) => {
        const connection = item.connections.find((_value, index) => String(index) === choices[item.name]) ?? item.connections[0]
        return <article key={item.name} className={css.card}>
          <div className={css.heading}><h3>{item.title}</h3>{item.deprecated && <span className={css.error}>{t('catalogDeprecated')}</span>}</div>
          <p className={css.help}>{item.title === item.name ? item.version : `${item.name} · ${item.version}`}</p>{item.description && <p>{item.description}</p>}
          <div className={css.actions}><a href={item.sourceUrl} target="_blank" rel="noreferrer">{t('catalogSource')}</a>
            {item.connections.length > 1 && <Select aria-label={`${item.title} ${t('catalogConnection')}`} disabled={busy} value={choices[item.name] ?? '0'}
              options={item.connections.map((value, index) => ({ value: String(index), label: value.label }))}
              onChange={(value) => { setChoices({ ...choices, [item.name]: value }) }} />}
            {connection === undefined ? <span className={css.help}>{t('catalogUnsupported')}</span>
              : <Button size="sm" variant="outline" disabled={busy} onClick={() => { onChoose(connection.config) }}>{t('catalogReview')}</Button>}
          </div>
        </article>
      })}</div>
      {!busy && page.items.length === 0 && page.cursor === null && <p className={css.empty}>{t('catalogEmpty')}</p>}
      {(page.items.length > 0 || page.cursor !== null) && <div className={css.actions}>
        <span className={css.help}>{loadedQuery ? `“${loadedQuery}”` : t('catalogWindow')} · {page.items.length}</span>
        {page.cursor && <Button disabled={busy} onClick={() => { void read(true) }}>{t('catalogMore')}</Button>}</div>}
    </>}
  </ConfigModal>
}

/** Skill 市场沿用原生导入预览与全局操作状态。 */
export type SkillMarketDialogProps = Pick<ConfigPageProps, 't' | 'browseSkillMarket' | 'previewMarketSkill' | 'importMarketSkill' | 'releaseMarketSkill' | 'cancelGeneration'> & {
  busy: boolean
  onClose: () => void
}

/**
 * 搜索公开 Skill 并审阅同一份完整暂存包，确认前不发布或执行。
 * @param props 目录、暂存、确认与关闭操作。
 * @returns 目录或包审阅弹窗。
 */
export function SkillMarketDialog({ t, busy, browseSkillMarket, previewMarketSkill, importMarketSkill,
  releaseMarketSkill, cancelGeneration, onClose }: SkillMarketDialogProps) {
  const [query, setQuery] = useState(''), [page, setPage] = useState<SkillMarketPage | null>(null)
  const [loadedQuery, setLoadedQuery] = useState('')
  const [preview, setPreview] = useState<SkillMarketPreview | null>(null), [publishing, setPublishing] = useState(false)
  const current = useRef(true), heldPreview = useRef<SkillMarketPreviewId | null>(null)
  useEffect(() => {
    current.current = true
    void browseSkillMarket({ query: '' }).then((value) => { if (current.current && value !== null) setPage(value) })
    return () => {
      current.current = false; cancelGeneration()
      const id = heldPreview.current; heldPreview.current = null
      if (id !== null) void releaseMarketSkill(id)
    }
  }, [browseSkillMarket, cancelGeneration, releaseMarketSkill])
  const discard = () => {
    const id = heldPreview.current; heldPreview.current = null
    if (id !== null) void releaseMarketSkill(id)
  }
  const close = () => {
    if (publishing) return
    cancelGeneration(); discard()
    onClose()
  }
  const back = () => { discard(); setPreview(null) }
  const review = async (id: SkillMarketId) => {
    const value = await previewMarketSkill(id)
    if (value === null) return
    if (!current.current) { void releaseMarketSkill(value.id); return }
    heldPreview.current = value.id; setPreview(value)
  }
  const read = async (more = false, refresh = false) => {
    const term = more ? loadedQuery : query.trim()
    const value = await browseSkillMarket({ query: term, ...more && page?.cursor ? { cursor: page.cursor } : {}, refresh })
    if (value === null || !current.current) return
    setLoadedQuery(term)
    setPage({ ...value,
      items: more ? [...new Map([...(page?.items ?? []), ...value.items].map(item => [item.id, item])).values()] : value.items })
  }
  const publish = async () => {
    if (preview === null) return
    setPublishing(true)
    try {
      if (await importMarketSkill({ id: preview.id, fingerprint: preview.preview.fingerprint }) !== null) {
        heldPreview.current = null; onClose()
      }
    }
    finally { setPublishing(false) }
  }
  const labels = { code: { copyLabel: t('skillCopy'), copiedLabel: t('skillCopied') }, footnotes: t('skillFootnotes') }
  return <ConfigModal open wide title={t(preview === null ? 'discoverSkills' : 'catalogReviewSkill')} closeLabel={t('close')} onClose={close}
    {...preview === null ? {} : { footer: <><Button disabled={busy} onClick={back}>{t('catalogBack')}</Button>
      <Button variant="primary" disabled={busy || preview.preview.exists} onClick={() => { void publish() }}>{t('skillImportConfirm')}</Button></> }}>
    {preview === null ? <>
      <form className={css.search} onSubmit={(event) => { event.preventDefault(); if (!busy) void read() }}>
        <input aria-label={t('catalogSearch')} placeholder={t('catalogSearch')} value={query} disabled={busy} onChange={(event) => { setQuery(event.target.value) }} />
        <ActionIcon type="submit" variant="primary" label={t('search')} disabled={busy}><IconSearchOutlineRegular size={16} /></ActionIcon>
        <ActionIcon label={t('refresh')} disabled={busy} onClick={() => { void read(false, true) }}><IconRefreshOutlineRegular size={16} /></ActionIcon>
      </form>
      {busy && <div className={css.loading}><IconLoadingOutlineRegular size={24} aria-label={t('loading')} /><Button onClick={cancelGeneration}>{t('cancel')}</Button></div>}
      {page !== null && <><SourceStatus sources={page.sources} t={t} />
        <div className={css.results}>{page.items.map(item => <article className={css.card} key={item.id}>
          <h3>{item.title}</h3><p className={css.help}>{t(names[item.source])}{item.version && ` · ${item.version}`}</p>
          {item.description && <p>{item.description}</p>}
          <div className={css.actions}><a href={item.sourceUrl} target="_blank" rel="noreferrer">{t('catalogSource')}</a>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => { void review(item.id) }}>{t('catalogReviewSkill')}</Button></div>
        </article>)}</div>
        {!busy && page.items.length === 0 && page.cursor === null && page.sources.some(value => value.state !== 'failed') && <p className={css.empty}>{t('catalogEmpty')}</p>}
        {(page.items.length > 0 || page.cursor !== null) && <div className={css.actions}>
          <span className={css.help}>{loadedQuery ? `“${loadedQuery}”` : t('catalogWindow')} · {page.items.length}</span>
          {page.cursor && <Button disabled={busy} onClick={() => { void read(true) }}>{t('catalogMore')}</Button>}</div>}</>}
    </> : <>
      <p className={css.help}>{t('catalogImportNote')}</p><h3 className={css.previewTitle}>{preview.preview.name}</h3>
      <p>{preview.preview.description}</p><a className={css.sourceLink} href={preview.sourceUrl} target="_blank" rel="noreferrer">{t('catalogSource')}</a>
      {preview.preview.exists && <p className={css.error}>{t('skillExists')}</p>}
      <details><summary>{t('skillPackageFiles')} ({preview.preview.files.length})</summary><ul>{preview.preview.files.map(file => <li key={file.path}>{file.path}</li>)}</ul></details>
      <div className={css.document}><MarkdownText text={preview.preview.document.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '')} labels={labels} /></div>
    </>}
  </ConfigModal>
}

/**
 * 恢复受管 Skill 原包，不覆盖当前同名条目。
 * @param props 当前实例删除记录、恢复动作及本地化文案。
 * @returns 原包恢复弹窗。
 */
export function SkillTrashDialog({ t, busy, trashedSkills, restoreSkill, onClose }:
  Pick<ConfigPageProps, 't' | 'trashedSkills' | 'restoreSkill'> & { busy: boolean; onClose: () => void }) {
  const [items, setItems] = useState<TrashedSkill[] | null>(null)
  useEffect(() => {
    let current = true
    void trashedSkills().then((value) => { if (current && value !== null) setItems(value) })
    return () => { current = false }
  }, [trashedSkills])
  const restore = async (item: TrashedSkill) => {
    if (await restoreSkill(item.id) === null) return
    setItems(values => values?.filter(value => value.id !== item.id) ?? [])
    const remaining = await trashedSkills()
    if (remaining !== null) setItems(remaining)
  }
  return <ConfigModal open wide title={t('skillRecent')} closeLabel={t('close')} onClose={() => { if (!busy) onClose() }}>
    <p className={css.help}>{t('skillTrashHint')}</p>
    {items === null && busy ? <div className={css.loading}><IconLoadingOutlineRegular size={24} aria-label={t('loading')} /></div> : null}
    {items?.length === 0 && <p className={css.empty}>{t('skillTrashEmpty')}</p>}
    {items?.map(item => <article className={css.trashRow} key={item.id} data-skill-trash-id={item.id}>
      <div><strong>{item.name}</strong><p className={css.help}>{new Date(item.deletedAt).toLocaleString()}</p></div>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => { void restore(item) }}>{t('skillRestore')}</Button></article>)}
  </ConfigModal>
}
