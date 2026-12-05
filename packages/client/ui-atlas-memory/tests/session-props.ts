/** 领域组件测试未使用的原生会话能力，调用即失败。 @module */
import type { SessionStandardProps } from '@deepseek-ai/dsh-client-ui-slots'

function unused(): never { throw new Error('Unexpected session capability') }

/** 为不读取原生会话状态的组件提供完整静态类型。 */
export const sessionProps: Omit<SessionStandardProps, 'sessionId'> = {
  useSession: unused, useProjection: unused, useAccess: unused, useConversation: unused,
  useInput: unused, useChat: unused, useTrajectory: unused,
  inputActions: { insertQuote: unused, captureInsertion: unused, insertText: unused, setDraft: unused,
    persistDraft: unused, addAttachments: unused, removeAttachment: unused, pruneAttachments: unused, submit: unused },
}
