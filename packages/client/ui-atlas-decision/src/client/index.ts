/** 共享 Jev 连接卡与独立会话审核插槽装配。 @module */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-atlas-decision/remote'
import type {} from '@deepseek-ai/dsh-atlas-approval/remote'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import type {} from '@deepseek-ai/dsh-client-ui-permission-presets/client'
import { DecisionController, ApprovalController } from './controller.ts'
import { DecisionCard, DecisionNotice, type DecisionInjected } from './DecisionCard.tsx'
import { ApprovalMenu, ApprovalNotice, StockApprovalMenu, type ApprovalInjected } from './ApprovalMenu.tsx'
import { en, zh } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'atlas.decision': keyof typeof en }
}
/** 配置操作只在全局 Toast 反馈；原生命令记录由轨迹展示。 */
function ReviewConfigurationCommand(): null { return null }

/** 连接设置独立于可选的会话审核服务。 */
export const inject = ['slots', 'locale', 'remote', 'remote.atlasDecision', 'connection']
/** 所有注册与状态源随插件卸载释放。 @param ctx 客户端插件上下文。 @param options 宿主支持的审核位置。 */
export function apply(ctx: Context, options?: { stockHost?: boolean }): void {
  ctx.effect(() => ctx.locale.register('atlas.decision', { en, zh }), 'atlas-decision.locale')
  const controller = new DecisionController(ctx.remote.atlasDecision)
  ctx.effect(() => () => { controller.dispose() }, 'atlas-decision.connection')
  const actions: DecisionInjected = { hooks: { decision: controller.store }, read: () => controller.read(),
    change: (value) => { controller.change(value) }, reload: () => { controller.reload() }, save: () => controller.save(),
    test: () => controller.test(), cancelTest: () => controller.cancel(), dismiss: () => { controller.dismiss() } }
  ctx.slots.inject('settings.models.footer', () => ctx.slots.register({ name: 'settings.models.footer', id: 'atlas-decision', order: 20,
    locale: 'atlas.decision', inject: () => actions }, DecisionCard))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'atlas-decision-notice', locale: 'atlas.decision', inject: () => actions }, DecisionNotice))
  if (options?.stockHost !== true) ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
    name: 'conversation.chat.commandview', key: 'atlas-review',
  }, ReviewConfigurationCommand))
  ctx.on('connection/reset', () => { void controller.read() })
  void controller.read()

  ctx.inject(['remote.atlasApproval', 'sessions'], (scope) => {
    const approval = new ApprovalController(scope.remote.atlasApproval, async (sessionId, line) => {
      const session = scope.sessions.binding(sessionId)?.session
      if (session === undefined) return false
      const result = await session.command(line)
      return result.ok && result.value.matched
    })
    scope.effect(() => () => { approval.dispose() }, 'atlas-decision.approval')
    const review: ApprovalInjected = { hooks: { approval: approval.store }, openReview: id => approval.open(id),
      selectReview: (id, value) => approval.save(id, value), dismissReview: () => { approval.dismiss() } }
    if (options?.stockHost === true) {
      scope.slots.inject('conversation.session.header.utilities', () => scope.slots.register({
        name: 'conversation.session.header.utilities', id: 'atlas-file-review', locale: 'atlas.decision', inject: () => review,
      }, StockApprovalMenu))
    } else {
      scope.slots.inject('permission.picker.extra', () => scope.slots.register({ name: 'permission.picker.extra', locale: 'atlas.decision', inject: () => review }, ApprovalMenu))
    }
    scope.slots.inject('shell.overlay', () => scope.slots.register({ name: 'shell.overlay', id: 'atlas-approval', locale: 'atlas.decision', inject: () => review }, ApprovalNotice))
    scope.on('connection/reset', () => { void approval.read() })
  })
}
