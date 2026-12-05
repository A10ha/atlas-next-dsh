import { createMessageDefinition } from '../../packages/client/ui-chat/src/client/conversation-nodes/message.ts'
import { inboxDefinition } from '../../packages/client/ui-chat/src/client/conversation-nodes/inbox.ts'

export const inject = ['uiConversation']

/** 原版缺少来源注册时，仅适配浏览器的三个原生投影视图。 */
export function apply(ctx) {
  const conversation = ctx.uiConversation
  if (typeof conversation.userSources?.register === 'function') {
    ctx.effect(() => conversation.userSources.register('atlas-channel'))
    return
  }
  const events = conversation.events
  const isUserSource = kind => kind === 'user' || kind === 'atlas-channel'
  const replacements = [
    [createMessageDefinition(isUserSource), /\.source\.kind\s*!==\s*[`'"]user[`'"]/u],
    [inboxDefinition('next-step', isUserSource), /applySplice\(reader\.previous\(kind\),match\.event\.data,match\.event\.seq\)/u],
    [inboxDefinition('next-turn', isUserSource), /applySplice\(reader\.previous\(kind\),match\.event\.data,match\.event\.seq\)/u],
  ]

  ctx.effect(() => {
    let installed = []
    const restore = () => {
      const changed = installed.length > 0
      for (const { target, original, projected } of installed) {
        if (target.start === projected) target.start = original
      }
      installed = []
      return changed
    }
    const reconcile = () => {
      const available = events.entries()
      const targets = replacements.map(([projection]) => available.find(definition => definition.kind === projection.kind))
      if (installed.length > 0 && installed.every(({ target, projected }, index) => target === targets[index] && target.start === projected)) return
      const restored = restore()
      const supported = targets.every((target, index) => target !== undefined
        && Object.getOwnPropertyDescriptor(target, 'start')?.writable === true
        && replacements[index][1].test(Function.prototype.toString.call(target.start)))
      if (supported) {
        installed = targets.map((target, index) => {
          const original = target.start
          const adapt = replacements[index][0].start
          const projected = target.kind === 'input-message' ? function (context, match, reader) {
            const bot = match.event.type === 'user/message' && match.event.data.source.kind === 'atlas-channel'
            const start = bot ? adapt : original
            return start.call(this, context, match, reader)
          } : adapt
          return { target, original, projected }
        })
        for (const { target, projected } of installed) target.start = projected
      }
      if (restored || supported) events.refresh()
    }
    const unsubscribe = events.subscribe(reconcile)
    try { reconcile() } catch (error) {
      unsubscribe()
      restore()
      throw error
    }
    return () => {
      unsubscribe()
      if (restore()) events.refresh()
    }
  }, 'atlas: native Bot message presentation')
}
