/** 明确时点读取使用与编辑器一致的本地日界线。 @module */
import { z } from 'zod'
import type { MemoryTimeQuery } from './types.ts'

const date = z.iso.date()
/** 对话中使用的日历时间字段。 */
export const memoryCalendarFields = { asOf: date.optional(), until: date.optional(), knownAt: date.optional(), compareAt: date.optional() }

/** 对比在现有时间查询上添加第二个有效时点。 */
export type MemoryTimeSelection = MemoryTimeQuery & { compareAt?: number | undefined }

/** 可序列化并能无损转换为日期的毫秒时刻。 */
export const memoryInstantSchema = z.number().int().min(-8640000000000000).max(8640000000000000)

/** 图谱与列表共用的时间查询字段。 */
export const memoryTimeFields = { asOf: memoryInstantSchema.optional(), until: memoryInstantSchema.optional(),
  knownAt: memoryInstantSchema.optional() }

/** 有结束时刻的区间必须有严格在先的起始时刻。
 * @param query 已通过数字校验的字段。
 * @returns 时段存在时必须有严格递增的端点。
 */
export function validMemoryTimeQuery(query: MemoryTimeQuery): boolean {
  return query.until === undefined || query.asOf !== undefined && query.asOf < query.until
}

/** 将明确日期转换为该日开始时刻。
 * @param value ISO 日历日期，按 Host 所在时区计算。
 * @returns 该日零点，非法日期返回 undefined。
 */
export function memoryDateStart(value: string): number | undefined {
  return date.safeParse(value).success ? Date.parse(`${value}T00:00:00`) : undefined
}

/** 从聊天中识别唯一的明确历史日期。
 * @param query 用户当前提问。
 * @returns 有明确时点语义的日期零点，否则交给普通查询或显式工具查询。
 */
export function memoryQueryTime(query: string): number | undefined {
  const dates = [...new Set(query.match(/\b\d{4}-\d{2}-\d{2}\b/g))]
  const day = dates[0]
  return dates.length === 1 && day !== undefined &&
    /截至|截止|当时|当天|那天|曾|历史|\b(?:as of|back on)\b/iu.test(query) ? memoryDateStart(day) : undefined
}

/** 将日历日期选择绑定到同一时区，并校验比较模式。
 * @param dates 聊天工具或明确日期句式提供的选择。
 * @returns 可以直接使用的时间筛选。
 */
export function memoryCalendarSelection(dates: {
  asOf?: string | undefined
  until?: string | undefined
  knownAt?: string | undefined
  compareAt?: string | undefined
}): MemoryTimeSelection | undefined {
  const parse = (value: string | undefined) => value === undefined ? undefined : memoryDateStart(value)
  const times = { asOf: parse(dates.asOf), until: parse(dates.until), knownAt: parse(dates.knownAt), compareAt: parse(dates.compareAt) }
  if (Object.entries(dates).some(([key, value]) => value !== undefined && Reflect.get(times, key) === undefined) ||
    !validMemoryTimeQuery(times) || times.compareAt !== undefined &&
    (times.asOf === undefined || times.compareAt === times.asOf || times.until !== undefined)) return undefined
  return times
}

/** 从显式历史问句或本轮历史检索请求解析日期。
 * @param query 当前用户问题，或工具日志中的查询。
 * @returns 有完整时间语义时返回选择，日期比较未说明时交给工具。
 */
export function memoryHistorySelection(query: string): MemoryTimeSelection | undefined {
  const structured = /^Atlas dates ([^\n]+)\n/u.exec(query)?.[1]
  if (structured !== undefined) {
    const parsed = z.object(memoryCalendarFields).strict().safeParse(Object.fromEntries(new URLSearchParams(structured)))
    return parsed.success ? memoryCalendarSelection(parsed.data) : undefined
  }
  const knownAt = /(?:截至|截止)\s*(\d{4}-\d{2}-\d{2})\s*(?:前?已知|系统.{0,4}知道)|(?:已知于|known (?:as of|by))\s*(\d{4}-\d{2}-\d{2})/iu.exec(query)
  const known = knownAt?.[1] ?? knownAt?.[2]
  const wording = known === undefined || knownAt === null ? query : query.replace(knownAt[0], '')
  const dates = [...new Set(wording.match(/\b\d{4}-\d{2}-\d{2}\b/g))]
  if (dates.length === 2 && /对比|比较|\bcompare\b/iu.test(query)) {
    return memoryCalendarSelection({ asOf: dates[0], compareAt: dates[1], knownAt: known })
  }
  if (dates.length === 2 && /期间|之间|到|至|\b(?:between|through|until)\b/iu.test(query)) {
    return memoryCalendarSelection({ asOf: dates[0], until: dates[1], knownAt: known })
  }
  return known === undefined ? undefined : memoryCalendarSelection({ asOf: dates[0], knownAt: known })
}
