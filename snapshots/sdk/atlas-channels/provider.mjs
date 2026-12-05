/** 首次 authored recording 仅替换外部模型。 */
export const inject = ['llm', 'loader']
/** @param {import('@deepseek-ai/cordis').Context} ctx 隔离 profile。 */
export async function apply(ctx) {
  const { LlmAdapter } = await ctx.loader.import('@deepseek-ai/dsh-llm')
  class Controlled extends LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model } }
    async *stream(request) {
      const last = request.messages.filter(message => message.source.kind === 'user' || message.source.kind === 'atlas-channel').at(-1)
      const channelInputs = request.messages.filter(message => message.source.kind === 'atlas-channel')
      if (channelInputs.length === 1 && !request.messages.some(message => message.role === 'tool' && message.toolCallId === 'bot-question')) {
        const args = JSON.stringify({ questions: [{ id: 'format', question: 'Which report format?', options: [{ label: 'Summary' }, { label: 'Full report' }] }] })
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id: 'bot-question', name: 'ask_user_question', argumentsDelta: args }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'bot-question', name: 'ask_user_question', arguments: args } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      if (channelInputs.length === 2 && !request.messages.some(message => message.role === 'tool' && message.toolCallId === 'bot-permission')) {
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id: 'bot-permission', name: 'channel_permission_action', argumentsDelta: '{}' }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'bot-permission', name: 'channel_permission_action', arguments: '{}' } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      const text = channelInputs.length === 1 ? 'Which report format? Reply Summary or Full report.'
        : last?.source.kind === 'atlas-channel' ? 'Atlas channel reply verified.' : 'Atlas channel initialized.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: 14, outputTokens: 5 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter(['atlas-controlled'], new Controlled())
}
