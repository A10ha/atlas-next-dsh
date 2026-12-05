/** 用户治理操作的受控输入，不替代方法服务或 AgentLoop。 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
export const inject = ['atlasMemory', 'agents']
/** @param {import('@deepseek-ai/cordis').Context} ctx - 隔离 SDK profile。 */
export async function apply(ctx) {
  let clock = 1793538000000
  const originalNow = Date.now
  ctx.effect(() => {
    Date.now = () => clock
    return () => { Date.now = originalNow }
  }, 'atlas-method snapshot clock')
  let expectedHidden = false
  ctx.on('llm/stream', async function* (request, next) {
    const text = request.messages.flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : [])).join('\n')
    const current = request.messages.filter(message => message.source?.kind === 'user').at(-1)?.content
      .filter(block => block.type === 'text').map(block => block.text).join('') ?? ''
    if (text.includes('Independent task:')) {
      expectedHidden = !text.includes('{"label":"network-timeout","retryable":true}')
      if (!expectedHidden || request.tools?.length > 0) throw new Error('Method check leaked its expected answer or tools')
    }
    if (current.startsWith('Reuse synthetic method') && !JSON.stringify(request.messages.filter(message => message.source?.kind === 'atlas-memory')).includes('Classify a network error and whether a retry is appropriate.')) {
      throw new Error('The adopted method was absent from the actual model request')
    }
    if (current.startsWith('Reuse synthetic method')) {
      const recalled = request.messages.filter(message => message.source?.kind === 'atlas-memory')
      if (!JSON.stringify(recalled).includes('unverified')) throw new Error('Adopted owner teaching lost its truthful check state')
    }
    yield* next()
  })
  ctx.on('agent/pre-step', async ({ messages }, next) => {
    const text = messages.filter(message => message.source.kind === 'user')
      .flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : [])).at(-1)
    if (text === 'Prepare synthetic method') {
      clock += 1000
      const prepared = await ctx.atlasMemory.prepareMethod({
        id: 'fixture-ai-method', ifVersion: null, preparationId: 'fixture-method-preparation',
        instruction: 'Classify a network error into a stable label and retryable flag.', scope: { kind: 'personal' },
        provider: 'atlas-controlled', model: 'atlas-test',
      })
      if (!prepared.ok || prepared.value.status !== 'candidate') throw new Error('Method candidate was not prepared')
      clock += 1000
      const checked = await ctx.atlasMemory.validate({ id: prepared.value.id, ifVersion: prepared.value.version,
        provider: 'atlas-controlled', model: 'atlas-test', format: 'json' })
      if (!checked.ok) throw new Error('Method check did not finish')
      const deadline = performance.now() + 10000
      let current = ctx.atlasMemory.catalog().entries.find(entry => entry.id === checked.value.id)
      while (current?.validations.at(-1)?.status === 'running' && performance.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 10))
        current = ctx.atlasMemory.catalog().entries.find(entry => entry.id === checked.value.id)
      }
      if (current?.validations.at(-1)?.status !== 'passed') throw new Error('Independent JSON check did not pass')
      const adopted = await ctx.atlasMemory.edit({ id: current.id, ifVersion: current.version, action: 'confirm' })
      if (!adopted.ok) throw new Error('Method could not be explicitly adopted')
      clock += 1000
      const pending = await ctx.atlasMemory.prepareMethod({ id: 'fixture-unchecked-method', ifVersion: null,
        preparationId: 'fixture-unchecked-preparation', instruction: 'Classify network errors with source checks.',
        scope: { kind: 'personal' }, provider: 'atlas-controlled', model: 'atlas-test' })
      if (!pending.ok) throw new Error('Unchecked candidate was not prepared')
      const withoutChecks = await ctx.atlasMemory.edit({ id: pending.value.id, ifVersion: pending.value.version, action: 'confirm' })
      if (!withoutChecks.ok || withoutChecks.value.methodAdoption?.origin !== 'review' || withoutChecks.value.validations.length) throw new Error('Owner adoption was not independent of checks')
      await writeFile(join(process.env.DSH_HOME, 'atlas-method-report.json'), JSON.stringify({
        withoutChecks: { status: withoutChecks.value.status, origin: withoutChecks.value.methodAdoption.origin, checks: withoutChecks.value.validations.length },
        status: adopted.value.status, validation: adopted.value.validations.at(-1)?.status, expectedHidden,
        task: adopted.value.methodPlan.task, steps: adopted.value.methodPlan.steps,
      }))
    }
    if (text?.startsWith('Reuse synthetic method')) clock += 1000
    return next()
  })
}
