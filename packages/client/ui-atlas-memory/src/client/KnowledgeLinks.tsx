/** 方向、条件与依据在同一处查看及编辑。 @module */
import { useState } from 'react'
import { Button, Modal, Select } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryEntry, MemoryKnowledgeLinkCommand, MemoryKnowledgeLinkView, MemoryLinkEndpoint,
  MemoryLinkPredicate, MemorySnapshot } from '@deepseek-ai/dsh-atlas-memory/types'
import { MemorySourceLinks, type MemorySourceAddress } from './MemorySourceLinks.tsx'
import { entityChoiceLabel, sameEntityScope } from './entity-ui.ts'
import css from './LearningPreferences.module.css'

const predicates: readonly { key: MemoryLinkPredicate; from: MemoryLinkEndpoint['kind']; to: MemoryLinkEndpoint['kind'] }[] = [
  { key: 'belongs-to', from: 'entity', to: 'entity' },
  { key: 'adopts', from: 'entity', to: 'entity' },
  { key: 'responsible-for', from: 'entity', to: 'entity' },
  { key: 'applies-to', from: 'method', to: 'entity' },
  { key: 'uses', from: 'method', to: 'entity' },
  { key: 'requires', from: 'method', to: 'method' },
  { key: 'replaces', from: 'method', to: 'method' },
]
const label = (t: TranslateNS<'atlas.memory'>, predicate: MemoryLinkPredicate): string => t(`links.predicate.${predicate}`)

/** 同一关系在实体图和记忆详情共用的只读行。
 * @param props 来自 Host 的有效边及来源操作。
 * @returns 可展开的关系与原文列表。
 */
export function KnowledgeLinkList({ links, onOpen, onEdit, onRemove, busy, t }: {
  links: readonly MemoryKnowledgeLinkView[]
  onOpen?: ((this: void, source: MemorySourceAddress) => void) | undefined
  onEdit?: ((this: void, row: MemoryKnowledgeLinkView) => void) | undefined
  onRemove?: ((this: void, row: MemoryKnowledgeLinkView) => void) | undefined
  busy?: boolean
  t: TranslateNS<'atlas.memory'>
}) {
  const [removing, setRemoving] = useState<MemoryKnowledgeLinkView>()
  if (links.length === 0) return null
  return <section className={css.knowledgeLinks} aria-label={t('links.title')}>
    <h3>{t('links.title')}</h3>
    {links.map(link => <details key={link.id}>
      <summary><span>{link.fromTitle}</span>{' · '}{label(t, link.predicate)}{' → '}<span>{link.toTitle}</span></summary>
      <p className={css.ruleText}>{link.detail}</p>
      {link.evidence.map(evidence => <figure key={evidence.memoryId + evidence.quote}>
        <figcaption>{evidence.title}</figcaption>
        <blockquote>{evidence.quote}</blockquote>
        <MemorySourceLinks source={evidence.source} onOpen={onOpen} t={t} />
      </figure>)}
      <div className={css.runtimeControls}>
        {onEdit !== undefined && <Button variant="outline" size="sm" disabled={busy}
          onClick={() => { onEdit(link) }}>{t('links.edit')}</Button>}
        {onRemove !== undefined && <Button variant="ghost" size="sm" disabled={busy}
          onClick={() => { setRemoving(link) }}>{t('links.remove')}</Button>}
      </div>
    </details>)}
    {removing !== undefined && <Modal open title={t('links.remove')} closeLabel={t('close')} onClose={() => { setRemoving(undefined) }}
      footer={<div className={css.runtimeControls}>
        <Button variant="outline" onClick={() => { setRemoving(undefined) }}>{t('cancel')}</Button>
        <Button variant="primary" onClick={() => { onRemove?.(removing); setRemoving(undefined) }}>{t('links.remove')}</Button>
      </div>}>
      <p>{removing.fromTitle} · {label(t, removing.predicate)} → {removing.toTitle}</p>
    </Modal>}
  </section>
}

/** 选取端点和准确引文；错误后保留用户编辑的关系。
 * @param props 依据、可选端点和版本绑定保存操作。
 * @returns 可编辑关系对话框。
 */
export function KnowledgeLinkEditor({ entry, state, existing, busy, onSave, onClose, t }: {
  entry: MemoryEntry
  state: MemorySnapshot
  existing?: MemoryKnowledgeLinkView | undefined
  busy: boolean
  onSave(this: void, request: MemoryKnowledgeLinkCommand): Promise<boolean>
  onClose(this: void): void
  t: TranslateNS<'atlas.memory'>
}) {
  const [predicate, setPredicate] = useState(existing?.predicate ?? (entry.kind === 'method' ? 'applies-to' : 'belongs-to'))
  const [from, setFrom] = useState<string>(existing?.from.id ?? (entry.kind === 'method' ? entry.id : entry.entities[0] ?? ''))
  const [to, setTo] = useState<string>(existing?.to.id ?? '')
  const [detail, setDetail] = useState(existing?.detail ?? '')
  const [quote, setQuote] = useState(existing?.evidence.find(source => source.memoryId === entry.id)?.quote ??
    entry.source.text.trim().split('\n')[0]?.slice(0, 400) ?? '')
  const [failed, setFailed] = useState(false)
  const type = predicates.find(value => value.key === predicate)
  const entities = state.entities.filter(row => !row.removed && row.mergedInto === undefined && sameEntityScope(row.scope, entry.scope))
  const methods = state.entries.filter(row => row.kind === 'method' && row.status === 'confirmed' && row.enabled &&
    sameEntityScope(row.scope, entry.scope))
  const options = (kind: MemoryLinkEndpoint['kind'] | undefined): { title: string; endpoint: MemoryLinkEndpoint }[] =>
    kind === 'entity' ? entities.map(item => ({ title: entityChoiceLabel(item, t),
      endpoint: { kind: 'entity', id: item.id, revision: item.revision ?? 1 } })) :
      methods.map(item => ({ title: item.title, endpoint: { kind: 'method', id: item.id, revision: item.revision } }))
  const fromOptions = options(type?.from)
  const toOptions = options(type?.to).filter(item => item.endpoint.id !== from)
  const a = fromOptions.find(item => item.endpoint.id === from)
  const b = toOptions.find(item => item.endpoint.id === to)
  const valid = a !== undefined && b !== undefined && detail.trim() !== '' && quote.trim() !== '' && entry.source.text.includes(quote.trim())
  const save = async (): Promise<void> => {
    if (!valid) return
    const saved = await onSave({ action: 'save', ...(existing === undefined ? {} : { id: existing.id, ifRevision: existing.revision }),
      scope: entry.scope, from: a.endpoint, to: b.endpoint, predicate, detail, evidence: {
        memoryId: entry.id, revision: entry.revision, quote: quote.trim(),
      } })
    if (saved) onClose()
    else setFailed(true)
  }
  return <Modal open title={t(existing === undefined ? 'links.add' : 'links.edit')} closeLabel={t('close')} onClose={onClose}>
    <form className={css.rules} onSubmit={(event) => { event.preventDefault(); void save() }}>
      <label>{t('relation')}<Select aria-label={t('relation')} value={predicate}
        options={predicates.map(item => ({ value: item.key, label: label(t, item.key) }))} disabled={busy}
        onChange={(value) => {
          const item = predicates.find(option => option.key === value)
          if (item !== undefined) { setPredicate(item.key); setFrom(item.from === 'method' && entry.kind === 'method' ? entry.id : ''); setTo('') }
        }} /></label>
      <label>{t('from')}<Select aria-label={t('from')} value={a?.endpoint.id ?? ''} placeholder={t('links.chooseEndpoint')}
        options={fromOptions.map(item => ({ value: item.endpoint.id, label: item.title }))} disabled={busy} onChange={setFrom} /></label>
      <label>{t('to')}<Select aria-label={t('to')} value={b?.endpoint.id ?? ''} placeholder={t('links.chooseEndpoint')}
        options={toOptions.map(item => ({ value: item.endpoint.id, label: item.title }))} disabled={busy} onChange={setTo} /></label>
      <label>{t('links.detail')}<textarea rows={3} maxLength={3000} value={detail} disabled={busy}
        onChange={(event) => { setDetail(event.target.value) }} /></label>
      <label>{t('links.quote')}<textarea rows={3} maxLength={32000} value={quote} disabled={busy}
        onChange={(event) => { setQuote(event.target.value) }} /></label>
      <p className={css.hint}>{entry.title} · {t('version')} {entry.revision}</p>
      {failed && <p className={css.error} role="alert">{t('error.conflict')}</p>}
      <div className={css.runtimeControls}>
        <Button type="button" variant="outline" onClick={onClose}>{t('cancel')}</Button>
        <Button type="submit" variant="primary" disabled={busy || !valid}>{t('save')}</Button>
      </div>
    </form>
  </Modal>
}
