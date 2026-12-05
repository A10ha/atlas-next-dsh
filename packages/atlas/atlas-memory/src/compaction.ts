/** 复用原生摘要事务；可撤回的记忆快照不固化进摘要。 @module */
import BasicCompaction from '@deepseek-ai/dsh-compaction-basic'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Message, ToolSchema, ContentBlock, TokenUsage } from '@deepseek-ai/dsh-llm'
import type {} from './index.ts'

/** 只有摘要输入过滤不同，策略、定价、事务及生命周期继续由 DSH 持有。 */
export default class AtlasMemoryCompaction extends BasicCompaction {
  protected override summarize(
    input: { readonly tools?: readonly ToolSchema[]; readonly messages: readonly Message[] },
    agent: Agent,
    signal?: AbortSignal,
  ): Promise<{ summary: ContentBlock[]
    provider: string
    model: string
    maxTokens?: number
    usage?: TokenUsage } & ({ rawOutput: ContentBlock[]
      llmStreamCall: true } | { rawOutput?: ContentBlock[]
        llmStreamCall?: never })> {
    return super.summarize({ ...input, messages: input.messages.filter(message => message.source.kind !== 'atlas-memory') }, agent, signal)
  }
}
