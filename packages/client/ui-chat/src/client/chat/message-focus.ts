/** 从原生 Chat 节点解析持久消息身份，不依赖已挂载正文。 */
import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatNodeStore } from '../contract/snapshot.ts'

/**
 * 查找一个持久用户或助手消息对应的原生节点。
 * @param nodes 当前已加载的 Chat 节点存储。
 * @param seq 持久消息事件序号；助手最终事件可以不同于流式锚点。
 * @returns 对应节点；历史尚未加载或节点不存在时缺省。
 */
export function findMessageNode(nodes: ChatNodeStore, seq: number): ChatNode | undefined {
  for (const value of nodes.values()) {
    const node = value as ChatNode
    if (messageEventSeq(node) === seq || (node.kind === 'assistant-step' && node.anchorSeq === seq)) return node
  }
  return undefined
}

/**
 * 读取消息的原始持久事件序号，排除轮次控制和工具节点。
 * @param node 原生 Chat 节点。
 * @returns 持久消息序号；非消息节点或尚未持久化的助手内容缺省。
 */
export function messageEventSeq(node: ChatNode): number | undefined {
  if (node.kind === 'assistant-step') return node.data.finalNode?.seq
  if (node.kind === 'user' || node.kind === 'steering' || node.kind === 'context' || node.kind === 'turn-trigger') return node.data.seq
  return undefined
}
