import { createElement } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { TrajectoryView } from '../../packages/client/ui-trajectory/src/client/TrajectoryView.tsx'
import { createToolResultWatcher } from '../../packages/client/ui-trajectory/src/client/watch-tool-result.ts'
import { registerTrajectoryCommandDefinition } from '../../packages/client/ui-trajectory/src/client/trajectory-command-definition.ts'
import { de, en, es, fr, ja, pt, ru, zh } from '../../packages/client/ui-trajectory/src/client/locales.ts'

export const inject = ['configForms', 'slots', 'sessions', 'uiConversation', 'locale', 'remote', 'remote.toolResults']

const locale = 'atlas.trajectory'
const images = 'atlas.trajectory.images'

function AtlasTrajectoryView({ renderSlot, ...props }) {
  return createElement(TrajectoryView, { ...props, renderSlot: (_name, owner) => renderSlot(images, owner) })
}

function AtlasTrajectoryImages({ images, loadImage, align, compact, thumbnail, renderFactorySlot }) {
  return renderFactorySlot('conversation.images.content', { images, loadImage, align, compact, thumbnail })
}

/** 在原版轨迹目标上注册命令记录，沿用现有会话、工具检查和附件读取。 */
export function apply(ctx) {
  const duration = createSnapshotStore(false, { persist: { name: 'atlas.trajectory.duration' } })
  const jsonStringWrapping = createSnapshotStore(false, { persist: { name: 'atlas.trajectory.jsonStringWrapping' } })
  ctx.effect(() => ctx.locale.register(locale, { de, en, es, fr, ja, pt, ru, zh }))
  const t = ctx.locale.bind(locale)
  registerTrajectoryCommandDefinition(ctx)
  const registerView = () => ctx.slots.register({
    name: 'conversation.view', id: 'atlas-trajectory', order: 11,
    locale, label: () => 'Atlas ' + t('view.trajectory'),
    children: { [images]: { kind: 'single', scope: 'session' } },
    inject: sessionId => {
      const session = ctx.sessions.binding(sessionId)?.session
      if (session === undefined) throw new Error('Atlas trajectory requires an active session binding')
      const trajectory = ctx.uiConversation.binding(sessionId).target('trajectory')
      return {
        hooks: { duration },
        watchToolResult: createToolResultWatcher(ctx.remote, sessionId, error => {
          ctx.logger.warn('live tool result unavailable: %s', error)
        }),
        jsonStringWrapping: { getDefault: jsonStringWrapping.getSnapshot, setDefault: jsonStringWrapping.set },
        loadOlder: async () => {
          const before = trajectory.getSnapshot()
          await session.loadOlder()
          return trajectory.getSnapshot() !== before
        },
        loadImage: Object.assign(
          attachment => ctx.uiConversation.imageUrl(sessionId, attachment),
          { peek: attachment => ctx.uiConversation.peekImageUrl(sessionId, attachment) },
        ),
        setActualDuration: duration.set,
      }
    },
  }, AtlasTrajectoryView)
  ctx.slots.inject('conversation.view', () => {
    const enabled = ctx.configForms.developerTools.enabled
    let disposeView
    const syncView = () => {
      if (enabled.getSnapshot()) disposeView ??= registerView()
      else {
        disposeView?.()
        disposeView = undefined
      }
    }
    syncView()
    const unsubscribe = enabled.subscribe(syncView)
    return () => { unsubscribe(); disposeView?.() }
  })
  ctx.slots.inject(images, () => ctx.slots.register({ name: images }, AtlasTrajectoryImages))
}
