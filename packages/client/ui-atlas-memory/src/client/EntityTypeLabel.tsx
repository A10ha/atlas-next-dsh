/** 图谱和记忆表单共用的实体类型标记。 @module */
import type { MemoryEntityType } from '@deepseek-ai/dsh-atlas-memory/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import palette from './EntityType.module.css'

/** 使用图谱颜色和本地化类型名标记实体。
 * @param props 实体类型及文案，旧记录缺少类型时显示未分类。
 * @returns 按类型着色的文字标签。
 */
export function EntityTypeLabel({ type = 'unclassified', t }: {
  type: MemoryEntityType | undefined
  t: TranslateNS<'atlas.memory'>
}) {
  return <span className={`${palette.tone} ${palette.chip} ${palette.typeName}`} data-entity-type={type}>{t(`entity.type.${type}`)}</span>
}
