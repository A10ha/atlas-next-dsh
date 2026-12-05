/** 在原版输入框下方提供可编辑的追问。 @module */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, IconCloseOutlineRegular, isBehindModal, observeComposition, ShortcutKeys } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-session-turn-outline/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import css from './FollowUp.module.css'

interface FollowUpInjected {
  generate(this: void, sessionId: SessionId, turn: number, signal: AbortSignal): Promise<string | undefined>
}

/** 避免过期建议覆盖已有草稿，采纳仅写入编辑器。
 * @param props 原版当前会话、可编辑输入、权限及生成动作。
 * @returns 与当前已完成轮次匹配时显示的追问及操作。
 */
export function FollowUp({ useSession, useAccess, useProjection, useInput, inputActions, sessionId, generate, t }:
  PropsRuntime<'conversation.composer.dock'> & InjectFace<FollowUpInjected> & PropsLocale<'atlas.agents'>) {
  const permitted = useAccess('session/prompt')
  const idle = useSession(session => !session.running && !session.removed && session.subagent === null &&
    session.pendingSubmissions.length === 0)
  const input = useInput(value => value)
  const turn = useProjection('turnOutline', (outline) => {
    const latest = outline?.at(-1)
    if (!latest?.prompt || !latest.response) return undefined
    return outline?.some(row => row.turn < latest.turn && row.prompt !== '' && row.response !== '') ? latest.turn : undefined
  })
  const [handled, setHandled] = useState<{ id: SessionId; turn: number }>()
  const [reading, setReading] = useState<{ id: SessionId; turn: number; text: string }>()
  const group = useRef<HTMLDivElement>(null)
  const ready = permitted && idle && input.phase === 'plain' && input.draft === '' && input.attachmentIds.length === 0 && input.queue.length === 0
    && turn !== undefined && !(handled?.id === sessionId && handled.turn === turn)
  useEffect(() => {
    if (!ready) return
    const request = new AbortController()
    void generate(sessionId, turn, request.signal).then((text) => {
      if (!request.signal.aborted && text) setReading({ id: sessionId, turn, text })
    }).catch((_error: unknown) => { /* 生成失败时编辑器继续可用。 */ })
    return () => { request.abort() }
  }, [ready, turn, sessionId, generate])
  const suggestion = ready && reading?.id === sessionId && reading.turn === turn ? reading : undefined
  const handle = useCallback((action: 'accept' | 'dismiss'): boolean => {
    if (suggestion === undefined) return false
    const span = inputActions.captureInsertion()
    if (span.draftRev !== input.draftRev || action === 'accept' && !inputActions.insertText(suggestion.text, span)) return false
    setHandled(suggestion)
    setReading(undefined)
    return true
  }, [input.draftRev, inputActions, suggestion])
  useEffect(() => {
    if (suggestion === undefined) return
    const composer = group.current?.closest('[data-composer-dock]')?.parentElement
    if (composer === undefined || composer === null) return
    const composition = observeComposition(composer.ownerDocument)
    const keydown = (event: KeyboardEvent): void => {
      const composing = composition.guards(event)
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || composing
        || (event.key !== 'Tab' && event.key !== 'Escape')) return
      const target = event.target
      const editor = target instanceof Element ? target.closest('[data-composer-input][contenteditable="true"]') : null
      if (editor === null || editor.closest('[data-composer-card]')?.parentElement !== composer
        || editor.hasAttribute('data-composer-composing') || editor.getAttribute('aria-disabled') === 'true'
        || isBehindModal(composer)) return
      if (handle(event.key === 'Tab' ? 'accept' : 'dismiss')) event.preventDefault()
    }
    // 原版编辑器和弹出菜单先处理按键，建议只接手仍可用的键位。
    composer.addEventListener('keydown', keydown)
    return () => {
      composer.removeEventListener('keydown', keydown)
      composition.dispose()
    }
  }, [handle, suggestion])
  if (suggestion === undefined) return null
  return <div ref={group} className={css.suggestion} role="group" aria-label={t('followUpTitle')}>
    <span>{suggestion.text}</span>
    <Button size="sm" variant="ghost" aria-keyshortcuts="Tab" onClick={() => { handle('accept') }}>
      {t('followUpAccept')} <span aria-hidden="true"><ShortcutKeys keys={['Tab']} /></span>
    </Button>
    <Button size="sm" variant="ghost" aria-label={t('followUpDismiss')} aria-keyshortcuts="Escape" onClick={() => { handle('dismiss') }}><IconCloseOutlineRegular size={14} /></Button>
  </div>
}
