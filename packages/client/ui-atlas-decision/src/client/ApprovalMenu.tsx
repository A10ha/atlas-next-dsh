/** 原生权限菜单中的会话审核勾选；不切换资源权限。 @module */
import { useState } from 'react'
import { Button, Menu, MenuItemButton, Toast, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-permission-presets/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { ApprovalSelection } from '@deepseek-ai/dsh-atlas-approval/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ApprovalView } from './controller.ts'

/** 每次选择直接提交，反馈由全局插槽持有。 */
export interface ApprovalInjected {
  hooks: { approval: HostObservable<ApprovalView> }
  openReview(sessionId: SessionId): Promise<void>
  selectReview(sessionId: SessionId, selection: ApprovalSelection): Promise<void>
  dismissReview(): void
}

/** 模式和工具分组勾选；勾选结果以 Host 读回为准。
 * @param props 当前会话、原生锁定状态和审核操作。
 * @returns 原生权限菜单的二级选项。
 */
export function ApprovalMenu(props: PropsRuntime<'permission.picker.extra'> & InjectFace<ApprovalInjected> & PropsLocale<'atlas.decision'>) {
  const { sessionId, locked, t } = props
  const entries = reviewEntries(props, sessionId, locked, props.useApproval(value => value))
  return <MenuItemButton separatorBefore disabled={locked} onSelect={() => { void props.openReview(sessionId) }}
    submenu={{ ...entries, label: t('reviewMenu') }}>{t('reviewMenu')}</MenuItemButton>
}

function reviewEntries(props: Pick<ApprovalInjected, 'openReview' | 'selectReview'> & PropsLocale<'atlas.decision'>,
  sessionId: SessionId, locked: boolean, view: ApprovalView) {
  const { t } = props
  const status = view.sessionId === sessionId ? view.status : null
  const unavailable = locked || view.busy || view.failed || status === null
  const items: MenuEntry[] = status === null ? [
    { id: 'read', label: t(view.failed ? 'reviewReadFailed' : view.busy ? 'reviewLoading' : 'reviewRead'), disabled: view.busy },
  ] : [
    { type: 'label', id: 'tools', text: t('selectTools') },
    ...(['write', 'edit'] as const).map(tool => ({ id: tool, label: t(tool), role: 'menuitemcheckbox' as const, disabled: unavailable })),
    { type: 'separator', id: 'mode-separator' },
    { type: 'label', id: 'mode', text: t('mode') },
    ...(['off', 'shadow', 'automatic'] as const).map(mode => ({ id: mode,
      label: mode !== 'off' && status.tools.length === 0 ? t(mode === 'shadow' ? 'observeSelectTools' : 'automaticSelectTools') :
        mode === 'automatic' && !status.automaticAvailable ? t(status.connectionReady ? 'automaticNeedsCalibration' : 'automaticNeedsConnection') : t(`mode.${mode}`),
      role: 'menuitemradio' as const,
      disabled: unavailable || (mode !== 'off' && status.tools.length === 0) || (mode === 'automatic' && !status.automaticAvailable) })),
    ...(view.failed ? [{ id: 'read', label: t('reviewReadFailed') }] : []),
    { type: 'separator', id: 'scope-separator' },
    { type: 'label', id: 'scope', text: t('reviewScope') },
  ]
  const choose = (id: string): void => {
    if (id === 'read') { void props.openReview(sessionId); return }
    if (unavailable) return
    let selection: ApprovalSelection
    if (id === 'write' || id === 'edit') {
      const tools: ApprovalSelection['tools'] = status.tools.includes(id) ? status.tools.filter(tool => tool !== id) : [...status.tools, id]
      selection = { mode: tools.length === 0 ? 'off' : status.mode, tools, scope: 'workspace' }
    } else if (id === 'off' || id === 'shadow' || id === 'automatic') {
      if (id === status.mode || (id !== 'off' && status.tools.length === 0) || (id === 'automatic' && !status.automaticAvailable)) return
      selection = { mode: id, tools: [...status.tools], scope: 'workspace' }
    } else return
    void props.selectReview(sessionId, selection)
  }
  return { items, selectedIds: status === null ? [] : [status.mode, ...status.tools], onSelect: choose }
}

/** 在原版标题栏打开当前会话的审核菜单。 @param props 会话座位和审核操作。 @returns 已注册的原生菜单。 */
export function StockApprovalMenu(props: PropsRuntime<'conversation.session.header.utilities'> & InjectFace<ApprovalInjected> & PropsLocale<'atlas.decision'>) {
  const sessionId = props.useSession(value => value.sessionId)
  const [openFor, setOpenFor] = useState<SessionId | null>(null)
  const open = openFor === sessionId
  const entries = reviewEntries(props, sessionId, false, props.useApproval(value => value))
  const items = entries.items.map(entry => 'role' in entry && entry.role === 'menuitemcheckbox' && entries.selectedIds.some(id => id === entry.id)
    ? { ...entry, label: props.t('reviewToolSelected', { tool: entry.label }) } : entry)
  return <Menu items={items} selectedId={entries.selectedIds[0]} onSelect={entries.onSelect}
    open={open} portal side="bottom" onClose={() => { setOpenFor(null) }}
    anchor={<Button size="sm" variant="ghost" aria-haspopup="menu" aria-expanded={open} onClick={() => {
      setOpenFor(open ? null : sessionId)
      if (!open) void props.openReview(sessionId)
    }}>{props.t('reviewMenu')}</Button>} />
}

/** 菜单关闭后仍报告实际保存结果。
 * @param props 全局反馈源与本地化。
 * @returns 原生操作提示。
 */
export function ApprovalNotice(props: PropsRuntime<'shell.overlay'> & InjectFace<ApprovalInjected> & PropsLocale<'atlas.decision'>) {
  const notice = props.useApproval(value => value.notice)
  return notice === null ? null : <Toast key={notice.id} text={props.t(notice.key === 'saveFailed' ? 'reviewSaveFailed' : notice.key)}
    {...notice.success ? { tone: 'success' as const } : { icon: <IconWarningOutlineRegular size={16} /> }} onDone={props.dismissReview} />
}
