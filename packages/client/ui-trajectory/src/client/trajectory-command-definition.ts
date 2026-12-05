/** 原生命令在轨迹中的运行与完成记录。 @module */
import type { Context } from '@deepseek-ai/cordis'
import type { CommandNode, ConversationMatch, ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-commands/types'
import { trajectoryNode } from './trajectory-definition-common.ts'

function commandNode(match: ConversationMatch, previous?: CommandNode): CommandNode {
  const event = match.event
  if (event.type === 'command/run') {
    return { kind: 'command', seq: event.seq, time: event.time, commandId: event.data.commandId,
      name: event.data.name, args: event.data.args ?? null, outcome: null }
  }
  if (event.type !== 'command/done') throw new Error('trajectory command requires command/run or command/done')
  return { kind: 'command', seq: previous?.seq ?? event.seq, time: previous?.time ?? event.time,
    commandId: event.data.commandId, name: previous?.name ?? null, args: previous?.args ?? null,
    outcome: { kind: event.data.kind, ...event.data.text === undefined ? {} : { text: event.data.text } } }
}

const definition: ConversationNodeDefinition<CommandNode> = {
  kind: 'trajectory-command',
  target: 'trajectory',
  match: event => event.type === 'command/run' || event.type === 'command/done'
    ? { id: String(event.data.commandId), role: event.type === 'command/run' ? 'start' : 'update' }
    : null,
  start: (_context, match) => commandNode(match),
  update: (context, match) => commandNode(match, context.state),
  buildViewNode: (context) => {
    const match = context.matches.at(-1)
    const node = context.state ?? (match === undefined ? undefined : commandNode(match))
    return node === undefined ? null : trajectoryNode(context, node.seq, { kind: 'node', node })
  },
}

/** 注册独立的轨迹命令投影，保留窗口内可用的参数和结果。
 * @param ctx 拥有注册生命周期的客户端上下文。
 */
export function registerTrajectoryCommandDefinition(ctx: Context): void {
  ctx.uiConversation.events.register(definition)
}
