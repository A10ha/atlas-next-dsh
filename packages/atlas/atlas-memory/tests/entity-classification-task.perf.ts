/** 生产任务类在固定受控等待下的串行与有限并发诊断，不设 CI 性能门槛。 @module */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { EntityClassificationTask } from '../src/entity-classification-task.ts'
import type { AtlasEntityClassificationId, AtlasEntityId } from '../src/types.ts'

const count = 12
const delayMs = 20
const sampleCount = 5
const sampleSchema = z.object({ concurrency: z.number(), elapsedMs: z.number(), cpuMicros: z.number(), peakRssKiB: z.number(),
  rssBefore: z.number(), rssAfter: z.number(), heapBefore: z.number(), heapAfter: z.number(), done: z.number() }).strict()
type Sample = z.infer<typeof sampleSchema>

async function worker(concurrency: number): Promise<void> {
  const completed = Promise.withResolvers<undefined>()
  const task = new EntityClassificationTask(concurrency, {
    targets: scope => Array.from({ length: count }, (_, index) => ({
      id: brandString<AtlasEntityId>(`synthetic-${index}`), ifRevision: 1, scope,
    })),
    classify: async (_request, signal) => {
      await new Promise<void>((resolve) => { setTimeout(resolve, delayMs) })
      return signal.aborted ? { ok: false, code: 'cancelled' } : { ok: true, value: null }
    },
    apply: async () => ({ ok: true, value: true }),
    changed: () => { if (task.status()?.state === 'completed') completed.resolve(undefined) },
  })
  global.gc?.()
  const before = process.memoryUsage(); const cpu = process.cpuUsage(); const started = performance.now()
  const result = task.start({ id: brandString<AtlasEntityClassificationId>('synthetic-diagnostic'),
    scope: { kind: 'personal' }, provider: 'controlled' })
  if (!result.ok) throw new Error(result.code)
  await completed.promise
  const elapsedMs = performance.now() - started; const used = process.cpuUsage(cpu)
  await task.close(); global.gc?.()
  const after = process.memoryUsage()
  const sample: Sample = { concurrency, elapsedMs, cpuMicros: used.user + used.system, peakRssKiB: process.resourceUsage().maxRSS,
    rssBefore: before.rss, rssAfter: after.rss, heapBefore: before.heapUsed, heapAfter: after.heapUsed, done: task.status()?.done ?? 0 }
  if (sample.done !== count) throw new Error('诊断任务未完成全部合成对象')
  console.log(JSON.stringify(sample))
}

async function run(): Promise<void> {
  const execute = promisify(execFile)
  const samples: Sample[] = []
  for (let index = 0; index < sampleCount; index++) for (const concurrency of [1, 3]) {
    const { stdout } = await execute(process.execPath, ['--expose-gc', fileURLToPath(import.meta.url), '--worker', String(concurrency)],
      { timeout: 30000, maxBuffer: 65536 })
    samples.push(sampleSchema.parse(JSON.parse(stdout)))
  }
  const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!
  const summary = [1, 3].map((concurrency) => {
    const selected = samples.filter(sample => sample.concurrency === concurrency)
    return { concurrency, elapsedMedianMs: median(selected.map(sample => sample.elapsedMs)),
      cpuMedianMicros: median(selected.map(sample => sample.cpuMicros)), peakRssKiB: Math.max(...selected.map(sample => sample.peakRssKiB)),
      retainedHeapDeltaMedianBytes: median(selected.map(sample => sample.heapAfter - sample.heapBefore)),
      retainedRssDeltaMedianBytes: median(selected.map(sample => sample.rssAfter - sample.rssBefore)) }
  })
  console.log(JSON.stringify({ runtime: process.version, platform: process.platform,
    workload: { entities: count, controlledWaitPerEntityMs: delayMs, freshProcessesPerConcurrency: sampleCount },
    timing: 'Explicit task start through completed state; child process startup excluded',
    memory: 'Post-close reachable task state, explicit GC; peak RSS is whole fresh worker process',
    excluded: 'Real models, network, service/session setup, persistence, browser transport and paint',
    samples, summary, latencyRatio: summary[0]!.elapsedMedianMs / summary[1]!.elapsedMedianMs }, null, 2))
}

if (process.argv[2] === '--worker') {
  const concurrency = Number(process.argv[3])
  if (concurrency !== 1 && concurrency !== 3) throw new Error('诊断只接受串行或三个并发请求')
  await worker(concurrency)
} else await run()
