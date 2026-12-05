/** 受控模型只替代外部接口，工具执行与状态治理均由真实 Host 持有。 */
export const inject = ['llm', 'loader']
/** @param {import('@deepseek-ai/cordis').Context} ctx - 隔离 SDK profile。 */
export async function apply(ctx) {
  const { LlmAdapter } = await ctx.loader.import('@deepseek-ai/dsh-llm')
  class Controlled extends LlmAdapter {
    calls = 0
    async resolveModel(provider, model) { return { provider, id: model, name: model } }
    async *stream(request) {
      const input = JSON.stringify(request.messages)
      let userIndex = -1
      for (let index = 0; index < request.messages.length; index++) if (request.messages[index].source?.kind === 'user') userIndex = index
      const user = request.messages[userIndex]
      const task = user?.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('') ?? ''
      const parse = message => {
        try { return JSON.parse(message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')) }
        catch { return null }
      }
      const results = request.messages.filter(message => message.role === 'tool').map(parse)
      const current = results.toReversed().map(value => value?.value?.entry ?? value?.value ?? (Array.isArray(value) ? value[0] : null))
        .find(value => typeof value?.id === 'string' && typeof value?.version === 'string')
      const currentTools = request.messages.slice(userIndex + 1).filter(message => message.role === 'tool').map(parse)
      let command
      if (task === '查看合成管理条目。') {
        if (currentTools.length === 0) command = { action: 'find', query: '合成管理条目' }
        else if (currentTools.length === 1 && current !== undefined) command = { action: 'read', id: current.id }
      } else if (currentTools.length === 0 && task === '记住，周报每周四提交。') {
        command = { action: 'teach', kind: 'fact', title: '周报安排', text: '周报每周四提交', scope: 'personal' }
      } else if (currentTools.length === 0 && task === '把周报更正为每周五提交。' && current !== undefined) {
        command = { action: 'correct', id: current.id, ifVersion: current.version, text: '周报每周五提交' }
      } else if (currentTools.length === 0 && ['忘掉合成管理条目。', '忘掉周报安排。'].includes(task) && current !== undefined) {
        command = { action: 'forget', id: current.id, ifVersion: current.version }
      } else if (currentTools.length === 0 && task === '记住，临时地址是合成位置。') {
        command = { action: 'teach', kind: 'fact', title: '临时地址', text: '合成位置', scope: 'personal' }
      }
      if (command !== undefined) {
        const id = 'governance-tool-' + ++this.calls; const args = JSON.stringify(command)
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id, name: 'atlas_memory', argumentsDelta: args }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'atlas_memory', arguments: args } }
        yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 8 } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }; return
      }
      const text = input.includes('ATLAS_METHOD_PREPARATION') ? JSON.stringify({
        kind: 'json', title: 'Classify network errors', purpose: 'Classify a network error and whether a retry is appropriate.',
        steps: ['Read the error code.', 'Return a label and retryable flag as JSON.'], boundaries: ['Only classify supplied text.'],
        task: 'Classify ETIMEDOUT. Return label and retryable fields.', expectedJson: '{"label":"network-timeout","retryable":true}',
      }) : input.includes('Independent task:') ? '{"retryable":true,"label":"network-timeout"}' : 'Atlas governance checked.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 8 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter(['atlas-controlled'], new Controlled())
}
