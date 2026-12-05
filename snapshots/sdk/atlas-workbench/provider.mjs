/** 唯一受控外部边界：初次 author 的固定模型流。 */
export const inject = ['llm', 'loader']
/** @param {import('@deepseek-ai/cordis').Context} ctx - 隔离 SDK profile。 */
export async function apply(ctx) {
  const { LlmAdapter } = await ctx.loader.import('@deepseek-ai/dsh-llm')
  class Controlled extends LlmAdapter {
    turns = new Set()
    async resolveModel(provider, model) {
      return { provider, id: model, name: model }
    }
    async *stream(options) {
      let block = { type: 'text', text: 'yes: task completed' }
      if (options.sessionId === 'fixture-root-session') {
        const messages = options.messages.filter((message) => message.role === 'user')
        const text = JSON.stringify(messages)
        const flow = text.includes('Cancel synthetic workflow')
          ? 'atlas-synthetic-cancel'
          : text.includes('Reject synthetic workflow')
            ? 'atlas-synthetic-reject'
            : 'atlas-synthetic-success'
        if (!this.turns.has(flow)) {
          this.turns.add(flow)
          block = {
            type: 'tool-call',
            id: 'atlas-call-' + flow,
            name: 'workflow',
            arguments: JSON.stringify({
              meta: { name: flow, description: 'Controlled native workflow after ToolFlow retirement' },
              script: flow === 'atlas-synthetic-success'
                ? 'const results = []; for (let i=0;i<2;i++) results.push(await agent("SYNTHETIC_LOOP_TASK")); results.push(await agent("SYNTHETIC_NESTED_TASK")); return results'
                : flow === 'atlas-synthetic-reject'
                  ? 'throw new Error("SYNTHETIC_REJECT")'
                  : 'return await agent("SYNTHETIC_CANCEL_TASK")',
            }),
          }
        } else block = { type: 'text', text: 'Atlas workflow checked.' }
      } else if (JSON.stringify(options.messages).includes('SYNTHETIC_CANCEL_TASK')) {
        block = { type: 'tool-call', id: 'atlas-cancel-directory', name: 'working_directory', arguments: '{}' }
      }
      yield { type: 'block-start', index: 0, blockType: block.type }
      yield { type: 'block-end', index: 0, block }
      yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 6 } }
      yield { type: 'finish', reason: { kind: block.type === 'text' ? 'stop' : 'tool-calls' } }
    }
  }
  ctx.llm.registerAdapter(['atlas-controlled'], new Controlled())
}
