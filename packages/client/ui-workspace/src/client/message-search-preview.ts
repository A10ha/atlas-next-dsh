/** 搜索摘要只投影简短正文，完整记录由原生会话展示。 */
import { extractMarkdownPlainText } from '@deepseek-ai/dsh-client-ui-primitives'

const PREVIEW_CHARACTERS = 80

/**
 * 清理 Markdown、路径和哈希，并围绕仍可见的关键词截取摘要。
 * @param source 原生查询返回的有界摘录，不修改其索引内容。
 * @param query 当前关键词。
 * @returns 最多 80 个正文字符及必要的省略号；没有正文时返回空串。
 */
export function messageSearchPreviewText(source: string, query: string): string {
  const plain = extractMarkdownPlainText(source.replace(/!?\[([^\]\n]+)\]\([^\)\n]*$/gu, '$1'))
    .replace(/<\/?[a-z][^>]*>/giu, ' ')
    .replace(/https?:\/\/[^\s<>"'，。；！？（）)]+/giu, url => URL.canParse(url) ? new URL(url).hostname : '')
    .replace(/(^|[\s…（(：:=，,；;])((?:file:\/\/\/?|[a-z]:[\\/]|~?[\\/]|\.{1,2}[\\/]|[\p{L}\p{N}_.-]+[\\/])[^\s<>"'，。；！？（）)]+)/giu,
      (_match, prefix: string, path: string) => prefix + (path.split(/[\\/]/).filter(Boolean).at(-1) ?? ''))
    .replace(/(?:\b(?:SHA-?(?:1|224|256|384|512)|MD5)\s*[:：=]?\s*)?\b(?:[a-f\d]{4,}(?:…|\.{3})[a-f\d]{4,}|[a-f\d]{16,})(?:\.[a-z\d]{1,8})?\b/giu, '…')
    .replace(/(^|\s)(?:#{1,6}|[-+*>]|\d+[.)])\s+/gu, '$1')
    .replace(/\*+|`+|~{2}|\|/gu, '')
    .replace(/\s+/gu, ' ').trim()
  if (plain === '…') return ''
  const characters = Array.from(plain)
  const match = query.trim() === '' ? -1 : plain.toLowerCase().indexOf(query.trim().toLowerCase())
  const start = characters.length <= PREVIEW_CHARACTERS || match < 0 ? 0
    : Math.max(0, Array.from(plain.slice(0, match)).length - 16)
  const excerpt = characters.slice(start, start + PREVIEW_CHARACTERS).join('').trim()
  return (start > 0 ? '…' : '') + excerpt + (start + PREVIEW_CHARACTERS < characters.length ? '…' : '')
}
