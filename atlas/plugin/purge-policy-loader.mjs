/** 使用原配置行的上下文解析复用的配置值。 */
export function resolveEntryConfig(entry) {
  const evaluate = value => {
    if (value === null || typeof value !== 'object') return value
    if (typeof value.__jsExpr === 'string') return entry.evaluate(value.__jsExpr)
    if (Array.isArray(value)) return value.map(evaluate)
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, evaluate(item)]))
  }
  return evaluate(entry.options.config ?? {})
}

/** 复用被替换的原版行所拥有的有效配置及表达式上下文。 */
export async function mountPolicy(ctx, id, plugin) {
  const original = ctx.configEditor.entries().find(entry => entry.options.id === id)
  if (original === undefined || !original.disabled) return
  await original.fiber?.await()
  await ctx.plugin(plugin, resolveEntryConfig(original))
}
