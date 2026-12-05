/** 按持久消息来源声明直接可见的用户输入呈现。 */
import { ConversationDefinitionRegistry } from './definition-registry.ts'

/** 来源注册随贡献者释放；内置 user 来源始终使用用户输入呈现。 */
export class UserMessageSourceRegistry extends ConversationDefinitionRegistry<true> {
  /**
   * 声明一个来源的正文、图片与引用使用用户输入呈现，不改变持久消息或执行权限。
   * @param kind 持久 user/message 的 source.kind；user 是保留的内置来源。
   * @returns 幂等释放函数；注册与释放均通知已有会话重建呈现。
   * @throws 类型为空、保留或重复时抛错，现有注册不变。
   */
  register(kind: string): () => void {
    if (kind.trim() === '' || kind === 'user') throw new Error('User message source kind must be nonempty and cannot be user')
    return this.registerDefinition(kind, true,
      `user message source "${kind}" is already registered`,
      `uiConversation.userSources.register(${JSON.stringify(kind)})`)
  }

  /**
   * 常数时间读取来源的用户输入呈现分类。
   * @param kind 持久消息来源类型。
   * @returns 内置 user 或当前已注册来源返回 true。
   */
  has(kind: string): boolean { return kind === 'user' || this.definitions.has(kind) }
}
