export const inject = ['atlasPurge']

/** 标记真实预设作用域，并在新建会话时应用显式模式选择。 */
export function apply(ctx) {
  ctx.atlasPurge.registerPresetScope(ctx)
  ctx.on('agent/created', ({ agent, source }) => {
    if (source === 'startup') ctx.atlasPurge.armFresh(agent)
    return undefined
  })
}
