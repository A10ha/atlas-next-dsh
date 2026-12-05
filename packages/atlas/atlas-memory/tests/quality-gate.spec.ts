/** 冻结合成语料的质量反例；固定二维向量只控制语义输入，不代表真实模型质量。 */
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { afterEach, expect, it } from 'vitest'
import { MemoryRetrieval } from '../src/retrieval.ts'
import { snapshotSchema } from '../src/schema.ts'
import { isActiveMemory } from '../src/entry-state.ts'
import type { MemoryEntry } from '../src/types.ts'

const fixture = z.object({ snapshot: snapshotSchema, questions: z.array(z.object({
  id: z.string(), query: z.string(), gold: z.array(z.string()),
})) }).parse(JSON.parse(readFileSync(new URL('../../../../atlas/evidence/memory-hardening-20261108/frozen-corpus.json',
  import.meta.url), 'utf8')))
const eligible = fixture.snapshot.entries.filter(entry => entry.scope.kind === 'personal' && isActiveMemory(entry))
const retrievals: MemoryRetrieval[] = []
afterEach(async () => { await Promise.all(retrievals.splice(0).map(value => value.close())) })

function query(id: string): { query: string; gold: string[] } {
  const value = fixture.questions.find(question => question.id === id)
  if (value === undefined) throw new Error(`Missing frozen synthetic question: ${id}`)
  return value
}
function retrieval(cosines?: ReadonlyMap<string, number>): MemoryRetrieval {
  const rank = (entries: readonly MemoryEntry[]) => entries.map((entry) => {
    const cosine = cosines?.get(entry.id) ?? 0
    const vector = [cosine, Math.sqrt(1 - cosine ** 2)]
    return { id: entry.id, score: vector[0] ?? 0 }
  }).filter(row => row.score >= 0.35).toSorted((a, b) => b.score - a.score)
  const value = new MemoryRetrieval({ path: ':memory:', current: () => fixture.snapshot,
    limits: { candidateLimit: 128, expansionLimit: 32, rrfK: 60, minLexicalCoverage: 0.5,
      minSemanticSimilarity: 0.6, minSemanticSeparation: 0.1, semanticScoreWindow: 0.05 },
    ...cosines === undefined ? {} : { semantic: async (entries: readonly MemoryEntry[]) => ({ hits: rank(entries),
      covered: entries.length, total: entries.length, state: 'complete' as const }) } })
  retrievals.push(value); return value
}
async function found(value: MemoryRetrieval, id: string): Promise<string[]> {
  const result = await value.query({ query: query(id).query, purpose: 'recall', eligible }, new AbortController().signal)
  return result.candidates.slice(0, 5).map(candidate => candidate.id)
}

it('rejects an unfamiliar natural topic even when lexical function words occur in saved records', async () => {
  expect(await found(retrieval(), 'absent-natural-5')).toEqual([])
})

it('rejects weak semantic neighbors without a topical lexical or entity match', async () => {
  expect(await found(retrieval(new Map([['multi-owner-6', 0.38], ['alias-6', 0.37]])), 'absent-natural-0')).toEqual([])
})

it('does not substitute known entity identity for evidence of an unrecorded attribute', async () => {
  expect(await found(retrieval(), 'absent-property-0')).toEqual([])
})

it('retains a supported synonym paraphrase without an exact entity mention', async () => {
  const question = query('paraphrase-0-a')
  expect(await found(retrieval(new Map([['paraphrase-0', 0.88]])), 'paraphrase-0-a')).toEqual(expect.arrayContaining(question.gold))
})

it('retains both explicitly linked evidence records for a project scheduling question', async () => {
  const question = query('multi-0-a')
  expect(await found(retrieval(new Map([['multi-owner-0', 0.92], ['multi-time-0', 0.65]])), 'multi-0-a'))
    .toEqual(expect.arrayContaining(question.gold))
})
