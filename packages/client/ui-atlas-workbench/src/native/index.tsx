/** 仅挂载便签编辑器；素材 IO 复用已经启动的主窗口。 @module */
import '@deepseek-ai/dsh-client-ui-theme/src/styles/base.css'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/focus.css'
import '@deepseek-ai/dsh-client-ui-theme/src/styles/scrollbar.css'
import './native.css'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { ICON_SYMBOLS } from '@deepseek-ai/dsh-client-ui-primitives'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { ResourceProtocol, ResourceProtocolMap, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasNote, NoteId } from '@deepseek-ai/dsh-atlas-workbench/types'
import type { DesktopCaptureApi } from '../types.ts'
import type {} from '../client/index.ts'
import { CaptureOverlay } from '../client/Capture.tsx'
import { CaptureController } from '../client/capture-controller.ts'
import { createCaptureStore } from '../client/capture-store.ts'
import { materialImagesProvider } from '../client/material-images.ts'
import { encodeNoteImage } from '../client/image-upload.ts'
import { en, zh } from '../client/locales.ts'
import type { CatalogState } from '../client/Page.tsx'
import { en as commonEn, zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/index.ts'

declare global {
  interface Window { /** 原生预加载脚本提供的随手记通道。 */ dshCapture: DesktopCaptureApi }
}
const api = window.dshCapture
const container = document.getElementById('root')
if (container === null) throw new Error('Capture root unavailable')
const root = createRoot(container)
const symbols = Object.entries(ICON_SYMBOLS).map(([id, markup]) =>
  markup.replace('<svg ', `<symbol id="${id}" `).replace('</svg>', '</symbol>')).join('')
const sprite = document.importNode(new DOMParser().parseFromString(
  `<svg xmlns="http://www.w3.org/2000/svg">${symbols}</svg>`, 'image/svg+xml').documentElement, true)
sprite.setAttribute('aria-hidden', 'true')
sprite.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden'
document.body.prepend(sprite)
const view = createCaptureStore().create()
const catalog = createSnapshotStore<CatalogState>({ state: 'ready', catalog: { notes: [], flows: [], runs: [] } })
let dictionary: Readonly<Record<string, string>> = navigator.language.startsWith('zh') ? { ...commonZh, ...zh } : { ...commonEn, ...en }
const t: TranslateNS<'atlas.workbench'> = (key, params) => (dictionary[key] ?? key).replace(/\{(\w+)\}/gu,
  (match: string, name: string) => params !== undefined && name in params ? String(params[name]) : match)
const palette = matchMedia('(prefers-color-scheme: dark)')
const applyPalette = () => { document.body.toggleAttribute('data-ds-dark-theme', palette.matches) }
applyPalette()
palette.addEventListener('change', applyPalette)

function retain(note: AtlasNote | undefined): void {
  if (note === undefined) return
  const current = catalog.getSnapshot().catalog
  catalog.set({ state: 'ready', catalog: { ...current, notes: [...current.notes.filter(item => item.id !== note.id), note] } })
}
async function read(id: NoteId): Promise<AtlasNote | undefined> {
  const result = await api.request({ kind: 'read', id })
  retain(result.note)
  return result.note
}
const provider = materialImagesProvider({ imagePreview: async (id, attachmentId) => {
  const result = await api.request({ kind: 'preview', id, attachmentId })
  if (result.preview === undefined) throw new Error('Capture image unavailable')
  return { ok: true, value: result.preview }
} })

function useImages<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]> {
  const source = useMemo(() => createSnapshotStore<ResourceSnapshot<unknown>>({
    status: address === '' ? 'none' : 'loading', value: undefined, failure: undefined,
  }), [address])
  useEffect(() => {
    if (address === '') return
    const lifetime = new AbortController()
    void (async () => {
      for await (const frame of provider.open(address, { signal: lifetime.signal })) {
        if (lifetime.signal.aborted) return
        source.set(frame.ok ? { status: 'live', value: frame.value, failure: undefined } :
          { status: 'failed', value: undefined, failure: frame.error })
      }
    })().catch((_error: unknown) => {
      if (!lifetime.signal.aborted) source.set({ status: 'failed', value: undefined, failure: undefined })
    })
    return () => { lifetime.abort() }
  }, [address, source])
  // 独立编辑页只使用经过素材图片提供方解析的资源地址。
  return useSyncExternalStore(
    listener => source.subscribe(listener), () => source.getSnapshot(),
  ) as ResourceSnapshot<ResourceProtocolMap[P]>
}

async function mount(): Promise<void> {
  const { boot } = await api.request({ kind: 'boot' })
  if (boot === undefined) throw new Error('Capture preferences unavailable')
  dictionary = boot.locale === 'zh' ? { ...commonZh, ...zh } : { ...commonEn, ...en }
  document.documentElement.lang = boot.locale
  let delay = boot.delay
  view.actions.preferences(boot.enabled, true, true)
  view.actions.open()
  const capture = new CaptureController(view, {
    id: () => randomUUID() as NoteId,
    delay: () => delay,
    read,
    write: async (note) => {
      const result = await api.request({ kind: 'write', note })
      if (result.note === undefined) throw new Error('Capture write unconfirmed')
      retain(result.note)
      return result.note
    },
  })
  function Note() {
    useEffect(() => {
      const off = api.onOpen((id) => {
        void (async () => {
          if (id !== undefined) {
            const note = await read(id)
            if (note === undefined) throw new Error('Capture material unavailable')
            await capture.openNote(note)
          }
          view.actions.open()
        })().catch((_error: unknown) => { view.actions.progress('failed', false) })
      })
      void api.ready()
      return off
    }, [])
    return <CaptureOverlay presentation="window" actions={view.actions}
      useStore={select => useSyncExternalStore(listener => view.subscribe(listener), () => select(view.getSnapshot()))}
      useCatalog={select => useSyncExternalStore(listener => catalog.subscribe(listener), () => select(catalog.getSnapshot()))}
      useResource={useImages} t={t}
      minimizeWindow={() => { void api.minimize() }}
      saveCapture={async () => { await capture.save() }} newCapture={async () => { await capture.newNote() }}
      saveCopy={async () => { await capture.saveCopy() }} useSaved={() => { capture.useSaved() }}
      discardCapture={() => { capture.discardMissing() }}
      prepareMemory={async () => {
        const note = await capture.savedNote()
        return note === undefined ? null : { text: note.text, label: `${note.title} · ${t('revision', { version: note.version })} · ${note.id}` }
      }}
      rememberSource={async (source) => { await api.request({ kind: 'remember', source }) }}
      uploadCaptureImage={async (file, signal) => {
        const image = await encodeNoteImage(file, signal)
        const result = await api.request({ kind: 'upload', id: capture.imageTarget(), image })
        signal.throwIfAborted()
        if (result.image === undefined) throw new Error('Capture image upload unconfirmed')
        return result.image
      }} />
  }
  const changes = new BroadcastChannel('dsh-atlas-workbench')
  changes.onmessage = (event: MessageEvent<unknown>) => {
    const value = event.data
    if (value === null || typeof value !== 'object' || !('kind' in value) || value.kind !== 'preferences'
      || !('enabled' in value) || typeof value.enabled !== 'boolean' || !('delay' in value) || typeof value.delay !== 'number') return
    const enabled = value.enabled
    delay = value.delay
    void (async () => {
      if (!enabled && !await capture.save()) return
      view.actions.preferences(enabled, true, true)
      if (!enabled) await api.minimize()
    })().catch((_error: unknown) => { view.actions.progress('failed', false) })
  }
  window.addEventListener('beforeunload', (event) => { if (!capture.isSaved()) event.preventDefault() })
  window.addEventListener('pagehide', () => {
    changes.close()
    palette.removeEventListener('change', applyPalette)
    root.unmount()
    sprite.remove()
    void capture.dispose()
  }, { once: true })
  root.render(<Note />)
}

void mount().catch((_error: unknown) => {
  root.render(<p role="alert">{t('captureFailed')}</p>)
  void api.ready()
})
