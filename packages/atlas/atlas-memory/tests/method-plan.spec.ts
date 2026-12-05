/** JSON 检查比较实际结构，旧探针保持原有短语语义。 */
import { describe, expect, it } from 'vitest'
import { generatedMethodSchema, methodOutputMatches } from '../src/method-plan.ts'
describe('method result checks', () => {
  it('ignores object key ordering but rejects wrong values, extra fields, prose and invalid JSON', () => {
    expect(methodOutputMatches('{"b":2,"a":1}', '{"a":1,"b":2}', 'json')).toBe(true)
    for (const output of ['{"a":"1","b":2}', '{"a":1,"b":2,"c":3}', 'Result: {"a":1,"b":2}', 'invalid']) expect(methodOutputMatches(output, '{"a":1,"b":2}', 'json')).toBe(false)
    expect(methodOutputMatches('before VERIFIED after', 'VERIFIED')).toBe(true)
  })
  it('rejects a generated plan without a real JSON expectation or actionable steps', () => {
    const plan = { kind: 'json', title: 'Classify', purpose: 'Classify status', steps: ['Read input'], boundaries: [], task: 'Input 1', expectedJson: '{"ok":true}' }
    expect(generatedMethodSchema.safeParse(plan).success).toBe(true)
    expect(generatedMethodSchema.safeParse({ ...plan, expectedJson: 'not-json' }).success).toBe(false)
    expect(generatedMethodSchema.safeParse({ ...plan, steps: [] }).success).toBe(false)
    expect(generatedMethodSchema.safeParse({ ...plan, execute: 'shell' }).success).toBe(false)
  })
})
