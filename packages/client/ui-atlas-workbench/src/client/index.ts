/** Atlas 工作台的标准插槽、本地化和 Remote 装配。 @module */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-atlas-workbench/remote'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-atlas-memory/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import { captureCommand } from './capture-command.ts'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { MaterialSource, NoteId } from '@deepseek-ai/dsh-atlas-workbench/types'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import { createCaptureStore } from './capture-store.ts'
import { CaptureController } from './capture-controller.ts'
import { CapturePreference } from './CapturePreference.tsx'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { CaptureButton, CaptureOverlay } from './Capture.tsx'
import { WorkbenchPage } from './Page.tsx'
import type { CatalogState, WorkbenchInjected } from './Page.tsx'
import { en, zh } from './locales.ts'
import type { WorkbenchKey } from './locales.ts'
import { MaterialNotice } from './Feedback.tsx'
import type { MaterialFeedback } from './Feedback.tsx'
import { AnswerCapture } from './AnswerCapture.tsx'
import type { AnswerCaptureInjected } from './AnswerCapture.tsx'
import { materialImagesProvider } from './material-images.ts'
import { encodeNoteImage } from './image-upload.ts'
import { MaterialEditorController } from './material-editor.ts'
import type { DesktopCaptureApi } from '../types.ts'
import type { DesktopCaptureRequest, DesktopCaptureResult } from '../types.ts'
import { NativeRemember } from './NativeRemember.tsx'
import { assertNever } from '@deepseek-ai/dsh-util-values'

const NS = 'atlas.workbench'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'atlas.workbench': WorkbenchKey
  }
}

/** 插槽、受鉴权 Remote 与会话导航。 */
export const inject = ['slots', 'locale', 'remote', 'remote.atlasWorkbench', 'shortcuts', 'configForms', 'resources', 'uiWorkspace']

function unwrap<T>(result: RemoteResult<T>): T {
  if (!result.ok) throw new Error('Atlas workbench operation failed')
  return result.value
}

/**
 * 注册工作台，并将启动和断线刷新绑定到插件生命周期。
 * @param ctx - 客户端服务。
 * @param options - 独立插件集装配的原版消息定位。
 */
export function apply(ctx: Context, options?: {
  focusSource(source: MaterialSource, seq: SessionSeq, signal: AbortSignal): Promise<void>
}): void {
  const nativeCapture = (window as Window & { dshDesktop?: { capture?: DesktopCaptureApi } }).dshDesktop?.capture
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'atlas-workbench: dictionaries')
  ctx.effect(() => ctx.resources.register(materialImagesProvider(ctx.remote.atlasWorkbench)), 'atlas-workbench: material images')
  const state = createSnapshotStore<CatalogState>({ catalog: { notes: [], flows: [], runs: [] }, state: 'loading' })
  const notice = createSnapshotStore<MaterialFeedback>({ kind: null, sequence: 0 })
  const rememberSource = createSnapshotStore<{ text: string; label: string } | null>(null)
  let changes: BroadcastChannel | undefined
  let alive = true
  let read = 0
  const imageLifetime = new AbortController()
  const imageWork = new Set<Promise<ImageAttachmentRef>>()
  let sourceNavigation: AbortController | undefined
  const refresh = async (): Promise<void> => {
    const ticket = ++read
    try {
      const catalog = unwrap(await ctx.remote.atlasWorkbench.catalog())
      if (alive && ticket === read) state.set({ catalog, state: 'ready' })
    } catch (_error: unknown) {
      if (alive && ticket === read) state.set({ ...state.getSnapshot(), state: 'error' })
    }
  }
  ctx.effect(() => {
    void refresh()
    return async () => {
      alive = false
      read++
      sourceNavigation?.abort()
      imageLifetime.abort()
      await Promise.allSettled([...imageWork])
    }
  }, 'atlas-workbench: catalog lifetime')
  ctx.on('connection/reset', () => {
    void refresh()
  })
  if (nativeCapture !== undefined) ctx.effect(() => {
    const channel = new BroadcastChannel('dsh-atlas-workbench')
    changes = channel
    channel.onmessage = () => { void refresh() }
    return () => { changes = undefined; channel.close() }
  }, 'atlas-workbench: desktop window refresh')
  const mutate = async <T>(action: () => Promise<RemoteResult<T>>): Promise<T> => {
    const value = unwrap(await action())
    await refresh()
    changes?.postMessage('changed')
    return value
  }
  const readNote = async (id: NoteId) => {
    const catalog = unwrap(await ctx.remote.atlasWorkbench.catalog())
    await refresh()
    return catalog.notes.find(note => note.id === id)
  }
  const editor = new MaterialEditorController({
    write: request => mutate(() => ctx.remote.atlasWorkbench.saveNote(request)),
    read: readNote,
  })
  ctx.effect(() => () => editor.dispose(), 'atlas-workbench: manual editor lifetime')
  const actions: WorkbenchInjected = {
    hooks: { catalog: state, editor: editor.store },
    refresh,
    saveNote: request => mutate(() => ctx.remote.atlasWorkbench.saveNote(request)),
    openEditor: (note) => { editor.open(note) },
    updateEditor: (initial, changes) => { editor.update(initial, changes) },
    saveEditor: initial => editor.save(initial),
    copyEditor: () => editor.copy(),
    useSavedEditor: () => { editor.useSaved() },
    closeEditor: () => { editor.discard() },
    deleteNote: async (note) => {
      await mutate(() => ctx.remote.atlasWorkbench.deleteNote({ id: note.id, ifVersion: note.version }))
    },
    notify: (kind) => { notice.set({ kind, sequence: notice.getSnapshot().sequence + 1 }) },
    openSource: async (source) => {
      if (options?.focusSource === undefined) {
        ctx.uiWorkspace.openSession(source.sessionId)
        return
      }
      sourceNavigation?.abort()
      const navigation = new AbortController()
      sourceNavigation = navigation
      const { signal } = navigation
      try {
        const seq = unwrap(await ctx.remote.atlasWorkbench.sourceAnswerSeq(source.sessionId, source.messageId, signal))
        signal.throwIfAborted()
        await options.focusSource(source, seq, signal)
      } catch (error: unknown) {
        if (!signal.aborted) {
          ctx.logger.debug('atlas-workbench: could not open source answer', error)
          notice.set({ kind: 'sourceUnavailable', sequence: notice.getSnapshot().sequence + 1 })
        }
      } finally {
        if (sourceNavigation === navigation) sourceNavigation = undefined
      }
    },
    uploadImage: (id, file, signal) => {
      const lifetime = AbortSignal.any([signal, imageLifetime.signal])
      const task = (async () => {
        const input = await encodeNoteImage(file, lifetime)
        lifetime.throwIfAborted()
        return unwrap(await ctx.remote.atlasWorkbench.uploadImage(id, input, lifetime))
      })()
      imageWork.add(task)
      void task.finally(() => imageWork.delete(task)).catch((_error: unknown) => { /* 编辑器报告上传失败，插件释放等待同一任务。 */ })
      return task
    },
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'atlas-material-feedback', locale: NS,
    inject: () => ({ hooks: { notice }, dismiss: (sequence: number) => {
      if (notice.getSnapshot().sequence === sequence) notice.set({ kind: null, sequence })
    } }) }, MaterialNotice))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'atlas-native-remember', locale: NS,
    inject: () => ({ hooks: { source: rememberSource }, close: () => { rememberSource.set(null) } }) }, NativeRemember))
  ctx.slots.inject('shell.overlay', () => {
    const handle = createCaptureStore()
    const instance = handle.create()
    const store: typeof handle = { ...handle, create: () => instance }
    const preferences = ctx.configForms.get<{ captureEnabled: boolean; captureSaveDelayMs: number }>('atlas-workbench')
    const capture = new CaptureController(instance, {
      write: actions.saveNote,
      read: readNote,
      id: () => randomUUID() as NoteId,
      delay: () => {
        const value = preferences.getSnapshot().value
        if (value === undefined) throw new Error('Capture settings unavailable')
        return value.captureSaveDelayMs
      },
    })
    const captureFailed = (): void => { if (alive) instance.actions.progress('failed', false) }
    const openCapture = (): void => {
      if (nativeCapture !== undefined) void nativeCapture.open().catch(captureFailed)
      else instance.actions.open()
    }
    const receiveRequest = async (request: DesktopCaptureRequest): Promise<DesktopCaptureResult> => {
      switch (request.kind) {
        case 'boot': {
          const value = preferences.getSnapshot().value
          if (value === undefined) throw new Error('Capture settings unavailable')
          return { boot: { locale: document.documentElement.lang.startsWith('zh') ? 'zh' : 'en',
            enabled: value.captureEnabled, delay: value.captureSaveDelayMs } }
        }
        case 'write': return { note: await actions.saveNote(request.note) }
        case 'read': {
          const note = await readNote(request.id)
          return note === undefined ? {} : { note }
        }
        case 'upload': return { image: unwrap(await ctx.remote.atlasWorkbench.uploadImage(request.id, request.image, imageLifetime.signal)) }
        case 'preview': return { preview: unwrap(await ctx.remote.atlasWorkbench.imagePreview(request.id, request.attachmentId, imageLifetime.signal)) }
        case 'remember': rememberSource.set(request.source); return {}
        default: return assertNever(request)
      }
    }
    let offCapture: (() => void) | undefined
    const syncPreferences = () => {
      const settings = preferences.getSnapshot()
      const current = instance.getSnapshot()
      const enabled = settings.value?.captureEnabled ?? current.enabled
      instance.actions.preferences(enabled, settings.status === 'ready', settings.writable)
      if (nativeCapture !== undefined && settings.status === 'ready' && offCapture === undefined) {
        offCapture = nativeCapture.onRequest(receiveRequest)
      }
      if (settings.value !== undefined) changes?.postMessage({ kind: 'preferences', enabled, delay: settings.value.captureSaveDelayMs })
    }
    syncPreferences()
    const offPreferences = preferences.subscribe(syncPreferences)
    const setEnabled = async (enabled: boolean): Promise<void> => {
      const previous = instance.getSnapshot()
      if (!enabled) {
        if (!await capture.save() || !capture.isSaved()) throw new Error('Capture draft not saved')
        instance.actions.preferences(false, previous.ready, previous.writable)
      }
      try {
        if (!await preferences.set('captureEnabled', enabled)) throw new Error('Capture preference rejected')
        syncPreferences()
      } catch (error: unknown) {
        syncPreferences()
        if (previous.open) instance.actions.open()
        throw error
      }
    }
    const injected = {
      presentation: nativeCapture === undefined ? 'overlay' as const : 'external' as const,
      openCapture,
      minimizeWindow: () => { if (nativeCapture?.isWindow) void nativeCapture.minimize().catch(captureFailed) },
      hooks: { catalog: state },
      prepareMemory: async () => {
        const note = await capture.savedNote()
        return note === undefined ? null : { text: note.text,
          label: `${note.title} · ${ctx.locale.bind(NS)('revision', { version: note.version })} · ${note.id}` }
      },
      saveCapture: async () => { await capture.save() },
      newCapture: async () => { await capture.newNote() },
      saveCopy: async () => { await capture.saveCopy() },
      useSaved: () => { capture.useSaved() },
      discardCapture: () => { capture.discardMissing() },
      uploadCaptureImage: (file: File, signal: AbortSignal) => actions.uploadImage(capture.imageTarget(), file, signal),
    }
    const answerLifetime = new AbortController()
    const answerWork = new Set<Promise<boolean>>()
    const answerActions: AnswerCaptureInjected = {
      hooks: { capture: instance, catalog: state },
      captureAnswer: (sessionId, messageId, id) => {
        const task = (async () => {
          try {
            if (!await capture.save()) {
              instance.actions.open()
              notice.set({ kind: 'captureBlocked', sequence: notice.getSnapshot().sequence + 1 })
              return false
            }
            const existing = state.getSnapshot().catalog.notes.find(note => note.id === id)
            const note = existing ?? unwrap(await ctx.remote.atlasWorkbench.captureAnswer(sessionId, messageId, id, answerLifetime.signal))
            if (answerLifetime.signal.aborted) return false
            await refresh()
            if (!await capture.openNote(note)) {
              instance.actions.open()
              notice.set({ kind: 'captureBlocked', sequence: notice.getSnapshot().sequence + 1 })
              return false
            }
            answerLifetime.signal.throwIfAborted()
            if (nativeCapture !== undefined) await nativeCapture.open(note.id)
            notice.set({ kind: 'captureSaved', sequence: notice.getSnapshot().sequence + 1 })
            return true
          } catch (_error: unknown) {
            if (!answerLifetime.signal.aborted) notice.set({ kind: 'answerCaptureFailed', sequence: notice.getSnapshot().sequence + 1 })
            return false
          }
        })()
        answerWork.add(task)
        void task.finally(() => answerWork.delete(task))
        return task
      },
    }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (capture.isSaved() && !editor.hasUnsaved() && imageWork.size === 0) return
      event.preventDefault()
    }
    window.addEventListener('beforeunload', beforeUnload)
    const shortcut = ctx.shortcuts.register(captureCommand(() => ctx.locale.bind(NS)('quickCapture'), openCapture,
      () => instance.getSnapshot().enabled && instance.getSnapshot().ready))
    const overlay = ctx.slots.register({ name: 'shell.overlay', id: 'atlas-capture', locale: NS, store, inject: () => injected }, CaptureOverlay)
    const preference = ctx.slots.inject('settings.general.item', () => ctx.slots.register({ name: 'settings.general.item',
      id: 'atlas-capture', order: 20, locale: NS, store, inject: () => ({ setEnabled }) }, CapturePreference))
    const button = ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'atlas-capture', order: 5, locale: NS, store, inject: () => ({ openCapture }) }, CaptureButton))
    const answerButton = ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
      name: 'conversation.chat.assistant-actions', id: 'atlas-capture-answer', order: 15, locale: NS, inject: () => answerActions,
    }, AnswerCapture))
    const teardown = ctx.effect(() => async () => {
      answerLifetime.abort()
      offCapture?.()
      await Promise.allSettled([...answerWork])
      const closing = capture.dispose()
      offPreferences(); window.removeEventListener('beforeunload', beforeUnload)
      shortcut(); overlay(); button(); preference(); answerButton()
      await closing
    }, 'atlas-workbench: capture lifetime')
    return () => { void teardown() }
  })
  ctx.slots.inject('atlas.memory.materials', () =>
    ctx.slots.register({ name: 'atlas.memory.materials', locale: NS, inject: () => actions }, WorkbenchPage),
  )
}
