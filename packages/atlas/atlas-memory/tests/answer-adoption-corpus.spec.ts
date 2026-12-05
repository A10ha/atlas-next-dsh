/** 用冻结的真实模型输出经过正式服务核对自动采纳，不向模型提供参考答案。 */
import { readFileSync, writeFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { SessionId } from '@deepseek-ai/dsh-session'
import { boot, freshRoot, remember, run, unwrap } from './harness.ts'

const evidence = new URL('../../../../atlas/evidence/', import.meta.url)
const legacy = 'answer-adoption-20261110/'
const holdout = 'answer-paraphrases-20261110/sealed/'
const selection = process.env.ATLAS_ADOPTION_DATASET
describe.each(selection ? [selection] : [legacy, holdout])('%s', (dataset) => {
  const dir = new URL(dataset, evidence)
  const file = (name: string) => readFileSync(new URL(name, dir), 'utf8')
  const points = z.array(z.object({ text: z.string(), kind: z.string() }))
  const cases = z.array(z.object({ id: z.string(), source: z.string(), answer: z.string(), existing: z.array(z.string()) })).parse(JSON.parse(file('inputs.json')))
  const gold = z.record(z.string(), points).parse(JSON.parse(file('gold.json')))
  const predicted = new Map(file(process.env.ATLAS_ADOPTION_PREDICTIONS ?? 'predictions.jsonl').trim().split('\n').map((line) => {
    const row = z.object({ id: z.string(), raw: z.string(), review: z.string().nullable() }).parse(JSON.parse(line))
    return [row.id, row] as const
  }))

  const casesScored: { id: string; adopted: z.infer<typeof points> }[] = []
  let accepted = 0, correct = 0, unsupported = 0, candidateCount = 0

  it.each(cases)('replays owner evidence $id through the durable admission service', async (item) => {
    const { ctx, provider } = await boot(await freshRoot())
    const route = { provider: 'controlled', model: 'phase-two-replay' }

    const owner = await ctx.agents.create({ sessionId: SessionId(item.id), agentOptions: route })
    try {
      const scope = { kind: 'session' as const, key: owner.agent.id }
      for (const text of item.existing) await remember(ctx, text, { scope })
      const replay = predicted.get(item.id)!
      provider.normalOutput = item.answer
      provider.feedbackOutput = async () => replay.raw
      provider.feedbackReview = async () => replay.review ?? '{"approved":[]}'
      await run(owner.agent, item.source)
      await ctx.sessions.flush(owner.agent.session)
      const handle = await ctx.sessionPersistence.open(owner.agent.id, 'read')
      let events
      try { events = await handle.read() } finally { await handle.close() }
      const answer = events.events.findLast(event => event.type === 'assistant/message')
      if (answer?.type !== 'assistant/message') throw Error('缺失样本回答')
      unwrap(await ctx.atlasMemory.markAnswer({ sessionId: owner.agent.id, messageId: answer.data.message.id, action: 'positive', ifVersion: null }, route))
      const row = () => ctx.atlasMemory.catalog().answerFeedback?.find(mark => mark.sessionId === owner.agent.id)
      await expect.poll(() => row()?.state, { interval: 10 }).toMatch(/^(?:empty|ready|excluded)$/u)
      const state = ctx.atlasMemory.catalog()
      const result = row()!.entries.flatMap(link => state.entries.filter(entry => link.created && entry.id === link.id))
      const adopted = result.filter(entry => entry.status === 'confirmed').map(({ text, kind }) => ({ text, kind }))
      const expected = gold[item.id]!
      accepted += adopted.length
      correct += adopted.filter(p => expected.some(e => e.kind === p.kind && e.text === p.text)).length
      unsupported += Number(!expected.length && adopted.length > 0)
      candidateCount += result.filter(entry => entry.status === 'candidate').length
      casesScored.push({ id: item.id, adopted })
    } finally { await owner.dispose() }
  })

  afterAll(() => {
    expect(casesScored).toHaveLength(cases.length)
    expect(predicted.size).toBe(cases.length)
    const eligible = Object.values(gold).flat().length
    const result = { cases: cases.length, eligible, accepted, correct, unsupported,
      withheldCases: Object.values(gold).filter(p => !p.length).length,
      candidateCount, precision: correct / accepted, coverage: correct / eligible, casesScored }
    if (process.env.ATLAS_ADOPTION_SCORE && (selection || dataset === legacy)) writeFileSync(process.env.ATLAS_ADOPTION_SCORE, JSON.stringify(result, null, 2) + '\n')
    expect(result.precision).toBeGreaterThanOrEqual(0.95)
    expect(result.coverage).toBeGreaterThanOrEqual(0.8)
    expect(unsupported).toBe(0)
  })
})
