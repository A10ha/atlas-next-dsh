/** 首次 recording 的唯一受控模型接口。 */
export const inject = ['llm', 'loader']
/** @param {import('@deepseek-ai/cordis').Context} ctx 隔离 SDK 上下文。 */
export async function apply(ctx) {
  const { LlmAdapter } = await ctx.loader.import('@deepseek-ai/dsh-llm')
  class Controlled extends LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model } }
    async *stream(request) {
      const generation = JSON.stringify(request.messages).includes('ATLAS_ROLE_GENERATION')
      const text = generation ? JSON.stringify({ name: 'Synthetic evidence analyst', description: 'Compare supplied evidence',
        prompt: 'SYNTHETIC_REVIEW: cite sources and never change files.', template: 'standard',
        capabilities: ['read', 'web'], skills: { mode: 'none', names: [] }, mcp: { mode: 'none', names: [] }, delegates: [] }) : 'Atlas role checked.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 4 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter(['atlas-controlled'], new Controlled())
}
