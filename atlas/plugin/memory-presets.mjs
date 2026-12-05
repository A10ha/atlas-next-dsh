import { readNativePreset } from '../../packages/atlas/atlas-agents/src/templates.ts'

export const inject = ['agentPresets']

const presets = [
  ['standard', 'Atlas Standard'], ['ptc', 'Atlas PTC'],
  ['minimal', 'Atlas Minimal'], ['cordis', 'Atlas Creator'],
]

/** 从发行版模板注册 Atlas 摘要器及可复核的文件工具。 */
export async function apply(ctx) {
  const definitions = await Promise.all(presets.map(async ([id, name]) => {
    const native = await readNativePreset(id, '@atlas-next/dsh-atlas/memory-compaction', '@atlas-next/dsh-atlas/reviewed-fs')
    return { ...native, id: `atlas-${id}`, name }
  }))
  for (const definition of definitions) {
    await ctx.effect(() => ctx.agentPresets.register(definition), `atlas preset: ${definition.id}`)
  }
}
