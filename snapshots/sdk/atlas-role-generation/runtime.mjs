/** 真实角色生成与保存的隔离合成输入。 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
export const inject = ['atlasRoles']
/** @param {import('@deepseek-ai/cordis').Context} ctx 隔离 SDK 上下文。 */
export function apply(ctx) {
  const original = Date.now
  ctx.effect(() => {
    Date.now = () => 1793538000000
    return () => { Date.now = original }
  }, 'role recording clock')
  ctx.on('agent/pre-step', async ({ agent, turn }, next) => {
    if (agent.session.id !== 'fixture-root-session' || turn !== 2) return next()
    const base = (await ctx.atlasRoles.catalog()).roles.find(role => role.id === 'researcher')
    if (base === undefined) throw new Error('Missing researcher seed')
    const proposal = await ctx.atlasRoles.generate({ instruction: 'SYNTHETIC_EVIDENCE_ROLE: cite evidence and never change files.',
      provider: 'atlas-controlled', model: 'atlas-test', base }, new AbortController().signal)
    const saved = await ctx.atlasRoles.save({ role: proposal, ifRevision: base.revision })
    await writeFile(join(process.cwd(), '.dsh', 'role-report.json'), JSON.stringify({ name: saved.name, prompt: saved.prompt,
      revision: saved.revision, capabilities: saved.capabilities, skills: saved.skills, mcp: saved.mcp }))
    return next()
  })
}
