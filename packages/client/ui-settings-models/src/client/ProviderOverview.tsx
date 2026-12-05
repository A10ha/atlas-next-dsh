/** 供应商连接摘要只读取已公开的设置，不显示 URL 中的凭据或查询参数。 @module */
import type { SettingsNamespaceView } from '@deepseek-ai/dsh-api-remotes/client'
import type { ProviderRow } from './store.ts'
import type { SettingsSchemaOperations } from './schema-operations.ts'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

function visibleAddress(endpoint: string): string {
  const url = new URL(endpoint)
  return url.origin + url.pathname.replace(/\/$/, '')
}

/** 读取可搜索的模型标识及名称，优先使用供应商已保存的目录。
 * @param namespace 供应商所在的设置分区。
 * @param providerPath 供应商配置路径。
 * @param schema 设置字段读取操作。
 * @returns 显式或默认模型列表，未提供列表时返回 undefined。
 */
export function providerModels(namespace: SettingsNamespaceView, providerPath: readonly string[],
  schema: SettingsSchemaOperations): { id: string; name: string }[] | undefined {
  const path = [...providerPath, 'models']
  const models: unknown = schema.getPath(namespace.value, path) ?? schema.nodeAtPath(schema.rehydrate(namespace.schema), path)?.meta.default
  if (!Array.isArray(models)) return undefined
  return models.flatMap((model: unknown) => {
    if (typeof model !== 'object' || model === null || !('id' in model) || typeof model.id !== 'string') return []
    return [{ id: model.id, name: 'name' in model && typeof model.name === 'string' ? model.name : model.id }]
  })
}

/** 展示连接地址与已配置的模型目录。 @param props 供应商及设置读取操作。 @returns 只读摘要。 */
export function ProviderOverview({ row, namespace, schema, models, t }: {
  row: ProviderRow
  namespace: SettingsNamespaceView
  schema: SettingsSchemaOperations
  models: ReturnType<typeof providerModels>
  t: (key: keyof typeof en) => string
}) {
  const path = row.entry.settingsPath
  const configuredURL = schema.getPath(namespace.value, [...path, 'baseURL'])
  const endpoint = typeof configuredURL === 'string' ? configuredURL : row.entry.defaultBaseURL
  let address: string | undefined
  if (endpoint !== undefined) {
    try {
      address = visibleAddress(endpoint)
    } catch (_error) { /* 无效配置由供应商编辑器报告；摘要不回显原始 URL。 */ }
  }
  return <div className={styles['overview']}>
    <span className={styles['endpoint']}>{address ?? t('providerEndpointDefault')}</span>
    <span>{models === undefined ? t('providerCatalog') : t('providerModelCount').replace('{count}', String(models.length))}</span>
    {models !== undefined && models.length > 0 && <span className={styles['modelPreview']}>{models.slice(0, 3).map(model => model.id).join(' · ')}{models.length > 3 ? '…' : ''}</span>}
  </div>
}
