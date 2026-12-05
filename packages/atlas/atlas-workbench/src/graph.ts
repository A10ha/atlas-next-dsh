/** 校验历史工具流备份中的定义；不编译或执行。 @module */
import { z } from 'zod'
import type { FlowNode } from './types.ts'

const nodes: z.ZodType<FlowNode[]> = z.lazy(() =>
  z
    .array(
      z.discriminatedUnion('kind', [
        z.object({ id: z.string().min(1), kind: z.literal('task'), prompt: z.string().min(1).max(32000) }).strict(),
        z.object({ id: z.string().min(1), kind: z.literal('confirm'), reason: z.string().min(1).max(4000) }).strict(),
        z
          .object({
            id: z.string().min(1),
            kind: z.literal('loop'),
            times: z.number().int().min(1).max(100),
            body: nodes,
          })
          .strict(),
        z
          .object({
            id: z.string().min(1),
            kind: z.literal('branch'),
            contains: z.string().max(4000),
            yes: nodes,
            no: nodes,
          })
          .strict(),
        z.object({ id: z.string().min(1), kind: z.literal('call'), flowId: z.string().min(1) }).strict(),
      ]),
    )
    .max(100),
)

/**
 * 验证保存边界上的 JSON、节点身份和嵌套上限。
 * @param document - 外部传入的图 JSON。
 * @returns 已验证节点。
 */
export function parseGraph(document: string): FlowNode[] {
  if (Buffer.byteLength(document, 'utf8') > 128000) throw new Error('Flow document exceeds 128000 bytes')
  const value: unknown = JSON.parse(document)
  const ids = new Set<string>()
  let count = 0
  function bounds(raw: unknown, depth: number): void {
    if (!Array.isArray(raw) || depth > 12) throw new Error('Flow nesting exceeds 12 levels or is not an array')
    const items: readonly unknown[] = raw
    for (const node of items) {
      if (typeof node !== 'object' || node === null || !('id' in node) || typeof node.id !== 'string')
        throw new Error('Flow node requires an id')
      if (ids.has(node.id)) throw new Error('Flow node ids must be unique')
      ids.add(node.id)
      if (++count > 100) throw new Error('Flow exceeds 100 nodes')
      if ('body' in node) bounds(node.body, depth + 1)
      if ('yes' in node) bounds(node.yes, depth + 1)
      if ('no' in node) bounds(node.no, depth + 1)
    }
  }
  bounds(value, 0)
  return nodes.parse(value)
}
