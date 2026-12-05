import { SkillRegistry } from '@deepseek-ai/dsh-skill'
import { ScopedLayers } from '@deepseek-ai/dsh-scope'
import { resolveEntryConfig } from './purge-policy-loader.js'

class Restrictions {
  filters = new Set()

  isEmpty() { return this.filters.size === 0 }
}

/** 原版继续拥有发现与加载；这里限制其可见目录和正文。 */
class AtlasSkillRegistry extends SkillRegistry {
  restrictions = new ScopedLayers(() => new Restrictions(), () => {
    for (const callback of this.ctx.events.dispatch('emit', ['skills/change'])) {
      try {
        void Promise.resolve(callback()).catch(error => this.ctx.logger.warn('Skill policy observer failed', error))
      } catch (error) { this.ctx.logger.warn('Skill policy observer failed', error) }
    }
  })

  restrict({ allow, deny }) {
    if (allow === undefined && deny === undefined) throw new Error('Skill policy requires an allow or deny list')
    const filter = { allow: allow === undefined ? undefined : new Set(allow), deny: new Set(deny) }
    return this.restrictions.effect(this.ctx, layer => {
      layer.filters.add(filter)
      return () => { layer.filters.delete(filter) }
    }, { label: 'Atlas Skill policy' })
  }

  permits(name, scope) {
    return [this.restrictions.global, ...this.restrictions.chainLayers(scope)].every(layer =>
      [...layer.filters].every(({ allow, deny }) => !deny.has(name) && (allow === undefined || allow.has(name))))
  }

  inspect(options) { return super.snapshot(options) }

  async snapshot(options = {}) {
    const result = await super.snapshot(options)
    return { ...result, skills: result.skills.filter(({ name }) => this.permits(name, options.scope)) }
  }

  async get(name, options = {}) {
    if (!this.permits(name, options.scope)) return undefined
    const skill = await super.get(name, options)
    return this.permits(name, options.scope) ? skill : undefined
  }
}

export const inject = ['configEditor']

/** 用户重新启用原版行时沿用该注册表。 */
export async function apply(ctx) {
  const original = ctx.configEditor.entries().find(entry => entry.options.id === 'skill')
  if (original !== undefined && !original.disabled) return
  // 配置行停用后，原版的 Skill 服务仍可能正在释放。
  await original?.fiber?.await()
  await ctx.plugin(AtlasSkillRegistry, original === undefined ? undefined : resolveEntryConfig(original))
}
