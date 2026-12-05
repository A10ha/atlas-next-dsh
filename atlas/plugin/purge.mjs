import { AsyncLocalStorage } from 'node:async_hooks'
import { Service } from '@deepseek-ai/cordis'
import { CommandDefinitionId } from '@deepseek-ai/dsh-commands'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'
import { principalOf } from '@deepseek-ai/dsh-typert-protocol'

const modeId = 'purge'
const fileTools = new Set(['write', 'edit', 'apply_patch'])
const shellTools = new Set(['bash', 'pwsh'])
const permissionEvents = new Set(['permission/preset', 'sandbox/mode', 'approval/policy'])
const guidance = 'Purge 已由会话所有者显式开启。所有者发起的轮次中，受支持的原生前台文件和命令工具可在此次调用中临时使用完全文件权限。后台、委派及其他操作继续遵守原生权限。仅执行用户授权的操作。对可安全继续的任务推进，出现错误时如实报告。取消后停止，不自动续跑。'

function ownerMessage(message) {
  return message.source.kind === 'user' && (message.source.principal === undefined || message.source.principal?.kind === 'owner')
}

function foregroundTool(exec, tools) {
  if (fileTools.has(exec.name)) return true
  if (!shellTools.has(exec.name) || exec.arguments?.run_in_background === true) return false
  let definition = exec.toolSet?.view(scopeOf(exec.agent.ctx)).get(exec.name)
  if (exec.toolStep !== undefined) {
    definition = tools.get(exec.name, exec.agent)
    if (definition === undefined || !exec.toolStep.declares(definition)) return false
  }
  return definition?.output.schema.oneOf?.some(variant => variant.properties?.kind?.const === 'promoted') === true
}

/** 授权属于当前 Agent 的前台调用，不进入原版会话权限记录。 */
export default class AtlasPurge extends Service {
  static inject = ['agents', 'agentPresets', 'approval', 'commands', 'jobs', 'sandboxPolicy', 'systemPrompt', 'tools']
  active = new Map()
  presetScopes = new Set()
  running = new Set()
  execution = new AsyncLocalStorage()
  closing = false

  constructor(ctx) {
    super(ctx, 'atlasPurge')
    this.owner = ctx
    ctx.systemPrompt.context({
      name: 'atlas:purge', order: ctx.systemPrompt.getContextOrder('APPROVAL_POLICY') + 1,
      text: ({ agent }) => this.active.has(agent?.session) ? guidance : '',
    })
    ctx.commands.register({
      definitionId: CommandDefinitionId('@deepseek-ai/dsh-atlas-agents/purge'),
      name: 'purge', description: '显式开启、停止或查看当前会话的 Purge 工作模式', input: { hint: 'on | off | status' },
      handler: ({ agent, rawInput, signal }) => this.command(agent, rawInput.trim() || 'status', signal),
    })
    ctx.on('agent-preset/selected', (sessionId, preset) => {
      const agent = ctx.agents.get(sessionId)
      if (agent === undefined || this.closing) return
      const scope = this.presetScopeFor(agent)
      if (preset === modeId && scope !== undefined) this.arm(agent, scope)
      else this.revoke(agent.session)
    })
    ctx.on('agent/pre-step', async ({ agent, turn, messages, signal }, next) => {
      const state = this.active.get(agent.session)
      const result = await next()
      if (state === undefined || state !== this.active.get(agent.session) || result.kind !== 'enter') return result
      const owner = messages.some(ownerMessage)
      const foreign = messages.some(message => !ownerMessage(message))
      const prior = state.turn
      state.turn = { number: turn, signal, allowed: !foreign && (prior?.number === turn ? prior.allowed : owner) }
      return result
    })
    ctx.on('session/event', (session, event) => {
      const state = this.active.get(session)
      if (state === undefined) return
      if (permissionEvents.has(event.type)) {
        this.revoke(session)
        if (state.turn?.allowed === true) state.agent.cancel({ kind: 'user' })
        return
      }
      if (event.type === 'turn/end') {
        if (event.data.reason.kind === 'aborted') this.revoke(session)
        else state.turn = undefined
      }
    })
    ctx.on('agent/disposed', ({ agent }) => { this.revoke(agent.session) })
    ctx.on('tools/execute', async (exec, next) => {
      const state = this.active.get(exec.agent?.session)
      if (state?.turn?.allowed !== true || exec.parent !== undefined || !foregroundTool(exec, ctx.tools) ||
        exec.signal.aborted || state.turn.signal?.aborted) return next()
      const lease = { state, turn: state.turn, signal: exec.signal, open: true }
      const done = this.execution.run(lease, async () => {
        const result = await next()
        return this.settleForeground(exec, result, ctx.jobs)
      })
      this.running.add(done)
      try { return await done } finally { lease.open = false; this.running.delete(done) }
    })
    ctx.effect(() => async () => {
      this.closing = true
      const active = [...this.active.values()]
      this.active.clear()
      for (const { agent } of active) agent.cancel({ kind: 'user' })
      await Promise.allSettled([...this.running, ...active.map(({ agent }) => agent.whenIdle())])
    }, 'atlas-purge: cancel and drain temporary execution')
  }

  available() {
    return !this.closing && this.owner.sandboxPolicy.supportsAtlasPurge === true && this.owner.approval.supportsAtlasPurge === true
  }

  allowsExecution(session) {
    const lease = this.execution.getStore()
    return !this.closing && lease?.open === true && lease.state === this.active.get(session) &&
      lease.turn === lease.state.turn && !lease.signal?.aborted && !lease.turn.signal?.aborted
  }

  async settleForeground(exec, result, jobs) {
    const value = result.value
    if (!shellTools.has(exec.name) || value?.kind !== 'promoted' || typeof value.jobId !== 'string') return result
    const { id: sessionId, session } = exec.agent
    const registered = session.snapshotEvents().findLast(event => event.type === 'job/registered' && event.data.jobId === value.jobId)
    if (registered?.data.owner !== sessionId || registered.data.toolCall?.callId !== exec.callId) {
      this.revoke(session)
      throw new Error('Purge 已关闭。无法核对从本次命令转出的任务，请检查任务列表。')
    }
    const tracked = jobs.list(sessionId).find(job => job.id === value.jobId)
    if (tracked !== undefined) {
      jobs.kill(value.jobId, sessionId, 'Purge 临时权限只用于前台命令')
      const stopped = await jobs.wait(value.jobId, value.timeoutMs, sessionId)
      if (stopped.status !== 'running' && stopped.status !== 'stopping') jobs.remove(value.jobId, sessionId)
    }
    const settled = session.snapshotEvents().findLast(event => event.type === 'job/settled' && event.data.jobId === value.jobId)
    if (settled?.data.producerReported !== true) {
      this.revoke(session)
      throw new Error('Purge 已关闭，已请求停止超时命令。请在任务列表确认退出状态。')
    }
    const message = 'Purge 命令超时并已停止。请确认已有操作结果后再试。'
    return { isError: true, content: [{ type: 'text', text: message }], error: { message } }
  }

  registerPresetScope(ctx) {
    const scope = scopeOf(ctx)
    if (scope === undefined) throw new Error('Purge 预设需要独立作用域。')
    return ctx.effect(() => {
      this.presetScopes.add(scope)
      return () => {
        this.presetScopes.delete(scope)
        for (const [session, state] of this.active) {
          if (state.presetScope !== scope) continue
          this.revoke(session)
          if (state.turn?.allowed === true) state.agent.cancel({ kind: 'user' })
        }
      }
    }, 'atlas-purge: preset binding')
  }

  presetScopeFor(agent) {
    return scopeChainOf(scopeOf(agent.ctx)).find(scope => this.presetScopes.has(scope))
  }

  armFresh(agent) {
    const scope = this.presetScopeFor(agent)
    if (scope !== undefined && agent.session.header.parentSession === undefined && agent.session.inheritedEventCount === 0 &&
      this.owner.agentPresets.defaultId !== modeId) this.arm(agent, scope)
  }

  arm(agent, presetScope) {
    if (!this.available() || agent.session.header.origin === 'subagent') return false
    if (this.owner.agents.turnBoundaryOf(agent.session).openTurnStartSeq !== null) return false
    if (!this.active.has(agent.session)) this.active.set(agent.session, { agent, turn: undefined, presetScope })
    return true
  }

  revoke(session) {
    const state = this.active.get(session)
    this.active.delete(session)
    return state
  }

  async command(agent, action, signal) {
    if (!['on', 'off', 'status'].includes(action)) return { kind: 'error', text: '使用 /purge on、/purge off 或 /purge status。' }
    if (principalOf(this.ctx.invocation) !== undefined) return { kind: 'error', text: '只有会话所有者可以设置 Purge。' }
    signal.throwIfAborted()
    if (action === 'on' && !this.arm(agent)) {
      return { kind: 'error', text: '此会话无法开启 Purge。请停止当前任务并检查宿主权限插件。' }
    }
    if (action === 'off' && this.revoke(agent.session) !== undefined) {
      agent.cancel({ kind: 'user' })
      await agent.whenIdle()
    }
    return { kind: 'success', text: this.active.has(agent.session)
      ? 'Purge 已开启。所有者的前台文件和命令调用使用临时完全权限。'
      : 'Purge 已关闭。使用原生会话权限。' }
  }
}
