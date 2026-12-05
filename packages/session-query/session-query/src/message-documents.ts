/** 从原始用户和助手事件抽取聊天内容，保留被压缩遮蔽的原始消息。 */
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionMessageKind, SessionMessageSearchDocument } from './types.ts'

function isMarkdownFileTarget(target: string): boolean {
  const destination = target.split('#', 1)[0] ?? ''
  if (destination.includes('?')) return false
  let path: string
  try { path = decodeURIComponent(destination) }
  catch (_error) {
    // 畸形转义无法确定原生文件预览目标。
    return false
  }
  if (path === '' || /[\u0000-\u001f\u007f]/u.test(path)) return false
  if (/^(?:[\\/]|\.{1,2}[\\/]|[a-z]:[\\/]|file:\/\/)/iu.test(path)) return true
  if (URL.canParse(path)) return false
  return /[\\/]/u.test(path) || /^[^.\\/][^\\/]*\.[^.\\/]+$/u.test(path)
}

/**
 * 抽取真实聊天消息，不把内部替换、上下文和推理当作聊天正文。
 * @param sessionId 原始 Session 身份。
 * @param events 已经由原生 Session 校验的完整事件历史。
 * @returns 带精确 seq 和内容分类的原始消息文档。
 */
export function buildSessionMessageSearchDocuments(sessionId: SessionId, events: readonly SessionEvent[]): SessionMessageSearchDocument[] {
  const documents: SessionMessageSearchDocument[] = []
  for (const event of events) {
    if (event.type !== 'user/message' && event.type !== 'assistant/message') continue
    if (event.surfaceOp !== 'append') continue
    const message = event.type === 'user/message' ? event.data : event.data.message
    if (['compact-checkpoint'].includes(message.source.kind) || 'form' in message.source) continue
    const kinds = new Set<SessionMessageKind>()
    const parts: string[] = []
    for (const block of message.content) {
      switch (block.type) {
        case 'text':
          if (block.text.trim() !== '') { kinds.add('text'); parts.push(block.text) }
          if (/https?:\/\/[^\s<>]+/iu.test(block.text)) kinds.add('link')
          for (const match of block.text.matchAll(/(!?)\[[^\]]*\]\(<?([^\s)>]+)>?(?:\s+"[^"]*")?\)/gu)) {
            const target = match[2] ?? ''
            if (match[1] === '!') kinds.add('image')
            else if (isMarkdownFileTarget(target)) kinds.add('file')
          }
          break
        case 'image':
        case 'file':
          kinds.add(block.type)
          if (block.attachment.name) parts.push(block.attachment.name)
          break
        // 内容块可由插件扩展；没有明确聊天含义的块不进入搜索。
        default: break
      }
    }
    if (kinds.size === 0) continue
    documents.push({ sessionId, seq: event.seq, time: event.time,
      role: event.type === 'user/message' ? 'user' : 'assistant', kinds: [...kinds], text: parts.join('\n') })
  }
  return documents
}
