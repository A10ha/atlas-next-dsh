/** 中文分词与拉丁词项的相关性；容量上限不充当命中条件。 @module */
import type { MemoryEntry } from './types.ts'
const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })
const stop = new Set(['的', '了', '吗', '呢', '我', '你', '他', '它', '我们', '你们', '什么', '怎么', '如何', '这个', '那个',
  '现在', '一下', '请', '帮我', '是否', '有没有', '可以', '一下子', 'the', 'a', 'an', 'is', 'are', 'what', 'how', 'please', 'with', 'and', 'to', 'of',
  'for'])
const functionWords = new Set(['是', '在', '中', '前', '后', '与', '和', '及', '或', '对', '把', '被', '给', '由',
  '将', '应', '要', '能', '都', '也', '还', '就', '才', '所', '其', '有', '无', '为', '于', '向', '从', '到',
  '这', '那', '该', '各', '个', '项', '些', '种', '谁', '哪', '哪个', '哪些', '哪里', '何时', '怎样', '多少',
  '应该', '需要', '能否', '目前', '最新', '具体', '通常', '一般', '平时', '之后', '之前', '时候'])
function segmentedTerms(value: string): string[] {
  return [...segmenter.segment(value.normalize('NFKC').toLocaleLowerCase())].filter(part => part.isWordLike)
    .map(part => part.segment).filter(part => !stop.has(part))
}
/** 将查询转成中文词项与拉丁标识词，保留姓名所需的单字符。
 * @param value 查询或待索引原文。
 * @returns 去重、去停用词的规范词项。
 */
export function memoryTerms(value: string): string[] {
  return [...new Set(segmentedTerms(value))]
}
/** 提取正文支持判断的内容词，身份查找仍使用完整词项。
 * @param value 查询去除明确身份后的文本，或事实正文。
 * @returns 去除语言功能词后的词项，保留姓名、日期与代号。
 */
export function memoryInformationTerms(value: string): string[] {
  return memoryTerms(value).filter(term => !functionWords.has(term))
}
/** 为 SQLite unicode61 提供已分隔的中文词项。
 * @param value 待索引原文。
 * @returns 不含 FTS 查询语法的词项文本。
 */
export function memorySearchText(value: string): string { return segmentedTerms(value).join(' ') }

/** 生成只包含字面词项的 FTS OR 表达式。
 * @param value 用户检索词。
 * @returns 空查询为 null，其他输入不解释为 FTS 操作符。
 */
export function memoryFtsQuery(value: string): string | null {
  const words = [...new Set(memoryTerms(value))]
  return words.length === 0 ? null : words.map(word => `"${word.replaceAll('"', '""')}"`).join(' OR ')
}
/** 空查询不命中事实；查询词必须在当前标题或正文出现。
 * @param entry 当前有效知识。
 * @param query 当前问题或明确检索词。
 * @returns 去重词项命中数。
 */
export function memoryRelevance(entry: Pick<MemoryEntry, 'title' | 'text'>, query: string): number {
  const words = new Set(memoryTerms(query)); if (words.size === 0) return 0
  const haystack = (entry.title + '\n' + entry.text).normalize('NFKC').toLocaleLowerCase()
  return [...words].filter(word => haystack.includes(word)).length
}
