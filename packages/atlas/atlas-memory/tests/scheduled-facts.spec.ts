/** 局部条件证据必须覆盖每条相近原文，不能用同义班次或截短的周区间证明互斥。 */
import { expect, it } from 'vitest'
import { agreedSchedules, hasDistinctSchedule, hasScheduleGroup, scheduledAnswer } from '../src/scheduled-facts.ts'

it('keeps an ordinary appointment separate from rules for different schedules', () => {
  expect(hasScheduleGroup('陈敏本月周四下午可以沟通。')).toBe(false)
  expect(hasScheduleGroup('周三评审。')).toBe(false)
  expect(hasScheduleGroup('周末晚班从北门进入。')).toBe(true)
  expect(hasScheduleGroup('Workdays require a pass.')).toBe(true)
  expect(hasScheduleGroup('周五至周二按北门的安排交接。')).toBe(true)
  expect(hasScheduleGroup('每周三上午发放钥匙。')).toBe(true)
})

it('requires disjoint operative time ranges for every neighbor', async () => {
  const rule = 'The early shift on Monday through Friday picks up seals at reception.'
  expect(hasDistinctSchedule(rule, ['On Wednesday the early shift collects seals at the yard.'])).toBe(false)
  expect(hasDistinctSchedule('周五至周二交接时从西门入场。', ['周日交接统一走北门。'])).toBe(false)
  expect(hasDistinctSchedule('调休周末照常发放凭证。', ['工作日在南门领取凭证。'])).toBe(false)
  const a = '圭溪的通行证由上午班在正厅领取。', b = '圭溪的通行证由夜班在侧门领取。'
  const pair = { index: 0, decision: 'disjoint' }
  expect(await agreedSchedules(a, [b], async () => JSON.stringify({ pairs: [pair] }))).toBe(true)
  expect(await agreedSchedules(a, [b, '所有班次统一到西门。'], async () => JSON.stringify({ pairs: [pair, pair] }))).toBe(false)
  expect(await agreedSchedules(a, [b], async () => JSON.stringify({ pairs: [{ index: 0, decision: 'otherProject', proposalProject: '圭溪', existingProject: '侧门' }] }))).toBe(false)
  expect(await agreedSchedules(a, [b], async () => 'broken')).toBe(false)
})

it('requires both a named project in the question and a verbatim supported value', async () => {
  const entry = 'Junco Tor issues seals at the west desk on the night shift.'
  const query = 'Where does the night shift receive seals at Junco Tor?'
  const verify = (q: string, outputs: string[]) => scheduledAnswer(q, [entry], async () => outputs.shift() ?? null)
  const anchor = '{"anchor":"Junco Tor"}'
  const evidence = '{"index":0,"support":"issues seals at the west desk","value":"west desk"}'
  expect(await verify(query, [anchor, evidence, '{"project":"Junco Tor"}'])).toBe(0)
  expect(await verify('Where do they collect seals?', [anchor, evidence])).toBeUndefined()
  expect(await verify(query, [anchor, '{"index":0,"support":"west desk","value":"east desk"}'])).toBeUndefined()
  expect(await verify(query, [anchor, '{"index":1,"support":"west desk","value":"west desk"}'])).toBeUndefined()
})
