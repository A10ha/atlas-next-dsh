/** 首次 authored recording 的唯一受控外部接口。 */
export const inject = ['llm', 'loader']
/** @param {import('@deepseek-ai/cordis').Context} ctx - 隔离 profile。 */
export async function apply(ctx) {
  const { LlmAdapter } = await ctx.loader.import('@deepseek-ai/dsh-llm')
  class Controlled extends LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model } }
    async *stream(request) {
      let userIndex = -1
      for (let index = 0; index < request.messages.length; index++) if (request.messages[index].source?.kind === 'user') userIndex = index
      const task = request.messages[userIndex]?.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('') ?? ''
      let command
      if (!request.messages.slice(userIndex + 1).some(message => message.role === 'tool')) {
        if (task === '查看陈敏实体。') command = { action: 'entities', query: '陈敏', type: 'person' }
        if (task === '忘掉陈敏的关联知识。') command = { action: 'entity', command: { action: 'forget-related',
          id: 'atlas-entity-person', ifRevision: 1, memories: [
            { id: 'atlas-entity-project', version: 'atlas-entity-project-version' },
            { id: 'atlas-entity-availability', version: 'atlas-entity-availability-version' },
          ] } }
      }
      if (command !== undefined) {
        const id = task === '查看陈敏实体。' ? 'entity-find' : 'entity-forget'; const args = JSON.stringify(command)
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id, name: 'atlas_memory', argumentsDelta: args }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'atlas_memory', arguments: args } }
        yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 4 } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
      }
      const text = 'Atlas memory checked.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 4 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter(['atlas-controlled'], new Controlled())
}
