/** 受控模型显式把入站持久图片交付为图片回复。 */
export const inject = ['llm', 'loader']
/** @param {import('@deepseek-ai/cordis').Context} ctx 隔离 profile。 */
export async function apply(ctx) {
  const { LlmAdapter } = await ctx.loader.import('@deepseek-ai/dsh-llm')
  class Controlled extends LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model, inputModalities: ['text', 'image'] } }
    async *stream(request) {
      const channel = request.messages.filter(message => message.source.kind === 'atlas-channel').at(-1)
      const text = channel === undefined ? 'Atlas Bot image initialized.' : 'Atlas image reply verified.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      if (channel !== undefined) {
        const image = channel.content.find(block => block.type === 'image')
        if (image === undefined) throw new Error('Controlled image reply requires a native image block')
        yield { type: 'block-start', index: 1, blockType: 'image' }
        yield { type: 'block-end', index: 1, block: image }
      }
      yield { type: 'usage', usage: { inputTokens: 14, outputTokens: 5 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.effect(() => ctx.llm.registerAdapter(['atlas-images-controlled'], new Controlled()))
}
