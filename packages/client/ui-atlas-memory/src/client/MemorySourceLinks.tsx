/** 只展示有持久会话和消息身份的引文入口。 @module */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MemorySource } from '@deepseek-ai/dsh-atlas-memory/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import css from './MemoryPage.module.css'

/** 旧来源允许仅保存消息身份，新来源携带已知的持久序号。 */
export interface MemorySourceAddress {
  sessionId: SessionId
  messageId: MessageId
  seq?: SessionSeq
}

/** @param props 已保存的来源与当前宿主的导航操作。 @returns 去重后的会话引文入口。 */
export function MemorySourceLinks({ source, onOpen, t }: {
  source: MemorySource
  onOpen?: ((source: MemorySourceAddress) => void) | undefined
  t: TranslateNS<'atlas.memory'>
}) {
  if (onOpen === undefined) return null
  const addresses = new Map<string, MemorySourceAddress>()
  for (const ref of source.refs ?? []) {
    if (ref.kind === 'conversation') addresses.set(JSON.stringify([ref.sessionId, ref.messageId]), ref)
  }
  if (addresses.size === 0 && source.sessionId !== undefined && source.messageId !== undefined) {
    addresses.set(JSON.stringify([source.sessionId, source.messageId]), { sessionId: source.sessionId, messageId: source.messageId })
  }
  return addresses.size === 0 ? null : <div className={css.actions}>
    {[...addresses].map(([key, address], index) => <Button key={key} variant="outline" size="sm" onClick={() => { onOpen(address) }}>
      {addresses.size === 1 ? t('source.openMessage') : t('source.openMessageAt', { index: index + 1 })}
    </Button>)}
  </div>
}
