/** 方法配置的模型输出与确定性 JSON 样例检查。 @module */
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'

const text = z.string().trim().min(1).max(32000)
/** 样例的标准答案必须能够按 JSON 值比较。 */
export const expectedJsonSchema = text.refine((value) => {
  try { JSON.parse(value); return true } catch (_error) { return false }
})
/** 模型只生成方法与独立样例，不拥有提交或执行权限。 */
export const generatedMethodSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('json'), title: text.max(240), purpose: text,
    steps: z.array(text).min(1).max(12), boundaries: z.array(text).max(12), task: text,
    expectedJson: expectedJsonSchema }).strict(),
  z.object({ kind: z.literal('unsupported'), reason: text }).strict(),
])
/** 以 JSON 值比较实际结果，旧记录仍使用原有短语检查。
 * @param output 实际模型输出。
 * @param expected 用户可见的期望或旧短语。
 * @param format 新检查格式，缺省为旧格式。
 * @returns 本次样例是否满足确定性检查。
 */
export function methodOutputMatches(output: string, expected: string, format?: 'json'): boolean {
  if (format !== 'json') return output.includes(expected)
  try { return isDeepStrictEqual(JSON.parse(output), JSON.parse(expected)) }
  catch (_error) { return false }
}
