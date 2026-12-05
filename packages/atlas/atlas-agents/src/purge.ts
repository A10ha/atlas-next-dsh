/** 显式会话模式：持久记录权限恢复值，并拥有局部提示词和退出命令。 @module */
import { Context, Service } from '@deepseek-ai/cordis'
import { z } from 'zod'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { CommandDefinitionId } from '@deepseek-ai/dsh-commands'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { scopeChainOf, scopeOf, type ScopeKey } from '@deepseek-ai/dsh-scope'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type { PurgePreviousPermission, PurgeState } from './purge-types.ts'

export type { PurgePreviousPermission, PurgeState } from './purge-types.ts'

const stateSchema: z.ZodType<PurgeState | null> = z.discriminatedUnion('active', [
  z.object({ active: z.literal(true), previous: z.object({
    sandbox: z.enum(['read-only', 'workspace-write', 'danger-full-access']),
    approval: z.enum(['ask', 'never']), preset: z.string(),
  }) }),
  z.object({ active: z.literal(false) }),
]).nullable()

const instructions = 'Purge 工作模式已由用户明确开启。当前会话使用完全文件权限；仅执行用户授权范围内的任务。对可安全继续的任务直接推进，遇到真实错误如实报告；只有确认可安全重复时才有限重试。用户取消后立即停止，不自动续跑，不将未知结果描述为成功。不得修改宿主程序、全局权限或其他会话来维持此模式。'
const activeView = { active: true }
const inactiveView = { active: false }

declare module '@deepseek-ai/cordis' {
  interface Context { atlasPurge: AtlasPurge }
}

/** 当前会话的模式记录、局部指令和原生权限恢复。 */
export class AtlasPurge extends Service {
  static inject = ['agents', 'agentPresets', 'permissionPresets', 'sandboxPolicy', 'approval', 'systemPrompt', 'sessionProjections', 'commands']
  private state!: ProjectionHandle<PurgeState | null>
  private readonly bindings = new WeakMap<Agent, ScopeKey>()
  private readonly active = new Map<Agent, (() => Promise<void>) | null>()
  private readonly transitions = new Map<Agent, Promise<void>>()
  private stopping = false

  constructor(ctx: Context) { super(ctx, 'atlasPurge') }

  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx
    this.state = await ctx.sessionProjections.register({
      key: 'atlasPurge', stateVersion: 1, stateSchema,
      init: () => null,
      apply: (state, event) => event.type === 'atlas-purge/state' ? event.data : state,
      wire: { viewSchema: z.object({ active: z.boolean() }), view: state => state?.active ? activeView : inactiveView },
    })
    if (ctx.fiber.uid === null) return
    ctx.on('agent/created', ({ agent }) => {
      if (agent.session.header.origin !== 'subagent' && this.state.stateOf(agent.session)?.active) this.enable(agent)
      return undefined
    })
    ctx.on('agent-preset/selected', (id, preset) => {
      const agent = ctx.agents.get(id)
      if (agent === undefined) return
      // 选择通知仍在 Session 提交观察者中，权限追加必须等该提交结束。
      const task = Promise.resolve().then(async () => {
        if (this.stopping) return
        const binding = this.bindings.get(agent)
        if (preset === 'purge' && binding !== undefined && scopeChainOf(scopeOf(agent.ctx)).includes(binding)) this.enable(agent)
        else await this.disable(agent)
      })
      this.transitions.set(agent, task)
      void task.then(() => {
        if (this.transitions.get(agent) === task) this.transitions.delete(agent)
      }, (error: unknown) => { ctx.logger.error('Purge 预设切换失败；停止后检查权限并运行 /purge off。', error) })
    })
    ctx.on('agent/pre-step', async ({ agent }, next) => {
      await this.transitions.get(agent)
      if (this.active.get(agent) === null) throw new Error('Purge 开启未完成，请先运行 /purge off 恢复权限。')
      return next()
    })
    ctx.on('agent/disposed', ({ agent }) => { this.transitions.delete(agent); this.bindings.delete(agent) })
    ctx.commands.register({
      definitionId: CommandDefinitionId('@deepseek-ai/dsh-atlas-agents/purge'), name: 'purge',
      description: '开启或退出当前会话的完全权限工作模式', input: { hint: 'on | off | status' },
      handler: async ({ agent, rawInput }) => {
        const action = rawInput.trim() || 'status'
        if (!['on', 'off', 'status'].includes(action)) return { kind: 'error', text: '使用 /purge on、/purge off 或 /purge status。' }
        try {
          if (action === 'on') this.enable(agent)
          if (action === 'off') await this.disable(agent)
          if (action !== 'status') this.transitions.delete(agent)
          if (this.active.get(agent) === null) throw new Error('Purge 开启未完成，请先运行 /purge off 恢复权限。')
          return { kind: 'success', text: this.state.stateOf(agent.session)?.active
            ? 'Purge 已开启：当前会话使用完全权限和持续执行指令。空闲时用 /purge off 恢复进入前的权限与提示词。'
            : 'Purge 已关闭；使用原有权限与提示词。' }
        } catch (error) {
          ctx.logger.error('Purge 模式切换未完成，请检查当前权限后重试 /purge off。', error)
          return { kind: 'error', text: 'Purge 切换未完成。任务运行中请先停止；空闲后检查当前权限并重试 /purge off。' }
        }
      },
    })
    ctx.effect(() => async () => {
      this.stopping = true
      await Promise.allSettled(this.transitions.values())
      for (const agent of [...this.active.keys()]) {
        agent.cancel({ kind: 'user' })
        await agent.whenIdle()
        await this.disable(agent)
      }
    }, 'atlas-purge: restore active sessions')
  }

  /**
   * 由源码预设记录资格；用户同名角色不会获得隐式提权。
   * @param agent 当前预设里的 Agent。
   * @param owner 预设作用域。
   * @param fresh 是否为明确选择该预设的新会话。
   */
  bindAgent(agent: Agent, owner: Context, fresh: boolean): void {
    const scope = scopeOf(owner)
    if (scope === undefined) throw new Error('Purge 预设需要独立作用域。')
    this.bindings.set(agent, scope)
    if (fresh && this.state.stateOf(agent.session) === null && agent.session.header.origin !== 'subagent') this.enable(agent)
  }

  /**
   * 开启空闲会话的模式，先保存恢复值；失败时恢复权限或保留可见的开启记录。
   * @param agent 用户选择的当前 Agent。
   */
  enable(agent: Agent): void {
    this.assertIdle(agent)
    const ctx = this.ctx, session = agent.session
    if (this.active.has(agent)) {
      if (this.active.get(agent) === null) throw new Error('Purge 开启未完成，请先运行 /purge off 恢复权限。')
      ctx.permissionPresets.set(session, 'danger-full-access')
      return
    }
    const stored = this.state.stateOf(session)
    const previous = stored?.active ? stored.previous : {
      sandbox: ctx.sandboxPolicy.resolve({ session }).mode,
      approval: ctx.approval.overrideOf(session) ?? ctx.approval.config.policy ?? 'ask',
      preset: ctx.permissionPresets.current(session),
    }
    if (!stored?.active) session.append('atlas-purge/state', { active: true, previous })
    this.active.set(agent, null)
    try {
      ctx.permissionPresets.set(session, 'danger-full-access')
      const prompt = agent.ctx.get('systemPrompt')
      if (prompt === undefined) throw new Error('Purge 模式缺少原生提示词服务。')
      const dispose = agent.ctx.effect(() => {
        const removePrompt = prompt.context({
          name: 'atlas:purge', order: prompt.getContextOrder('APPROVAL_POLICY') + 1, text: instructions,
        })
        return async () => { await this.disable(agent); removePrompt() }
      }, 'atlas-purge: session instructions and restoration')
      this.active.set(agent, dispose)
    } catch (error) {
      try {
        this.restore(agent, previous)
        session.append('atlas-purge/state', { active: false })
        this.active.delete(agent)
      } catch (restoreError) {
        ctx.logger.error('Purge 权限恢复未完成；保留开启记录，需检查当前权限。', restoreError)
        throw new AggregateError([error, restoreError], 'Purge 开启及权限恢复均未完成。')
      }
      throw error
    }
  }

  /**
   * 恢复进入前的精确权限，成功后才提交关闭并撤销局部指令。
   * @param agent 用户退出或正在释放的 Agent。
   * @returns 权限和局部指令均已恢复。
   */
  async disable(agent: Agent): Promise<void> {
    const state = this.state.stateOf(agent.session)
    if (!state?.active) return
    this.assertIdle(agent)
    this.restore(agent, state.previous)
    agent.session.append('atlas-purge/state', { active: false })
    const dispose = this.active.get(agent)
    this.active.delete(agent)
    await dispose?.()
  }

  private restore(agent: Agent, previous: PurgePreviousPermission): void {
    const ctx = this.ctx
    if (ctx.permissionPresets.names.includes(previous.preset)) ctx.permissionPresets.set(agent.session, previous.preset)
    if (ctx.sandboxPolicy.resolve({ session: agent.session }).mode !== previous.sandbox) setSandboxMode(agent.session, previous.sandbox)
    if ((ctx.approval.overrideOf(agent.session) ?? ctx.approval.config.policy ?? 'ask') !== previous.approval) {
      setApprovalPolicy(agent.session, previous.approval)
    }
  }

  private assertIdle(agent: Agent): void {
    if (this.ctx.agents.turnBoundaryOf(agent.session).openTurnStartSeq !== null) throw new Error('请先停止当前任务，再切换 Purge 模式。')
  }
}

export default AtlasPurge
