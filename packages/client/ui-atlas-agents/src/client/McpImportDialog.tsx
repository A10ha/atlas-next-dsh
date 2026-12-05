/** MCP 导入把本机发现与粘贴配置放在同一入口，审阅后交回原生表单。 @module */
import { useEffect, useId, useState } from 'react'
import { Button, IconLoadingOutlineRegular, IconSearchOutlineRegular, SegmentedControl, Select } from '@deepseek-ai/dsh-client-ui-primitives'
import type { McpServer, McpSourceScan } from '@deepseek-ai/dsh-atlas-agents/types'
import type { ConfigPageProps } from './Page.tsx'
import { ConfigModal } from './ConfigModal.tsx'
import css from './Mcp.module.css'
import discoveryCss from './Discovery.module.css'

/** 导入对话框只使用读取配置与选择草稿的动作。 */
export type McpImportDialogProps = Pick<ConfigPageProps, 't' | 'previewServers' | 'scanMcpSources' | 'previewMcpSource'> & {
  open: boolean
  busy: boolean
  onClose: () => void
  onChoose: (server: McpServer) => void
}

/**
 * 保留未保存的粘贴文本与格式；重新打开时清空扫描摘要，不在扫描或预览阶段写入凭据。
 * @param props 读取、审阅、关闭及共享忙碌状态。
 * @returns 单一 MCP 导入弹窗。
 */
export function McpImportDialog({ open, busy, t, onClose, onChoose,
  previewServers, scanMcpSources, previewMcpSource }: McpImportDialogProps) {
  const id = useId(), [mode, setMode] = useState<'paste' | 'local'>('paste')
  const [format, setFormat] = useState<'json' | 'toml'>('json'), [document, setDocument] = useState('')
  const [preview, setPreview] = useState<McpServer[] | null>(null), [scan, setScan] = useState<McpSourceScan | null>(null)
  useEffect(() => { if (!open) setScan(null) }, [open])
  return <ConfigModal open={open} wide title={t('importMcp')} closeLabel={t('close')} onClose={() => { if (!busy) onClose() }}
    {...mode === 'paste' ? { footer: <Button variant="primary" disabled={busy || !document.trim()} onClick={() => {
      void previewServers(document, format).then((value) => { setPreview(value) })
    }}>{t('skillPreview')}</Button> } : {}}>
    <SegmentedControl id={id} label={t('mcpImportSource')} value={mode} onChange={setMode} disabled={busy}
      options={[{ value: 'paste', label: t('mcpPaste') }, { value: 'local', label: t('mcpLocalSources') }]} />
    {mode === 'paste' ? <div id={`${id}-paste-panel`} role="tabpanel" aria-labelledby={`${id}-paste`} className={discoveryCss.results}>
      <Select aria-label={t('mcpImportFormat')} value={format} disabled={busy} onChange={(value) => { setFormat(value as 'json' | 'toml'); setPreview(null) }}
        options={[{ value: 'json', label: t('mcpFormatJson') }, { value: 'toml', label: t('mcpFormatToml') }]} />
      <textarea className={css.importText} aria-label={t('importMcp')} rows={9} value={document} disabled={busy}
        onChange={(event) => { setDocument(event.target.value); setPreview(null) }} />
      {preview?.map(server => <div className={css.importRow} key={server.id}><div><strong>{server.name}</strong><p>{t(server.transport === 'stdio' ? 'mcpLocal' : 'mcpRemote')}</p></div>
        <Button size="sm" disabled={busy} variant="outline" onClick={() => { onChoose(server) }}>{t('catalogReview')}</Button></div>)}
      {preview?.length === 0 && <p className={discoveryCss.empty}>{t('mcpScanEmpty')}</p>}
    </div> : <div id={`${id}-local-panel`} role="tabpanel" aria-labelledby={`${id}-local`} className={discoveryCss.results}>
      <p className={discoveryCss.help}>{t('mcpScanHint')}</p><div><Button variant="outline" disabled={busy} onClick={() => { void scanMcpSources().then((value) => { if (value !== null) setScan(value) }) }}><IconSearchOutlineRegular size={16} />{t('mcpScan')}</Button></div>
      {busy && <div className={discoveryCss.loading}><IconLoadingOutlineRegular size={24} aria-label={t('loading')} /></div>}
      {scan?.sources.filter(source => source.entries.length > 0 || source.error !== null).map(source => <section key={source.path}
        className={discoveryCss.card}>
        <h3>{source.application === 'Project' ? t('mcpScanProject') : source.application === 'Custom' ? t('mcpScanCustom') : source.application}</h3>
        <p className={discoveryCss.help}>{source.path}</p>
        {source.error !== null && <p className={discoveryCss.error}>{t(source.error === 'too-large' ? 'mcpScanTooLarge' : source.error === 'unreadable' ? 'mcpScanUnreadable' : 'mcpScanMalformed')}</p>}
        {source.entries.map(entry => <div key={entry.name} className={css.importRow}><div><strong>{entry.name}</strong>
          <p>{entry.issue === null ? t(entry.enabled ? 'enabled' : 'disabled') : t(entry.issue === 'unsupported-transport' ? 'mcpUnsupportedTransport' : 'mcpInvalidConfig')}</p>
          {entry.duplicate && <p className={discoveryCss.help}>{t('mcpScanDuplicate')}</p>}</div>
        <Button size="sm" variant="outline" disabled={busy || entry.duplicate || entry.issue !== null} onClick={() => {
          void previewMcpSource({ path: source.path, name: entry.name, fingerprint: source.fingerprint })
            .then((value) => { if (value !== null) onChoose(value) })
        }}>{t('catalogReview')}</Button></div>)}
      </section>)}
      {scan !== null && scan.sources.every(source => source.entries.length === 0 && source.error === null) && <p className={discoveryCss.empty}>{t('mcpScanEmpty')}</p>}
    </div>}
  </ConfigModal>
}
