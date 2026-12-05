/** 记忆及素材表单共用的范围选择器。 @module */
import { useState } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { Input, Button, Select } from '@deepseek-ai/dsh-client-ui-primitives'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from './slot-contract.ts'
import { GraphScopeMenu } from './GraphScopeMenu.tsx'
import css from './MemoryPage.module.css'

/** 通过已有工作区和会话选择范围；自定义值仅按需填写。 @param props 范围和框架提供的数据。 @returns 范围字段。 */
export function ScopeField({ value, onChange, disabled, compact, filterMenu, unselected, useWorkspaces, useSessions, t }: FactoryComponentPropsOf<'atlas.memory.scope'>) {
  const workspaces = useWorkspaces(state => state.items)
  const sessions = useSessions(state => state)
  const [manual, setManual] = useState(false)
  const optionsFor = (kind: 'project' | 'session') => kind === 'project'
    ? workspaces.map(item => ({ key: item.path, label: item.title || item.path }))
    : sessions.ids.map(id => ({ key: id, label: sessions.byId[id]?.displayTitle || t('unnamedSession') }))
  const select = (kind: MemoryScope['kind'], key: string): void => {
    onChange(kind === 'personal' ? { kind } : kind === 'project' ? { kind, key } : { kind, key: key as SessionId })
  }
  if (filterMenu) return <GraphScopeMenu value={value} optionsFor={optionsFor} onSelect={select} disabled={disabled} t={t} />
  const options = value.kind === 'personal' ? [] : optionsFor(value.kind)
  return <div className={css.scopeField} data-compact={compact}>
    <label><span className={css.fieldLabel}>{t('scope')}</span><Select aria-label={t('scope')} disabled={disabled} value={unselected ? '' : value.kind} placeholder={t('chooseScope')}
      onChange={(kind) => { setManual(false); select(kind as MemoryScope['kind'], '') }}
      options={(['personal', 'project', 'session'] as const).map(kind => ({ value: kind, label: t(`scope.${kind}`) }))} /></label>
    {value.kind !== 'personal' && <>
      <label><span className={css.fieldLabel}>{t(value.kind === 'project' ? 'chooseProject' : 'chooseSession')}</span>
        {manual ? <Input required disabled={disabled} value={value.key}
          onChange={(event) => { select(value.kind, event.target.value) }} /> :
          <Select required disabled={disabled} aria-label={t(value.kind === 'project' ? 'chooseProject' : 'chooseSession')}
            value={value.key} placeholder={t('chooseScope')} onChange={(key) => { select(value.kind, key) }}
            options={[...(value.key !== '' && !options.some(item => item.key === value.key) ? [{ value: value.key, label: value.key }] : []),
              ...options.map(item => ({ value: item.key, label: item.label }))]} />}
      </label>
      <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => { setManual(!manual) }}>{t(manual ? 'chooseExisting' : 'customScope')}</Button>
    </>}
  </div>
}
