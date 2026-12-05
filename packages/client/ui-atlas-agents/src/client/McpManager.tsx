/** MCP 接入、独立检查和快捷管理使用同一份原生资源目录。 @module */
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, Select, Switch, Menu, MenuItemButton, StateDot, EmptyIllustration, Tooltip, IconPlusOutlineRegular, IconSearchOutlineRegular, IconEllipsisOutlineRegular, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { McpId, McpServer, McpStatus, RoleCatalog } from '@deepseek-ai/dsh-atlas-agents/types'
import type { ConfigPageProps } from './Page.tsx'
import { ConfigModal as Modal } from './ConfigModal.tsx'
import { ActionIcon } from './ActionIcon.tsx'
import pageCss from './Page.module.css'
import { McpImportDialog } from './McpImportDialog.tsx'
import { McpCatalogDialog } from './DiscoveryDialogs.tsx'
import { McpEditor } from './McpEditor.tsx'
import type { McpSecretWrite } from './view-store.ts'
import css from './Mcp.module.css'

/**
 * 创建尚未保存的独立连接配置。
 * @param transport 本地进程或远程 HTTP。
 * @returns 带独立工具前缀的空草稿。
 */
export function newMcpServer(transport: McpServer['transport'] = 'streamable-http'): McpServer {
  const id = `mcp-${randomUUID().slice(0, 8)}` as McpId
  return { id, revision: 0, name: '', namespace: id, enabled: true, transport, command: '', args: [], cwd: '', url: '',
    env: {}, headers: {}, envRefs: {}, headerRefs: {} }
}

function available(server: McpServer, status: McpStatus | undefined): boolean {
  return server.enabled && status?.check?.status === 'passed' && status.check.revision === server.revision
}

/**
 * 同时展示独立检查和会话连接；检查不会运行发现的业务工具。
 * @param props 最近观测、检查进度及取消操作。
 * @returns 检查时间、失败原因和实际发现的工具。
 */
export function McpCheckPanel({ status, t, checking, cancel }: Pick<ConfigPageProps, 't'> & {
  status?: McpStatus | undefined
  checking: boolean
  cancel: () => void
}) {
  const check = status?.check
  const failure = check?.failure
  return <div className={css.checkContent} data-mcp-check>
    <div className={css.checkHeading}><div className={css.checkTitle}><h2>{t('test')}</h2><Tooltip label={t('mcpCheckSafety')} side="bottom" portal openOnClick><Button size="sm" className={css.info} aria-label={t('mcpCheckSafety')}><IconInfoOutlineRegular size={14} /></Button></Tooltip></div><span className={css.badge}>
      <StateDot state={checking ? 'ongoing' : check == null ? 'idle' : check.status === 'passed' ? 'done' : 'error'} />
      {t(checking ? 'mcpCheckRunning' : check == null ? 'mcpUnchecked' : check.status === 'passed' ? 'mcpCheckPassed' : 'mcpCheckFailed')}
    </span></div>

    {checking && <Button size="sm" variant="outline" onClick={cancel}>{t('cancel')}</Button>}
    {check != null && <>
      <dl className={css.checkFacts}><div><dt>{t('mcpLastChecked')}</dt><dd>{new Date(check.checkedAt).toLocaleString()}</dd></div>
        <div><dt>{t('mcpDuration')}</dt><dd>{Math.round(check.durationMs)} {t('mcpMilliseconds')}</dd></div>
        <div><dt>{t('mcpToolCount')}</dt><dd>{check.tools.length}</dd></div></dl>
      {check.status === 'failed' && <p className={css.error} role="status">{t(failure === 'credentials'
        ? 'mcpCredentialFailure' : failure === 'timeout' ? 'mcpTimeoutFailure' : 'mcpConnectionFailure')}</p>}
      {check.status === 'passed' && <section className={css.discovered}><h3>{t('mcpTools')}</h3>
        {check.tools.length === 0 ? <p className={css.help}>{t('mcpNoTools')}</p>
          : <ul>{check.tools.map(tool => <li key={tool.name}><strong>{tool.name}</strong><p>{tool.description}</p></li>)}</ul>}
      </section>}
    </>}
    {status?.origin === 'agent' && <div className={css.liveState}><span>{t('mcpLive')}</span><strong>{t(`status.${status.status}`)}</strong></div>}
    {status?.stale && <p className={css.help}>{t('mcpConfigPending')}</p>}
  </div>
}

function ServerRow(props: ConfigPageProps & {
  server: McpServer
  catalog: RoleCatalog
  checking: boolean
  onCheck: (id: McpId) => Promise<void>
  onDelete: (server: McpServer) => void
}) {
  const { server, catalog, checking, t, actions } = props
  const busy = props.useStore(value => value.busy)
  const [menu, setMenu] = useState(false)
  const status = catalog.resources.statuses.find(item => item.id === server.id)
  const probing = checking || status?.origin === 'test' && status.status === 'connecting'
  const ready = available(server, status)
  const roles = catalog.roles.filter(role => role.mcp.mode === 'all' || role.mcp.mode === 'selected' && role.mcp.names.includes(server.id))
  const copy = () => {
    const next = newMcpServer(server.transport)
    actions.editServer({ ...server, id: next.id, namespace: next.namespace, revision: 0,
      name: `${server.name} · ${t('mcpCopiedName')}` }, null)
  }
  return <article className={css.serverCard} data-mcp-server={server.id}>
    <div className={css.serverHead}><div className={css.serverIdentity}>
      <Button variant="ghost" className={css.serverName} disabled={busy} onClick={() => { actions.editServer(server, server.revision) }}>{server.name}</Button>
      <span className={css.transportBadge}>{t(server.transport === 'stdio' ? 'mcpLocal' : 'mcpRemote')}</span>
    </div><Switch checked={server.enabled} disabled={busy} label={`${t(server.enabled ? 'mcpDisable' : 'mcpEnable')} ${server.name}`}
      onChange={(enabled) => { void props.saveServer({ ...server, enabled }, server.revision, []) }} /></div>
    <p className={css.endpoint}>{server.transport === 'stdio' ? server.command : server.url}</p>
    <div className={css.serverMeta}><span className={css.badge} data-mcp-availability>
      <StateDot state={probing ? 'ongoing' : !server.enabled ? 'idle' : ready ? 'done' : status?.check?.status === 'failed' ? 'error' : 'idle'} />
      {t(probing ? 'mcpCheckRunning' : !server.enabled ? 'mcpDisabled' : ready ? 'mcpAvailable'
        : status?.check?.status === 'failed' ? 'mcpCheckFailed' : 'mcpUnchecked')}</span>
    {status?.check && <span>{t('mcpToolCount')}: {status.check.tools.length}</span>}
    {status?.origin === 'agent' && <span>{t('mcpLive')}: {t(`status.${status.status}`)}</span>}
    </div>
    {status?.check && <p className={css.help}>{t('mcpLastChecked')}: {new Date(status.check.checkedAt).toLocaleString()}</p>}
    {status?.check?.status === 'failed' && <p className={css.error}>{t(status.check.failure === 'credentials'
      ? 'mcpCredentialFailure' : status.check.failure === 'timeout' ? 'mcpTimeoutFailure' : 'mcpConnectionFailure')}</p>}
    {status?.stale && <p className={css.help}>{t('mcpConfigPending')}</p>}
    <p className={css.usage}>{t('mcpUsedBy')}: {roles.length === 0 ? t('mcpNoRoles') : roles.map(role => role.name).join(' · ')}</p>
    <div className={css.rowActions}>
      {checking ? <Button size="sm" onClick={props.cancelGeneration}>{t('cancel')}</Button>
        : <Button size="sm" variant="outline" disabled={busy || probing} onClick={() => { void props.onCheck(server.id) }}>{t('test')}</Button>}
      <Menu open={menu} onClose={() => { setMenu(false) }} portal align="end" autoFocus
        anchor={<ActionIcon label={t('mcpMore')} disabled={busy} aria-haspopup="menu" aria-expanded={menu} onClick={() => { setMenu(value => !value) }}><IconEllipsisOutlineRegular size={16} /></ActionIcon>}>
        <MenuItemButton onSelect={() => { setMenu(false); copy() }}>{t('mcpDuplicate')}</MenuItemButton>
        <MenuItemButton danger onSelect={() => { setMenu(false); props.onDelete(server) }}>{t('mcpDelete')}</MenuItemButton>
      </Menu>
    </div>
  </article>
}

/**
 * MCP 连接列表、表单和 JSON 辅助导入共用已有保存及检查服务。
 * @param props 目录、原生交互属性和窄操作。
 * @returns 可搜索、检查和管理的连接页面。
 */
export function McpManager(props: ConfigPageProps & { catalog: RoleCatalog }) {
  const { t, catalog, actions } = props
  const state = props.useStore(value => value)
  const [filter, setFilter] = useState('all')
  const [checking, setChecking] = useState<McpId | null>(null)
  const [removing, setRemoving] = useState<McpServer | null>(null)
  const [importing, setImporting] = useState(false)
  const [discovering, setDiscovering] = useState(false)
  const [imported, setImported] = useState<{ id: McpId; secrets: McpSecretWrite[] } | null>(null)
  const chooseImport = (server: McpServer) => {
    const secrets: McpSecretWrite[] = [
      ...Object.entries(server.env).map(([key, value]) => ({ target: 'env' as const, key, value })),
      ...Object.entries(server.headers).map(([key, value]) => ({ target: 'header' as const, key, value })),
    ]
    // 草稿与敏感值同次发布，编辑器首次挂载即可读取完整输入。
    flushSync(() => {
      setImported({ id: server.id, secrets }); setImporting(false); setDiscovering(false)
      actions.editServer({ ...server, env: {}, headers: {} }, null)
    })
  }
  useEffect(() => {
    if (imported !== null && imported.id !== state.server?.id) setImported(null)
  }, [imported, state.server?.id])
  const onCheck = async (id: McpId) => {
    setChecking(id)
    try { await props.testServer(id) } finally { setChecking(null) }
  }
  const all = catalog.resources.servers
  const servers = all.filter((server) => {
    const status = catalog.resources.statuses.find(item => item.id === server.id)
    return (filter === 'all' || filter === 'enabled' && server.enabled || filter === 'attention' && server.enabled && !available(server, status))
      && `${server.name} ${server.url} ${server.command}`.toLocaleLowerCase().includes(state.search.toLocaleLowerCase())
  })
  const ready = all.filter(server => available(server, catalog.resources.statuses.find(item => item.id === server.id))).length
  const references = catalog.roles.filter(role => removing !== null && role.mcp.mode === 'selected' && role.mcp.names.includes(removing.id))
  return <div className={css.manager} data-mcp-manager>
    <header className={pageCss.header}><h1>{t('mcp')}</h1><div className={pageCss.actions}>
      {state.server === null && <><Button size="sm" variant="outline" disabled={state.busy} onClick={() => { setImporting(true) }}>{t('importMcp')}</Button>
        <Button size="sm" variant="outline" disabled={state.busy} onClick={() => { setDiscovering(true) }}><IconSearchOutlineRegular size={16} />{t('discover')}</Button>
        <Button size="sm" variant="primary" disabled={state.busy} onClick={() => { actions.editServer(newMcpServer(), null) }}><IconPlusOutlineRegular size={16} />{t('newMcp')}</Button></>}
    </div></header>
    {state.server !== null ? <McpEditor key={state.server.id} {...props} server={state.server}
      {...imported?.id === state.server.id ? { initialSecrets: imported.secrets } : {}}
      onSaved={() => { setImported(null) }} checking={checking === state.server.id} onCheck={onCheck} /> : <>
      {all.length > 0 && <div className={css.managerToolbar}>
        <div className={css.filters}><input aria-label={t('search')} placeholder={t('search')} value={state.search}
          onChange={(event) => { actions.search(event.target.value) }} />
        <Select aria-label={t('status')} value={filter} onChange={setFilter} options={[
          { value: 'all', label: t('mcpAll') }, { value: 'enabled', label: t('mcpEnabled') }, { value: 'attention', label: t('mcpAttention') },
        ]} /></div>
      </div>}
      {all.length > 0 && <div className={css.summaryBar}><span>{t('mcpAll')}: {all.length}</span><span>{t('mcpAvailable')}: {ready}</span>
        <span>{t('mcpDisabled')}: {all.filter(server => !server.enabled).length}</span></div>}
      {servers.length === 0 ? <div className={css.empty}><EmptyIllustration variant="memory" />
        <h2>{t(all.length === 0 ? 'mcpNoServers' : 'mcpNoResults')}</h2>
      </div> : <div className={css.serverList}>{servers.map(server => <ServerRow key={server.id} {...props}
        server={server} checking={checking === server.id}
        onCheck={onCheck} onDelete={setRemoving} />)}</div>}
    </>}
    <Modal open={removing !== null} title={t('mcpDeleteHeading')} closeLabel={t('close')} onClose={() => { if (!state.busy) setRemoving(null) }} footer={<>
      <Button disabled={state.busy} onClick={() => { setRemoving(null) }}>{t('cancel')}</Button>
      <Button variant="primary" disabled={state.busy} onClick={() => { if (removing !== null) void props.deleteServer(removing.id).then((ok) => { if (ok) setRemoving(null) }) }}>{t('remove')}</Button>
    </>}><p>{removing?.name}</p><p>{t('mcpDeleteRoles')}</p>{references.length > 0 && <p>{references.map(role => role.name).join(' · ')}</p>}</Modal>
    <McpImportDialog {...props} open={importing} busy={state.busy} onClose={() => { setImporting(false) }} onChoose={chooseImport} />
    {discovering && <McpCatalogDialog {...props} busy={state.busy} onClose={() => { setDiscovering(false) }} onChoose={(config) => {
      const server = { ...newMcpServer(config.transport), ...config }
      chooseImport(server)
    }} />}
  </div>
}
