/** 用问题所问的值和正文词项共同核验自动采纳记忆的适用范围。 @module */
import { memoryInformationTerms } from './relevance.ts'
import type { MemoryEntry } from './types.ts'

const quantity = '[零〇一二两三四五六七八九十百千万半\\d]+'
const duration = new RegExp(quantity + /\s*个?\s*(?:秒钟?|分钟|小时|天|周|星期|月|年)/u.source + '|' +
  /\b(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|half)\s+/u.source +
  /(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)\b/u.source, 'iu')
const numericalValue = new RegExp(/\d|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/u.source + '|' +
  quantity + /\s*(?:个|张|份|次|本|人|度|米|克|升|元|秒|分|时|天|日|周|月|年)/u.source, 'iu')
const calendarDay = new RegExp(/(?:周|星期|礼拜)[一二三四五六日天]|\d{1,2}\s*月\s*\d{1,2}\s*[日号]/u.source + '|' +
  /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/u.source, 'iu')
const actor = new RegExp(/(?:负责人|管理员|责任人|签发人|设计者|由.{1,24}(?:负责|执行|保管|签发|批准))/u.source + '|' +
  /\b(?:in charge|responsible|assigned to|managed by|approved by|signed by|designed by)\b/u.source, 'iu')
const questionForms = [
  { form: /哪一?天|星期几|周几|礼拜几|\b(?:which|what) (?:day(?: of the week)?|weekday)\b/iu, evidence: calendarDay },
  { form: /多久|多长时间|多长的时间|\bhow long\b/iu, evidence: duration },
  { form: /多少|\bhow many\b/iu, evidence: numericalValue },
  { form: /\bwhen\b(?=.*\bday\b)/iu, evidence: calendarDay },
  { form: /(?:由)?谁|\bwho(?:m)?\b/iu, evidence: actor },
]
const grammar = new Set(['which', 'does', 'do', 'its', '请问', '请告诉', '会', '时', '里', '来', '得', '都要', '按'])
const self = new Set(['我的', '我把', '我将', '我想', '希望', 'my', 'me', 'i'])

function wording(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/以后/gu, '今后').replace(/\b(prefers?|preferences?)\b/gu, 'prefer')
    .replace(/\bkept by\b/gu, 'keep').replace(/\bkept\b/gu, 'keep')
}

function contentWords(value: string): string[] {
  return memoryInformationTerms(value).map(term => term === '使用' ? '用' :
    term.replace(/^(?:是|要|请|会|想|都|应)?(用|带|附)(?:上)?$/u, '$1'))
}

const locations = new RegExp([
  /(?:位于|(?:存放|保存|交接点|交班点|地点|位置|设|放)在|(?:地点|位置)(?:是|为))([^。，、！？\s]+)/u.source,
  /用([^。，、！？\s]+?(?:盘|柜|库|箱|架|袋))(?:保存|存放)/u.source,
  /\b(?:at|in|above|below|beneath|under|beside|inside|outside)\s+([^.,;!?\n]+)/u.source,
].join('|'), 'giu')
function answersWhere(text: string, query: string): boolean {
  const known = new Set(contentWords(query))
  return [...text.matchAll(locations)].some((match) => {
    const value = match[1] ?? match[2] ?? match[3]?.split(/\s+(?:is|are|was|were|has|have|every|on|for|during|and|but|until|from)\b/iu)[0]
    return value !== undefined && contentWords(value).some(word => !known.has(word))
  })
}

function equivalent(term: string, words: ReadonlySet<string>, text: string): boolean {
  if (words.has(term)) return true
  if (/^\p{Script=Han}{2,}$/u.test(term)) return text.includes(term)
  if (/^[a-z]{3,}$/u.test(term)) {
    const plural = /(?:s|x|z|ch|sh)$/u.test(term) ? term + 'es' : term + 's'
    const continuous = term.replace(/e$/u, '') + 'ing'
    return words.has(plural) || words.has(continuous) || term.endsWith('s') && words.has(term.slice(0, -1))
  }
  return false
}

/** 编译一次正文检查。日期、时长及责任人等问法要求相应值，同时保留对象及限定属性。
 * @param query 实际检索问题。
 * @returns 对已排名自动采纳正文执行的支持检查。
 */
export function answerQuerySupport(query: string): (entry: Pick<MemoryEntry, 'kind' | 'text'>) => boolean {
  let facet = wording(query)
    .replace(/^\s*我(?:上次|之前|先前|以前|曾经)?(?:说过|提过|说|提到)(?:的意思是)?[：:，,]?/u, '')
    .replace(/来着(?=[？?。!！\s]*$)/u, '')
    .replace(/\bdid i (?:say|mention|specify)\b/gu, ' ')
  const where = /在(?:哪(?:里|儿|个位置|个地方)?|什么地方)|什么地方|哪[里儿]|何处|\b(?:where|(?:in )?(?:what|which) position(?: relative to)?)\b/iu
  const asksWhere = where.test(facet)
  if (asksWhere) facet = facet.replace(where, word => word.startsWith('在') ? '在 ' : ' ')
  const required: RegExp[] = []
  for (const { form, evidence } of questionForms) {
    if (!form.test(facet)) continue
    required.push(evidence)
    facet = facet.replace(form, ' ')
  }
  const terms = contentWords(facet).filter(term => !grammar.has(term) &&
    !(required.includes(calendarDay) && ['定', '定在', 'at', 'set'].includes(term)) && !(asksWhere && ['on', '设在'].includes(term)))
  const retention = required.includes(duration) && /保存|留存|保留/u.test(facet)
  const choice = /(?:使用|用)(?:什么|哪个|哪种)\s*(\p{Script=Han}{1,12})[？?。]?$/u.exec(facet)?.[1]
  return (entry) => {
    if (asksWhere && !answersWhere(entry.text, query)) return false
    if (!required.every(pattern => pattern.test(entry.text))) return false
    const content = terms.filter(term => entry.kind !== 'profile' || !self.has(term))
    if (!content.some(term => !['用', '带', '附', 'prefer', 'use'].includes(term))) return false
    const text = wording(entry.text)
    const words = new Set(contentWords(text))
    return content.every(term => equivalent(term, words, text) ||
      retention && ['保存', '留存', '保留'].includes(term) && /保存|留存|保留/u.test(text) ||
      required.includes(calendarDay) && term === 'have' && words.has('has') ||
      entry.kind === 'profile' && term === 'want' && words.has('prefer') ||
      term === '用' && choice !== undefined && ['是', '为', '称作', '叫作'].some(copula => text.includes(choice + copula)))
  }
}
