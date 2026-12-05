/** 共用的 Markdown 富文本编辑与只读呈现，图片字节由资源层持有。 @module */
import { useEffect, useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { defaultMarkdownSerializer } from '@tiptap/pm/markdown'
import { closeHistory } from '@tiptap/pm/history'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import Image from '@tiptap/extension-image'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Table from '@tiptap/extension-table'
import TableRow from '@tiptap/extension-table-row'
import TableCell from '@tiptap/extension-table-cell'
import TableHeader from '@tiptap/extension-table-header'
import { Markdown, type MarkdownNodeSpec } from 'tiptap-markdown'
import { Button, Tooltip, Menu, Input, Modal, IconLoadingOutlineRegular, IconChecklistOutlineRegular, IconFlatListOutlineRegular,
  IconPlusOutlineRegular, IconRotateLeftOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasNote, NoteId } from '@deepseek-ai/dsh-atlas-workbench/types'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { materialImagesAddress } from './material-images.ts'
import css from './MaterialDocument.module.css'

interface DocumentProps {
  note: AtlasNote | null
  value: string
  onChange?: (value: string) => void
  label: string
  disabled?: boolean
  focus?: number
  onSave?: () => void
  uploadImage?: (file: File, signal: AbortSignal) => Promise<ImageAttachmentRef>
  onImageBusy?: (busy: boolean) => void
  imageOwner?: NoteId | undefined
  t: TranslateNS<'atlas.workbench'>
}

function markdown(editor: Editor): string {
  return (editor.storage.markdown as { getMarkdown(): string }).getMarkdown()
}

/** 在编辑器创建前取得图片；失败时仍允许编辑正文并报告缺失图片。
 * @param props 素材、草稿、共享资源钩子及文案。
 * @returns 原生图片与 Markdown 编辑或阅读区域。
 */
export function MaterialDocument(props: DocumentProps & Pick<PropsRuntime<'atlas.memory.materials'>, 'useResource'>) {
  const address = materialImagesAddress(props.note, props.value, props.imageOwner)
  const images = props.useResource<'atlas-material-images'>(address)
  const editing = useRef(false)
  const previousSources = useRef<Record<string, string>>({})
  if (images.value) previousSources.current = images.value.sources
  if (images.status === 'loading' && !editing.current) return <div className={css.loading}><IconLoadingOutlineRegular size={22} aria-label={props.t('loading')} /></div>
  editing.current = props.onChange !== undefined
  return <div className={css.document}>
    {(images.status === 'failed' || (images.status === 'none' && address !== '') || (images.value?.failed.length ?? 0) > 0) && <p className={css.error} role="alert">{props.t('imageFailed')}</p>}
    <RichText {...props} sources={images.value?.sources ?? previousSources.current} />
  </div>
}

function RichText({ value, onChange, label, disabled, focus, onSave, uploadImage, onImageBusy, sources, t }:
  DocumentProps & { sources: Record<string, string> }) {
  const [insertOpen, setInsertOpen] = useState(false)
  const [link, setLink] = useState<string | null>(null)
  const [linkError, setLinkError] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadFailed, setUploadFailed] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const uploads = useRef(new Map<string, AbortController>())
  const previews = useRef<Record<string, string>>({})
  const imageSources = useRef(sources)
  imageSources.current = { ...previews.current, ...sources }
  const objectURLs = useRef(new Set<string>())
  const previewRevision = useRef(0)
  const editor = useEditor({
    extensions: [StarterKit, Link.configure({ openOnClick: onChange === undefined, protocols: ['https', 'http', 'mailto'] }),
      Image.extend({ addAttributes() { return { ...this.parent?.(), uploadKey: { default: null, rendered: false },
        previewRevision: { default: 0, rendered: false } } },
      addStorage(): { markdown: MarkdownNodeSpec } { return { markdown: {
        serialize(state, node, parent, index) {
          if (node.attrs.uploadKey !== null || String(node.attrs.src).startsWith('blob:')) return
          // oxlint-disable-next-line typescript/no-non-null-assertion -- ProseMirror 默认表固定包含 image 序列化器。
          defaultMarkdownSerializer.nodes.image!(state, node, parent, index)
        },
      } } },
      parseHTML() { return [{ tag: 'img[src]:not([src^="blob:"]):not([src^="data:"])' }] }, renderHTML({ HTMLAttributes }) {
        const source = String(HTMLAttributes.src)
        return ['img', { ...HTMLAttributes, src: imageSources.current[source] ?? (source.startsWith('atlas-image:') ? undefined : source) }]
      } }).configure({ inline: true, allowBase64: false }), TaskList, TaskItem.configure({ nested: true,
        HTMLAttributes: { 'data-type': 'taskItem' }, a11y: { checkboxLabel: node => t('format.task', { text: node.textContent }) } }),
      Table, TableRow, TableCell, TableHeader,
      Markdown.configure({ html: false, transformPastedText: true, transformCopiedText: true })],
    content: value, editable: onChange !== undefined && !disabled,
    editorProps: {
      attributes: { role: onChange === undefined ? 'document' : 'textbox', 'aria-label': label, 'aria-multiline': 'true' },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter(file => file.type.startsWith('image/'))
        if (!onChange || disabled || !uploadImage || files.length === 0) return false
        event.preventDefault(); insertImages(files); return true
      },
      handleDrop: (view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? []).filter(file => file.type.startsWith('image/'))
        if (!onChange || disabled || !uploadImage || files.length === 0) return false
        event.preventDefault()
        const position = view.posAtCoords({ left: event.clientX, top: event.clientY })
        if (position) editor?.commands.setTextSelection(position.pos)
        insertImages(files); return true
      },
      handleKeyDown: (_view, event) => {
        // oxlint-disable-next-line typescript/no-deprecated -- Safari 的输入法确认仍需检查 229，避免误保存。
        if (event.isComposing || event.keyCode === 229) return false
        if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && uploads.current.size > 0) {
          event.preventDefault(); cancelImages(true); return true
        }
        if (!onSave || uploads.current.size > 0) return false
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault(); event.stopPropagation(); onSave(); return true
        }
        return false
      },
    },
    onUpdate: ({ editor: changed }) => { onChange?.(markdown(changed)) },
  })
  useEffect(() => () => {
    for (const controller of uploads.current.values()) controller.abort()
    for (const url of objectURLs.current) URL.revokeObjectURL(url)
  }, [])
  useEffect(() => {
    if (editor && uploads.current.size === 0 && value !== markdown(editor)) editor.commands.setContent(value, false)
  }, [editor, value])
  useEffect(() => {
    if (!editor) return
    const transaction = editor.state.tr
    const revision = ++previewRevision.current
    editor.state.doc.descendants((node, position) => {
      if (node.type.name === 'image' && String(node.attrs.src).startsWith('atlas-image:') && node.attrs.uploadKey === null) {
        transaction.setNodeMarkup(position, undefined, { ...node.attrs, previewRevision: revision })
      }
    })
    // 资源到达后只重画图片，不重建正文、选区或撤销历史。
    if (transaction.docChanged) editor.view.dispatch(transaction.setMeta('addToHistory', false))
  }, [editor, sources])
  const editable = onChange !== undefined && !disabled
  useEffect(() => { if (editor && editor.isEditable !== editable) editor.setEditable(editable) }, [editor, editable])
  useEffect(() => { if (editor && focus !== undefined) editor.commands.focus('end') }, [editor, focus])
  function cancelImages(latestOnly = false): void {
    if (latestOnly) [...uploads.current.values()].reverse().find(controller => !controller.signal.aborted)?.abort()
    else for (const controller of uploads.current.values()) controller.abort()
    if (!editor) return
    const pending: { position: number; size: number }[] = []
    editor.state.doc.descendants((node, position) => {
      if (node.type.name === 'image' && uploads.current.get(String(node.attrs.uploadKey))?.signal.aborted) {
        pending.push({ position, size: node.nodeSize })
      }
    })
    const transaction = editor.state.tr
    for (const { position, size } of pending.reverse()) transaction.delete(position, position + size)
    if (transaction.docChanged) editor.view.dispatch(transaction.setMeta('addToHistory', false))
  }
  function insertImages(files: File[]): void {
    if (!editor || !uploadImage || files.length === 0) return
    const controller = new AbortController()
    const signal = controller.signal
    setUploadFailed(false); setUploading(true); onImageBusy?.(true)
    for (const file of files) {
      const key = randomUUID(), preview = URL.createObjectURL(file)
      objectURLs.current.add(preview)
      uploads.current.set(key, controller)
      editor.chain().focus().command(({ tr }) => { tr.setMeta('addToHistory', false); return true })
        .insertContentAt(editor.state.selection.to, { type: 'image', attrs: { src: preview, uploadKey: key, alt: file.name } }).run()
      void Promise.resolve().then(() => uploadImage(file, signal)).then((image) => {
        signal.throwIfAborted()
        if (editor.isDestroyed) return
        const source = `atlas-image:${image.attachmentId}`
        previews.current[source] = preview; imageSources.current[source] = preview
        editor.state.doc.descendants((node, position) => {
          if (node.type.name === 'image' && node.attrs.uploadKey === key) {
            const attributes = { ...node.attrs, src: source, uploadKey: null }
            editor.view.dispatch(closeHistory(editor.state.tr.delete(position, position + node.nodeSize).setMeta('addToHistory', false)))
            editor.commands.insertContentAt(position, { type: 'image', attrs: attributes }, { updateSelection: false })
            editor.view.dispatch(closeHistory(editor.state.tr))
            return false
          }
        })
      }).catch((_error: unknown) => {
        if (editor.isDestroyed) return
        editor.state.doc.descendants((node, position) => {
          if (node.type.name === 'image' && node.attrs.uploadKey === key) {
            editor.view.dispatch(editor.state.tr.delete(position, position + node.nodeSize).setMeta('addToHistory', false))
            return false
          }
        })
        if (!signal.aborted) setUploadFailed(true)
      }).finally(() => {
        uploads.current.delete(key)
        if (uploads.current.size === 0) {
          if (!editor.isDestroyed) { setUploading(false); onChange?.(markdown(editor)) }
          onImageBusy?.(false)
        }
      })
    }
  }
  const tools = [
    { key: 'bold', text: t('format.bold'), active: editor?.isActive('bold'), run: () => editor?.chain().focus().toggleBold().run() },
    { key: 'italic', text: t('format.italic'), active: editor?.isActive('italic'), run: () => editor?.chain().focus().toggleItalic().run() },
    { key: 'list', text: t('format.list'), active: editor?.isActive('bulletList'), run: () => editor?.chain().focus().toggleBulletList().run() },
    { key: 'checklist', text: t('format.checklist'), active: editor?.isActive('taskList'), run: () => editor?.chain().focus().toggleTaskList().run() },
  ] as const
  const insert = (id: string): void => {
    setInsertOpen(false)
    if (!editor) return
    if (id === 'image') fileInput.current?.click()
    else if (id === 'heading') editor.chain().focus().toggleHeading({ level: 2 }).run()
    else if (id === 'code') editor.chain().focus().toggleCodeBlock().run()
    else if (id === 'table') editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
    else if (id === 'tableRow') editor.chain().focus().addRowAfter().run()
    else if (id === 'tableColumn') editor.chain().focus().addColumnAfter().run()
    else if (id === 'tableDelete') editor.chain().focus().deleteTable().run()
    else if (id === 'link') { setLink(String(editor.getAttributes('link').href ?? '')); setLinkError(false) }
  }
  return <div className={css.frame} data-material-editor data-readonly={onChange === undefined}>
    {onChange && <div className={css.toolbar} role="toolbar" aria-label={t('format.toolbar')}>
      {tools.map(tool => <Tooltip key={tool.key} label={tool.text} portal><Button type="button" variant="ghost" size="sm"
        aria-label={tool.text} aria-pressed={tool.active ?? false} disabled={!editor || disabled} onClick={tool.run}>
        {tool.key === 'checklist' ? <IconChecklistOutlineRegular size={16} /> : tool.key === 'list' ? <IconFlatListOutlineRegular size={16} /> : tool.text}
      </Button></Tooltip>)}
      <Menu open={insertOpen} onClose={() => { setInsertOpen(false) }} portal autoFocus align="start"
        anchor={<Tooltip label={t('format.insert')} portal><Button type="button" variant="ghost" size="sm" aria-label={t('format.insert')} aria-haspopup="menu" aria-expanded={insertOpen} disabled={!editor || disabled} onClick={() => { setInsertOpen(!insertOpen) }}><IconPlusOutlineRegular size={16} /></Button></Tooltip>}
        items={[{ id: 'heading', label: t('format.heading') }, { id: 'code', label: t('format.code') },
          { id: 'link', label: t('format.link') }, { id: 'table', label: t('format.table') },
          ...(uploadImage ? [{ id: 'image', label: t('format.image') }] : []),
          ...(editor?.isActive('table') ? [{ id: 'tableRow', label: t('format.tableRow') }, { id: 'tableColumn', label: t('format.tableColumn') }, { id: 'tableDelete', label: t('format.tableDelete') }] : [])]} onSelect={insert} />
      <Tooltip label={t('format.undo')} portal><Button type="button" variant="ghost" size="sm" aria-label={t('format.undo')} disabled={!uploading && !editor?.can().undo() || disabled} onClick={() => {
        if (uploads.current.size > 0) cancelImages(true); else editor?.chain().focus().undo().run()
      }}><IconRotateLeftOutlineRegular size={16} /></Button></Tooltip>
      <Tooltip label={t('format.redo')} portal><Button type="button" variant="ghost" size="sm" aria-label={t('format.redo')} disabled={!editor?.can().redo() || disabled} onClick={() => { editor?.chain().focus().redo().run() }}><IconRotateLeftOutlineRegular className={css.redo} size={16} /></Button></Tooltip>
      <input ref={fileInput} className={css.fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple aria-label={t('format.image')}
        onChange={(event) => { insertImages(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = '' }} />
    </div>}
    {uploading && <div className={css.uploadStatus} role="status"><span>{t('imageUploading')}</span><Button variant="ghost" size="sm" onClick={() => { cancelImages() }}>{t('cancel')}</Button></div>}
    {uploadFailed && <p className={css.error} role="alert">{t('imageUploadFailed')}</p>}
    <EditorContent className={css.content} data-material-content editor={editor} />
    <Modal open={link !== null} title={t('format.link')} closeLabel={t('close')} onClose={() => { setLink(null) }} footer={<Button variant="primary" onClick={() => {
      const href = link?.trim() ?? ''
      if (href !== '' && !/^(https?:|mailto:)/iu.test(href)) { setLinkError(true); return }
      const chain = editor?.chain().focus().extendMarkRange('link')
      if (href === '') chain?.unsetLink().run(); else chain?.setLink({ href }).run()
      setLink(null)
    }}>{t('save')}</Button>}>
      <Input aria-label={t('format.linkAddress')} value={link ?? ''} onChange={(event) => { setLink(event.target.value); setLinkError(false) }} />
      {linkError && <p role="alert" className={css.error}>{t('format.linkInvalid')}</p>}
    </Modal>
  </div>
}
