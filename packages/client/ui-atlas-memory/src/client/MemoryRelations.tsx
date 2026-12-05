/** 从当前记忆的证据绘制交互关系图。 @module */
import { useState } from 'react'
import type { AtlasEntityId, MemoryEntity, MemoryEntry, MemoryRelation } from '@deepseek-ai/dsh-atlas-memory/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { GraphCanvas } from './GraphCanvas.tsx'
import { graphScene, relationKey } from './graph-model.ts'
import { EntityInfo } from './EntityReferences.tsx'
import { sameEntityScope } from './entity-ui.ts'
import detail from './MemoryDetail.module.css'
import css from './EntityView.module.css'

/** 节点显示本条记忆提及的对象及关系端点，缺少端点的证据仍可阅读。
 * @param props 当前记忆、实体目录及本条记忆的关系。
 * @returns 可缩放、平移和选择节点的关系图。
 */
export function MemoryRelations({ entry, entities, relations, scopeLabel, t }: {
  entry: MemoryEntry
  scopeLabel?: string | undefined
  entities: readonly MemoryEntity[]
  relations: readonly MemoryRelation[]
  t: TranslateNS<'atlas.memory'>
}) {
  const [selected, setSelected] = useState<{ id: AtlasEntityId } | { edge: string } | null>(null)
  const referenced = new Set([...entry.entities, ...relations.flatMap(row => [row.from, row.to])])
  const members = entities.filter(entity => referenced.has(entity.id) && !entity.removed && sameEntityScope(entity.scope, entry.scope))
  const scene = graphScene(members, relations, [entry])
  const names = new Map(members.map(entity => [entity.id, entity.name]))
  const incomplete = relations.filter(row => !names.has(row.from) || !names.has(row.to))
  const entity = selected && 'id' in selected ? members.find(member => member.id === selected.id) : undefined
  const edge = selected && 'edge' in selected ? relations.find(row => relationKey(row) === selected.edge) : undefined
  const describe = (row: MemoryRelation) => [names.get(row.from) ?? t('entity.referenceUnavailable'), row.label,
    names.get(row.to) ?? t('entity.referenceUnavailable')].join(' → ')
  return <>
    {members.length > 0 && <div className={`${css.workspace} ${detail.graph}`} data-entity-frame>
      <GraphCanvas {...scene} visible={members.map(member => member.id)} matchedNodes={[]} matchedLinks={[]}
        searching={false} selectedEntity={entity?.id ?? null} selectedRelation={edge ? relationKey(edge) : null}
        locate={null} available active compact detailsOpen={false} onEntity={(id) => { setSelected({ id }) }}
        onRelation={(row) => { setSelected({ edge: relationKey(row) }) }} onClear={() => { setSelected(null) }} t={t} />
    </div>}
    {entity && <EntityInfo entity={entity} scopeLabel={scopeLabel} t={t} />}
    {edge && <p>{describe(edge)}</p>}
    {relations.length === 0 && <p className={detail.context}>{t('noRelations')}</p>}
    {incomplete.map(row => <p key={relationKey(row)}>{describe(row)}</p>)}
  </>
}
