/** 场景提供合成 UI 记录及用户控制，知识工具、循环、来源和持久化均使用正式实现。 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
export const inject = ['atlasMemory', 'agents']
/** @param {import('@deepseek-ai/cordis').Context} ctx - 隔离 SDK profile。 */
export async function apply(ctx) {
  let clock = 1793538000000
  const originalNow = Date.now
  ctx.effect(() => { Date.now = () => clock; return () => { Date.now = originalNow } }, 'governance snapshot clock')
  const created = await ctx.atlasMemory.create({ kind: 'fact', title: '合成管理条目', text: 'MODEL_READ_RETRACTABLE_SECRET',
    scope: { kind: 'personal' }, candidate: true, source: { label: 'Synthetic UI record', text: 'MODEL_READ_RETRACTABLE_SECRET' } })
  if (!created.ok) throw new Error('Synthetic UI record was not saved')
  const managedId = created.value.id
  const report = { rawErrors: [], errors: [], actions: [], readVisible: false, noToolBody: true, temporaryBlocked: false, methodStatus: 'missing' }
  ctx.on('session/event', (_session, event) => {
    if (event.type !== 'tool/result') return
    for (const block of event.data.message.content) {
      if (block.type !== 'text') continue
      if (event.data.message.isError) report.rawErrors.push(block.text)
      let value
      try { value = JSON.parse(block.text) } catch { continue }
      if (value?.ok === true && value.value?.receipt !== undefined) report.actions.push(value.value.receipt.action)
      if (value?.ok === false) report.errors.push(value.code)
      if (value?.ok === false && value.code === 'temporary') report.temporaryBlocked = true
    }
  })
  ctx.on('llm/stream', async function* (request, next) {
    const text = JSON.stringify(request.messages)
    const snapshot = JSON.stringify(request.messages.filter(message => message.source?.kind === 'atlas-memory'))
    if (snapshot.includes('MODEL_READ_RETRACTABLE_SECRET')) report.readVisible = true
    if (JSON.stringify(request.messages.filter(message => message.role === 'tool')).includes('MODEL_READ_RETRACTABLE_SECRET')) {
      report.noToolBody = false; throw new Error('Inspection body was copied to immutable tool history')
    }
    if (ctx.atlasMemory.catalog().entries.find(entry => entry.id === managedId)?.status === 'forgotten' && text.includes('MODEL_READ_RETRACTABLE_SECRET')) {
      throw new Error('Forgotten inspected body survived in the actual model request')
    }
    await writeFile(join(process.env.DSH_HOME, 'atlas-governance-report.json'), JSON.stringify(report))
    yield* next()
  })
  ctx.on('agent/pre-step', async ({ agent, messages }, next) => {
    const task = messages.filter(message => message.source.kind === 'user')
      .flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : [])).at(-1)
    if (task !== undefined) clock += 1000
    if (task === '开始临时会话' || task === '结束临时会话') {
      if (agent === undefined) throw new Error('Missing native owner Session')
      const result = await ctx.atlasMemory.temporarySession({ sessionId: agent.id, temporary: task === '开始临时会话',
        ifPolicyRevision: ctx.atlasMemory.catalog().governance.policyRevision })
      if (!result.ok) throw new Error('Temporary mode update failed: ' + result.code)
    }
    if (task === 'Prepare synthetic method') {
      const prepared = await ctx.atlasMemory.prepareMethod({ id: 'fixture-ai-method', ifVersion: null, preparationId: 'fixture-method-preparation',
        instruction: 'Classify a network error into a stable label and retryable flag.', scope: { kind: 'personal' }, provider: 'atlas-controlled', model: 'atlas-test' })
      if (!prepared.ok) throw new Error('Method preparation failed')
      clock += 1000
      const checked = await ctx.atlasMemory.validate({ id: prepared.value.id, ifVersion: prepared.value.version, provider: 'atlas-controlled', model: 'atlas-test', format: 'json' })
      if (!checked.ok) throw new Error('Method check failed')
      const deadline = performance.now() + 10000
      let current = ctx.atlasMemory.catalog().entries.find(entry => entry.id === checked.value.id)
      while (current?.validations.at(-1)?.status === 'running' && performance.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 10)); current = ctx.atlasMemory.catalog().entries.find(entry => entry.id === checked.value.id)
      }
      if (current?.validations.at(-1)?.status !== 'passed') throw new Error('JSON check did not pass')
      const result = await ctx.atlasMemory.edit({ id: current.id, ifVersion: current.version, action: 'confirm' })
      if (!result.ok) throw new Error('Method adoption failed')
      report.methodStatus = result.value.status
    }
    return next()
  })
}
