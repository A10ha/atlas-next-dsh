/** 回答收藏的稳定请求标识保证未知结果重试不重复创建素材。 @module */
import { useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Tooltip, IconStickyNoteOutlineRegular, IconCheckOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { NoteId } from '@deepseek-ai/dsh-atlas-workbench/types'
import type { CaptureState } from './capture-store.ts'
import type { CatalogState } from './Page.tsx'
import css from './Capture.module.css'

/** 收藏动作由注册作用域拥有，组件不读取全量聊天快照。 */
export interface AnswerCaptureInjected {
  readonly hooks: { readonly capture: HostObservable<CaptureState>; readonly catalog: HostObservable<CatalogState> }
  captureAnswer(sessionId: SessionId, messageId: MessageId, id: NoteId): Promise<boolean>
}

/** 将一条已保存回答带入素材编辑器。
 * @param props 原生消息身份、便签偏好和收藏操作。
 * @returns 回答旁的收藏入口。
 */
export function AnswerCapture({ sessionId, messageId, useCapture, useCatalog, captureAnswer, t }:
  PropsRuntime<'conversation.chat.assistant-actions'> &
  InjectFace<AnswerCaptureInjected> & PropsLocale<'atlas.workbench'>) {
  const enabled = useCapture(value => value.enabled && value.ready)
  const existing = useCatalog(value => value.catalog.notes.find(note =>
    note.source?.sessionId === sessionId && note.source.messageId === messageId))
  const [id] = useState(() => randomUUID() as NoteId)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  if (!enabled) return null
  const collected = existing !== undefined || saved
  return <Tooltip label={t(collected ? 'captureAnswerOpen' : 'captureAnswer')} portal>
    <button type="button" className={css.answerAction} aria-label={t(collected ? 'captureAnswerOpen' : 'captureAnswer')}
      disabled={busy} aria-busy={busy} onClick={() => {
        setBusy(true)
        void captureAnswer(sessionId, messageId, existing?.id ?? id).then((value) => { setSaved(value) }).finally(() => { setBusy(false) })
      }}>{collected ? <IconCheckOutlineRegular size={16} /> : <IconStickyNoteOutlineRegular size={16} />}</button>
  </Tooltip>
}
