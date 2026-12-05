/** 范围向量准备显式启动；停止保留缓存，不阻塞知识编辑。 @module */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasEmbeddingIndexId, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { EmbeddingView } from './embedding-settings.ts'
import type { EmbeddingIndexView } from './embedding-index.ts'
import css from './LearningPreferences.module.css'

/** 准备任务拥有独立状态与操作，不复用知识写入的忙碌状态。 */
export interface EmbeddingIndexInjected {
  hooks: { embeddingIndex: HostObservable<EmbeddingIndexView> }
  selectEmbeddingIndexScope(this: void, scope: MemoryScope): void
  readEmbeddingIndex(this: void): Promise<void>
  startEmbeddingIndex(this: void): Promise<void>
  cancelEmbeddingIndex(this: void, id: AtlasEmbeddingIndexId): Promise<void>
}

/** 显示已核实范围进度及仍未覆盖的知识数量。
 * @param props 配置、任务快照与显式操作。
 * @returns 独立于本地全文索引的语义准备区域。
 */
export function EmbeddingIndexControls({ index, embedding, openModels, selectEmbeddingIndexScope, readEmbeddingIndex,
  startEmbeddingIndex, cancelEmbeddingIndex, renderFactorySlot, t }: PropsRenderFactories &
  Omit<EmbeddingIndexInjected, 'hooks'> & {
    index: EmbeddingIndexView
    embedding: EmbeddingView
    openModels?: ((this: void) => void) | undefined
    t: TranslateNS<'atlas.memory'>
  }) {
  const status = index.status
  const otherScope = index.otherScope
  const configured = embedding.status !== null && embedding.status.value.enabled && !embedding.failed
  return <section className={css.sources} aria-label={t('semantic.title')}>
    <h3>{t('semantic.title')}</h3>
    {!configured && <div className={css.runtimeControls}>
      <p className={css.hint} role={embedding.failed ? 'alert' : undefined}>{t(embedding.failed ? 'embedding.readFailed' :
        embedding.status === null ? 'loading' : 'semantic.enableFirst')}</p>
      {openModels !== undefined && <Button size="sm" variant="outline" onClick={openModels}>{t('semantic.models')}</Button>}
    </div>}
    {(configured || status !== null || otherScope !== null) && <>
      {renderFactorySlot('atlas.memory.scope', { value: index.scope, onChange: selectEmbeddingIndexScope, disabled: index.working })}
      {otherScope !== null && <div className={css.runtime}>
        <p className={css.hint}>{t('semantic.otherScope')}</p>
        <Button size="sm" variant="outline" disabled={index.working}
          onClick={() => { selectEmbeddingIndexScope(otherScope) }}>{t('semantic.viewTask')}</Button>
      </div>}
      {status === null ? <p className={css.hint}>{t(index.reading ? 'loading' : 'semantic.noTask')}</p> : <div className={css.runtime} role="status">
        <p>{t(`semantic.state.${status.state}`)}</p>
        <p className={css.hint}>{t('semantic.counts', { prepared: status.prepared, total: status.total,
          remaining: status.remaining, failed: status.failedCount })}</p>
        {status.total > 0 && <progress className={css.indexProgress} aria-label={t('semantic.progress')} max={status.total} value={status.prepared} />}
        {status.remaining > 0 && <p className={css.hint}>{t('semantic.partial')}</p>}
        {status.error !== null && <p className={css.error} role="alert">{t(`semantic.error.${status.error}`)}</p>}
      </div>}
      {configured && status?.state !== 'running' && <p className={css.hint}>{t('semantic.disclosure')}</p>}
      <div className={css.runtimeControls}>
        {status !== null && status.state === 'running' ? <Button variant="outline" disabled={index.working}
          onClick={() => { void cancelEmbeddingIndex(status.id) }}>{t('semantic.cancel')}</Button> :
          <Button variant="outline" disabled={!configured || index.working || index.reading || index.error !== null || index.otherScope !== null}
            onClick={() => { void startEmbeddingIndex() }}>{t(status !== null && status.remaining > 0 ? 'semantic.resume' : 'semantic.start')}</Button>}
        <Button variant="ghost" disabled={index.working || index.reading} onClick={() => { void readEmbeddingIndex() }}>{t('refresh')}</Button>
      </div>
    </>}
    {index.error !== null && <div className={css.runtimeControls} role="alert"><span className={css.error}>{t(index.error)}</span>
      {!configured && status === null && otherScope === null && <Button size="sm" variant="ghost" disabled={index.reading}
        onClick={() => { void readEmbeddingIndex() }}>{t('refresh')}</Button>}</div>}
  </section>
}
