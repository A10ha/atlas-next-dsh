/** 用户审核、审批和取消的合成输入；领域与原生执行组件保持真实。 */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
export const inject = ['atlasWorkbench', 'agentPresets', 'agents', 'tools', 'loader']
/** @param {import('@deepseek-ai/cordis').Context} ctx - 隔离 SDK profile。 */
export async function apply(ctx) {
  let clock = 1793538000000
  const original = Date.now
  ctx.effect(() => {
    Date.now = () => clock
    return () => {
      Date.now = original
    }
  }, 'atlas-workbench snapshot clock')
  const definition = await ctx.agentPresets.register({
    id: 'atlas-workbench-fixture',
    plugins: [
      {
        name: '@deepseek-ai/cordis-plugin-group',
        group: true,
        isolate: { workflowEngine: true },
        config: [
          { name: '@deepseek-ai/dsh-workflow-ptc', config: { provider: 'spawn' } },
          { name: '@deepseek-ai/dsh-tool-workflow', config: { enableRunInBackground: false } },
        ],
      },
    ],
  })
  ctx.effect(() => definition)
  const graph = {
    'atlas-synthetic-success': [
      { id: 'loop', kind: 'loop', times: 2, body: [{ id: 'loop-task', kind: 'task', prompt: 'SYNTHETIC_LOOP_TASK' }] },
      {
        id: 'branch',
        kind: 'branch',
        contains: 'yes',
        yes: [{ id: 'confirm-allow', kind: 'confirm', reason: 'SYNTHETIC_ALLOW' }],
        no: [{ id: 'unreachable-branch', kind: 'task', prompt: 'SYNTHETIC_UNREACHABLE_BRANCH' }],
      },
      { id: 'composite', kind: 'call', flowId: 'atlas-synthetic-child' },
    ],
    'atlas-synthetic-child': [{ id: 'nested-task', kind: 'task', prompt: 'SYNTHETIC_NESTED_TASK' }],
    'atlas-synthetic-reject': [
      { id: 'confirm-reject', kind: 'confirm', reason: 'SYNTHETIC_REJECT' },
      { id: 'unreachable-reject', kind: 'task', prompt: 'SYNTHETIC_UNREACHABLE_REJECT' },
    ],
    'atlas-synthetic-cancel': [{ id: 'cancel-task', kind: 'task', prompt: 'SYNTHETIC_CANCEL_TASK' }],
  }
  await ctx.atlasWorkbench.restoreBackup(
    JSON.stringify({
      version: 1,
      notes: [],
      runs: [],
      flows: Object.entries(graph).map(([id, nodes]) => ({
        id,
        version: 1,
        name: id,
        description: 'Synthetic human-reviewed fixture',
        document: JSON.stringify(nodes),
        reviewed: true,
        updatedAt: clock,
      })),
    }),
  )
  ctx.on('agent/created', async ({ agent }) => {
    clock += 1
    if (ctx.agentPresets.composedPreset(agent.ctx) === undefined)
      await ctx.agentPresets.mount(agent.ctx, 'atlas-workbench-fixture')
    if (ctx.get('workflowEngine') !== undefined) throw new Error('The fixture must exercise an isolated preset engine')
    if (ctx.agentPresets.serviceFor(agent, 'workflowEngine') === undefined)
      throw new Error('The actual Agent lacks its native preset engine')
  })
  ctx.on('tools/result', (exec) => {
    if (exec.name === 'working_directory' && exec.agent?.session.header.origin === 'subagent') {
      const parentId = exec.agent.session.header.parentSession
      const parent = ctx.agents.get(parentId)
      if (parent === undefined) throw new Error('Cancellation fixture lost its real parent Agent')
      parent.cancel({ kind: 'user' })
    }
  })
  ctx.effect(
    () => async () => {
      await writeFile(join(process.cwd(), '.dsh', 'atlas-workbench-report.json'), ctx.atlasWorkbench.exportBackup())
    },
    'atlas-workbench snapshot persisted-domain oracle',
  )
}
