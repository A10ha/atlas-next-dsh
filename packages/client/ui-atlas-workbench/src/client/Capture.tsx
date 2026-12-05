/** 无遮罩的全局便签，不注册模态层或锁定页面焦点。 @module */
import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { Button, Tooltip, Toast, Menu, Modal, IconStickyNoteOutlineRegular, IconInfoOutlineRegular, IconCloseOutlineRegular,
  IconChevronDownOutlineRegular, IconEllipsisOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, PropsStore, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { createCaptureStore, CaptureGeometry } from './capture-store.ts'
import { captureGeometry } from './capture-geometry.ts'
import { MaterialDocument } from './MaterialDocument.tsx'
import type { CatalogState } from './Page.tsx'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import css from './Capture.module.css'

type Store = PropsStore<ReturnType<typeof createCaptureStore>>
type Copy = PropsLocale<'atlas.workbench'>
const arrowSteps: Partial<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10],
}
/** 便签持久化和冲突处理由注册拥有的控制器提供。 */
export interface CaptureInjected {
  /** 将已保存原文送到主窗口的范围确认表单。 @param source 原文与来源。 @returns 表单已打开。 */
  rememberSource?(this: void, source: { text: string; label: string }): Promise<void>
  readonly presentation?: 'overlay' | 'window' | 'external'
  /** 唤起原生窗口或当前 Web 便签。 */
  openCapture?(this: void): void
  /** 最小化原生便签窗口。 */
  minimizeWindow?(this: void): void
  readonly hooks: { readonly catalog: HostObservable<CatalogState> }
  /** 保存并冻结当前素材；未确认时不返回来源。 @returns 素材原文与版本说明。 */
  prepareMemory(this: void): Promise<{ text: string; label: string } | null>
  /** 保存或核对正文。 @returns 操作完成后的信号。 */
  saveCapture(this: void): Promise<void>
  /** 保存当前正文并开始新草稿。 @returns 操作完成后的信号。 */
  newCapture(this: void): Promise<void>
  /** 将冲突草稿保存为另一素材。 @returns 操作完成后的信号。 */
  saveCopy(this: void): Promise<void>
  /** 用已读取的素材版本替换冲突草稿。 */
  useSaved(this: void): void
  /** 用户确认后放弃已删除来源且无法安全另存的草稿。 */
  discardCapture(this: void): void
  /** 仅上传当前便签图片，正文插入后沿原保存流程落库。
   * @param file 用户粘贴或选择的图片。
   * @param signal 编辑器取消或关闭时中止认领。
   * @returns 已准入的原生图片引用。
   */
  uploadCaptureImage(this: void, file: File, signal: AbortSignal): Promise<ImageAttachmentRef>
}
/** 所有页面均可达的快速操作。 @param props 侧栏布局、草稿操作和文案。 @returns 按钮。 */
export function CaptureButton({ wide, useStore, actions, t, openCapture = actions.open }: PropsRuntime<'sidebar.footer.action'> & Store & Copy & Pick<CaptureInjected, 'openCapture'>) {
  const enabled = useStore(value => value.enabled && value.ready)
  if (!enabled) return null
  return <div className={css.captureDock} data-wide={wide}><Tooltip label={t('quickCapture')} disabled={wide} portal>
    <Button variant="outline" className={css.captureButton} aria-label={t('quickCapture')} onClick={openCapture}>
      <IconStickyNoteOutlineRegular size={18} />{wide && t('quickCapture')}
    </Button></Tooltip></div>
}
function visibleGeometry(value: CaptureGeometry | null): CaptureGeometry {
  const root = document.documentElement
  const clearance = Number.parseFloat(getComputedStyle(root).getPropertyValue('--dsh-frame-top-clearance'))
  const top = Number.isNaN(clearance) ? 0 : (root.hasAttribute('data-fullscreen') ? 0 : clearance) + 20
  return captureGeometry(value, window.innerWidth, window.innerHeight, top)
}
/** 保留正文与位置，自动保存期间仍可输入与操作其他页面。 @param props 共享草稿和持久化操作。 @returns 非模态便签。 */
export function CaptureOverlay({ useStore, useCatalog, useResource, actions, t, saveCapture, newCapture,
  saveCopy, useSaved, discardCapture, prepareMemory, uploadCaptureImage, renderFactorySlot,
  presentation = 'overlay', openCapture = actions.open, minimizeWindow, rememberSource }:
  Pick<PropsRuntime<'shell.overlay'>, 'useResource'> & Store & Copy & Partial<PropsRenderFactories> & InjectFace<CaptureInjected>) {
  const state = useStore(value => value)
  const note = useCatalog(value => value.catalog.notes.find(item => item.id === state.noteId) ?? null)
  const [remembering, setRemembering] = useState<{ text: string; label: string } | null>(null)
  const uploading = state.uploading
  const [more, setMore] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [restoreSize, setRestoreSize] = useState<CaptureGeometry | null>(null)
  const gesture = useRef<{ pointer: number; x: number; y: number; geometry: CaptureGeometry; resize: boolean } | null>(null)
  useEffect(() => {
    if (!state.open || presentation !== 'overlay') return
    const resize = () => { actions.move(visibleGeometry(state.geometry)) }
    window.addEventListener('resize', resize)
    return () => { window.removeEventListener('resize', resize) }
  }, [actions, state.open, state.geometry, presentation])
  const feedback = state.notice && (!state.open || state.minimized) ? <Toast text={t('captureFailed')}
    actions={[{ label: t('quickCapture'), onClick: openCapture }]} onDone={actions.dismiss} /> : null
  if (presentation === 'external') return feedback
  if ((!state.open || !state.enabled) && remembering === null) return feedback
  const noteGeometry = visibleGeometry(state.geometry)
  const geometry = remembering === null ? noteGeometry : visibleGeometry({ ...noteGeometry, height: Math.max(noteGeometry.height, 560) })
  const start = (event: ReactPointerEvent<HTMLButtonElement>, resize: boolean) => {
    if (event.button !== 0) return
    gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, geometry, resize }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = gesture.current
    if (start === null || start.pointer !== event.pointerId) return
    const dx = event.clientX - start.x; const dy = event.clientY - start.y
    actions.move(visibleGeometry(start.resize ?
      { ...start.geometry, width: start.geometry.width + dx, height: start.geometry.height + dy } :
      { ...start.geometry, x: start.geometry.x + dx, y: start.geometry.y + dy }))
  }
  const end = () => { gesture.current = null }
  const dragEvents = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const hasProblem = ['failed', 'unknown', 'conflict', 'source-missing'].includes(state.status)
  const remember = async (): Promise<void> => {
    const source = await prepareMemory()
    if (source !== null && source.text === state.text) {
      if (rememberSource !== undefined) await rememberSource(source)
      else setRemembering(source)
    }
  }
  return <><section className={css.note} role="region" aria-label={t('quickCapture')} hidden={!state.open || !state.enabled}
    data-native-window={presentation === 'window' || undefined}
    style={presentation === 'window' ? undefined : { left: geometry.x, top: geometry.y, width: geometry.width, height: state.minimized ? undefined : geometry.height }}
    onKeyDown={(event) => {
      if (event.defaultPrevented || event.nativeEvent.isComposing) return
      // oxlint-disable-next-line typescript/no-deprecated -- Safari 的输入法确认事件仍需检查 229，避免误保存。
      if (event.nativeEvent.keyCode === 229) return
      if (uploading) return
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void saveCapture() }
      if (event.key === 'Escape') { event.stopPropagation(); if (presentation === 'window') minimizeWindow?.(); else if (remembering !== null) actions.close(); else actions.minimize(); void saveCapture() }
    }}>
    {presentation !== 'window' && <header className={css.header}>
      <Tooltip label={t('captureMove')} portal><button type="button" className={css.handle} aria-label={t('captureMove')}
        onPointerDown={(event) => { start(event, false) }} {...dragEvents}
        onKeyDown={(event) => {
          const delta = arrowSteps[event.key]
          if (delta !== undefined) {
            event.preventDefault()
            actions.move(visibleGeometry({ ...geometry, x: geometry.x + delta[0], y: geometry.y + delta[1] }))
          }
        }}><IconStickyNoteOutlineRegular size={16} /><span>{t('quickCapture')}</span></button></Tooltip>
      <div className={css.controls}>
        {!state.minimized && <Button variant="ghost" size="sm" onClick={() => {
          if (restoreSize) { actions.move(visibleGeometry(restoreSize)); setRestoreSize(null) }
          else {
            setRestoreSize(geometry)
            actions.move(visibleGeometry({ x: 12, y: 12, width: window.innerWidth - 24, height: window.innerHeight - 24 }))
          }
        }}>{t(restoreSize ? 'captureRestoreSize' : 'captureExpand')}</Button>}
        {state.minimized ? <Button variant="ghost" aria-label={t('captureRestore')} onClick={actions.open}><IconChevronDownOutlineRegular className={css.restore} size={16} /></Button> :
          <Button variant="ghost" disabled={uploading} aria-label={t('captureMinimize')} onClick={() => { if (remembering !== null) actions.close(); else actions.minimize(); void saveCapture() }}><IconChevronDownOutlineRegular size={16} /></Button>}
        <Button variant="ghost" disabled={uploading} aria-label={t('close')} onClick={() => { actions.close(); void saveCapture() }}><IconCloseOutlineRegular size={16} /></Button>
      </div>
    </header>}
    {!state.minimized && <>
      {remembering === null ? <div className={css.document}><MaterialDocument key={state.generation} note={note} label={t('text')}
        value={state.text} imageOwner={state.noteId ?? undefined} onChange={actions.edit} focus={state.focus}
        onSave={() => { void saveCapture() }}
        uploadImage={uploadCaptureImage} onImageBusy={actions.images}
        useResource={useResource} t={t} /></div> :
        <div className={css.memoryForm}>{renderFactorySlot?.('atlas.memory.remember', { source: remembering, onClose: () => { setRemembering(null) } })}</div>}
      {hasProblem && <div className={css.problem} role="alert">
        <span>{t(state.status === 'conflict' ? 'captureConflict' : state.status === 'unknown' ? 'captureUnknown' : state.status === 'source-missing' ? 'materialSourceMissing' : 'captureFailed')}</span>
        <div className={css.problemActions}>{state.status === 'conflict' ? <>
          <Button disabled={uploading} onClick={() => { void saveCopy() }}>{t('captureSaveCopy')}</Button>
          {note !== null && <Button disabled={uploading} onClick={useSaved}>{t('captureUseSaved')}</Button>}
        </> : state.status === 'source-missing' ? <Button disabled={uploading} onClick={() => { setDiscarding(true) }}>{t('discard')}</Button> :
          <Button onClick={() => { void saveCapture() }}>{t('captureRetry')}</Button>}</div>
      </div>}
      <footer className={css.footer}>
        <span className={css.status} role="status">{!uploading && t(state.status === 'saved' ? 'captureMaterialSaved' : state.busy ? 'saving' : 'captureAutosave')}</span>
        <div className={css.controls}>
          <Tooltip label={t('captureHint')} openOnClick portal><Button variant="ghost" aria-label={t('captureHelp')}><IconInfoOutlineRegular size={16} /></Button></Tooltip>
          <Menu open={more} onClose={() => { setMore(false) }} portal align="end" autoFocus
            anchor={<Button variant="ghost" aria-label={t('more')} aria-haspopup="menu" aria-expanded={more} disabled={uploading} onClick={() => { setMore(!more) }}><IconEllipsisOutlineRegular size={16} /></Button>}
            items={[{ id: 'position', label: t('captureResetPosition') },
              ...(remembering === null && state.status === 'saved' ? [{ id: 'remember', label: t('rememberExcerpt') }] : [])]}
            onSelect={(id) => { setMore(false); if (id === 'remember') void remember(); else { actions.resetPosition(); setRestoreSize(null) } }} />
          <Button variant="outline" size="sm" disabled={uploading || state.busy || hasProblem || remembering !== null}
            onClick={() => { void newCapture() }}>{t('captureNew')}</Button>
        </div>
      </footer>
      {presentation !== 'window' && <button type="button" className={css.resize} aria-label={t('captureResize')} onPointerDown={(event) => { start(event, true) }} {...dragEvents}
        onKeyDown={(event) => {
          const delta = arrowSteps[event.key]
          if (delta !== undefined) {
            event.preventDefault()
            actions.move(visibleGeometry({ ...geometry, width: geometry.width + delta[0], height: geometry.height + delta[1] }))
          }
        }} />}
    </>}
  </section>{feedback}<Modal open={discarding} title={t('discardTitle')} description={t('discardHint')} closeLabel={t('close')}
    onClose={() => { setDiscarding(false) }} footer={<>
      <Button variant="outline" onClick={() => { setDiscarding(false) }}>{t('keepEditing')}</Button>
      <Button variant="primary" onClick={() => { discardCapture(); setDiscarding(false) }}>{t('discard')}</Button>
    </>} /></>
}
