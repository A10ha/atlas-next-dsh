/** 自动化表单复用配置中心的角色目录。 @module */
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-schedule/client'
import css from './Page.module.css'

/**
 * 表单拥有选择值，目录更新只影响可用选项。
 * @param props 自动化表单字段与原生资源读取器。
 * @returns 跟随默认或选择明确角色的控件。
 */
export function AutomationRoleField({ value, defaultLabel, unavailableLabel, renderRow, useResource }: FactoryComponentPropsOf<'schedule.task.role'>) {
  const catalog = useResource<'atlas-agent-config'>('dsh-resource://atlas-agent-config/current')
  const roles = catalog.value?.automationPresets ?? catalog.value?.roles.filter(role => role.enabled) ?? []
  const missing = value !== '' && !roles.some(role => role.id === value)
  const items = [{ id: '', label: defaultLabel }, ...roles.map(role => ({ id: role.id, label: role.name })),
    ...(missing ? [{ id: value, label: `${value} · ${unavailableLabel}`, disabled: true }] : [])]
  return <>
    {renderRow({ current: items.find(item => item.id === value)?.label ?? defaultLabel, items, unavailable: catalog.value === undefined })}
    {(missing || catalog.status === 'failed') && <p role="status" className={css.warning}>{unavailableLabel}</p>}
  </>
}
