/** 只替代外部模型；方法生成、检查和持久化使用正式实现。 */
export const inject = ['llm', 'loader']
/** @param {import('@deepseek-ai/cordis').Context} ctx - 隔离 SDK profile。 */
export async function apply(ctx) {
  const { LlmAdapter } = await ctx.loader.import('@deepseek-ai/dsh-llm')
  class Controlled extends LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model } }
    async *stream(request) {
      const ownerIndex = request.messages.findLastIndex(message => message.source?.kind === 'user')
      const owner = request.messages[ownerIndex]?.content.filter(block => block.type === 'text').map(block => block.text).join('')
      if (owner === 'Remember the previous answer as a procedure for this project.' &&
        !request.messages.slice(ownerIndex + 1).some(message => message.role === 'tool')) {
        const id = 'remember-native-answer', args = '{"action":"remember-answer"}'
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id, name: 'atlas_memory', argumentsDelta: args }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'atlas_memory', arguments: args } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      const input = JSON.stringify(request.messages)
      const text = input.includes('ATLAS_METHOD_PREPARATION') ? JSON.stringify({
        kind: 'json', title: 'Classify network errors', purpose: 'Classify a network error and whether a retry is appropriate.',
        steps: ['Read the error code.', 'Return a label and retryable flag as JSON.'],
        boundaries: ['Only classify the supplied error; do not execute a command.'],
        task: 'Classify the error ETIMEDOUT. Return label and retryable fields.',
        expectedJson: '{"label":"network-timeout","retryable":true}',
      }) : input.includes('Independent task:') ? '{"retryable":true,"label":"network-timeout"}' :
        owner === 'Describe a synthetic procedure.' ? '**When** reviewing a report:\n1. Retain each source ID.\n2. Check each conclusion against its source.' : 'Atlas method checked.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 8 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter(['atlas-controlled'], new Controlled())
}
