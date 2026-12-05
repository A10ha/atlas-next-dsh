/** MCP 接入表单将普通配置同步到共享草稿，敏感值仅保留在组件内。 @module */
import { useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, Switch, Select, IconChevronLeftOutlineRegular, IconTrashOutlineRegular, IconPlusOutlineRegular, IconCpuOutlineRegular, IconGlobeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { McpId, McpServer, McpStatus, RoleCatalog } from '@deepseek-ai/dsh-atlas-agents/types'
import type { ConfigPageProps } from './Page.tsx'
import type { McpSecretWrite } from './view-store.ts'
import { ConfigModal as Modal } from './ConfigModal.tsx'
import { ActionIcon } from './ActionIcon.tsx'
import { McpCheckPanel } from './McpManager.tsx'
import css from './Mcp.module.css'
import pageCss from './Page.module.css'

type ValueKind = 'plain' | 'secret' | 'reference'
interface ValueRow { id: string; key: string; kind: ValueKind; value: string }
interface ArgumentRow { id: string; value: string }
type Errors = Record<string, string>
type Translate = ConfigPageProps['t']

function externalVariable(value: string): boolean {
  return /\$\{(?:env:[^}]+|input:[^}]+|workspaceFolder(?::[^}]+)?|userHome|config:[^}]+)\}/u.test(value)
}

function rows(plain: Record<string, string>, refs: Record<string, string>,
  secrets: readonly McpSecretWrite[] = [], insensitive = false): ValueRow[] {
  const normalize = (key: string) => insensitive ? key.toLowerCase() : key
  const secretKeys = new Set(secrets.map(value => normalize(value.key)))
  const initial: ValueRow[] = [...Object.entries(plain).map(([key, value]) => ({ id: randomUUID(), key, kind: 'plain' as const, value })),
    ...Object.entries(refs).map(([key, value]) => ({ id: randomUUID(), key, kind: 'reference' as const, value }))]
  return initial.filter(row => !secretKeys.has(normalize(row.key)))
    .concat(secrets.map(({ key, value }) => ({ id: randomUUID(), key, kind: 'secret' as const, value })))
}
function headerDraft(server: McpServer, secrets: readonly McpSecretWrite[] = []): { headers: ValueRow[]; bearer: ValueRow | null } {
  const values = rows(server.headers, server.headerRefs, secrets.filter(value => value.target === 'header'), true)
  const bearer = values.find(row => row.key.toLowerCase() === 'authorization'
    && (row.kind === 'reference' || /^Bearer\s/i.test(row.value))) ?? null
  return { headers: values.filter(row => row !== bearer), bearer: bearer === null ? null
    : { ...bearer, key: 'Authorization', kind: bearer.kind === 'reference' ? 'reference' : 'secret',
      value: bearer.kind === 'reference' ? bearer.value : bearer.value.replace(/^Bearer\s+/i, '') } }
}
function values(rowsValue: readonly ValueRow[], bearer: ValueRow | null = null) {
  const plain: Record<string, string> = {}, refs: Record<string, string> = {}
  for (const row of [...rowsValue, ...bearer === null ? [] : [bearer]]) {
    const key = row.key.trim()
    if (!key) continue
    if (row.kind === 'reference') refs[key] = row.value.trim()
    else if (row.kind === 'plain') plain[key] = row === bearer ? `Bearer ${row.value}` : row.value
  }
  return { plain, refs }
}
function rowErrors(entries: readonly ValueRow[], insensitive: boolean, t: Translate): Errors {
  const errors: Errors = {}, counts = new Map<string, number>()
  const normalize = (key: string) => insensitive ? key.trim().toLowerCase() : key.trim()
  for (const row of entries) counts.set(normalize(row.key), (counts.get(normalize(row.key)) ?? 0) + 1)
  for (const row of entries) {
    if (!row.key.trim()) errors[`${row.id}-key`] = t('mcpKeyRequired')
    else if ((counts.get(normalize(row.key)) ?? 0) > 1) errors[`${row.id}-key`] = t('mcpKeyDuplicate')
    if (row.kind === 'reference' && !row.value.trim()) errors[`${row.id}-value`] = t('mcpReferenceRequired')
    if (row.kind === 'secret' && !row.value) errors[`${row.id}-value`] = t('mcpSecretRequired')
  }
  return errors
}
function ValueRows({ title, entries, disabled, errors, onChange, t }: {
  title: string
  entries: readonly ValueRow[]
  disabled: boolean
  errors: Errors
  onChange: (entries: ValueRow[]) => void
  t: Translate
}) {
  const change = (id: string, patch: Partial<ValueRow>) => { onChange(entries.map(row => row.id === id ? { ...row, ...patch } : row)) }
  return <fieldset className={css.fieldGroup}><legend>{title}</legend>
    {entries.map((row, index) => <div key={row.id} className={css.kvRow}>
      <label className={css.field}>{t('mcpKey')}<input disabled={disabled} value={row.key}
        aria-label={`${title} ${t('mcpKey')} ${index + 1}`} aria-invalid={!!errors[`${row.id}-key`]}
        onChange={(event) => { change(row.id, { key: event.target.value }) }} />
      {errors[`${row.id}-key`] && <small className={css.error} role="alert">{errors[`${row.id}-key`]}</small>}</label>
      <label className={css.field}>{t('mcpValueType')}<Select disabled={disabled} value={row.kind}
        aria-label={`${title} ${t('mcpValueType')} ${index + 1}`}
        options={(['plain', 'secret', 'reference'] as const).map(kind => ({ value: kind,
          label: t(kind === 'plain' ? 'mcpPlain' : kind === 'secret' ? 'mcpSensitive' : 'mcpReference') }))}
        onChange={(kind) => { change(row.id, { kind: kind as ValueKind, value: '' }) }} /></label>
      <label className={css.field}>{t(row.kind === 'reference' ? 'mcpReference' : 'mcpValue')}<input disabled={disabled}
        type={row.kind === 'secret' && !externalVariable(row.value) ? 'password' : 'text'} autoComplete={row.kind === 'secret' ? 'new-password' : 'off'} value={row.value}
        aria-label={`${title} ${t('mcpValue')} ${index + 1}`} aria-invalid={!!errors[`${row.id}-value`] || externalVariable(row.value)}
        placeholder={row.kind === 'reference' ? t('mcpReferencePlaceholder') : ''}
        onChange={(event) => { change(row.id, { value: event.target.value }) }} />
      {errors[`${row.id}-value`] && <small className={css.error} role="alert">{errors[`${row.id}-value`]}</small>}</label>
      <ActionIcon label={t('mcpRemoveRow')} disabled={disabled} onClick={() => { onChange(entries.filter(value => value.id !== row.id)) }}><IconTrashOutlineRegular size={16} /></ActionIcon>
    </div>)}
    <Button size="sm" disabled={disabled} onClick={() => { onChange([...entries, { id: randomUUID(), key: '', kind: 'plain', value: '' }]) }}>
      <IconPlusOutlineRegular size={16} />{t(title === t('env') ? 'mcpAddVariable' : 'mcpAddHeader')}</Button>
    {entries.some(row => row.kind === 'secret') && <p className={css.help}>{t('mcpSensitiveHint')}</p>}
  </fieldset>
}

/** MCP 编辑器沿用页面注入的持久化动作与检查取消入口。 */
export type McpEditorProps = Pick<ConfigPageProps, 'useStore' | 'actions' | 't' | 'saveServer' | 'deleteServer' | 'cancelGeneration'> & {
  catalog: RoleCatalog
  server: McpServer
  checking: boolean
  onCheck: (id: McpId) => Promise<void>
  /** 仅在编辑器首次构造时读取的导入敏感值。 */
  initialSecrets?: readonly McpSecretWrite[]
  /**
   * 保存成功且本地敏感值已转为凭据引用后释放导入草稿。
   * @param server 已保存的连接配置。
   */
  onSaved?: (server: McpServer) => void
}

/**
 * 编辑本地或远程 MCP 服务，保存成功后才发起检查。
 * @param props 页面操作、服务草稿与最近检查状态。
 * @returns 不回显敏感凭据的接入表单。
 */
export function McpEditor(props: McpEditorProps) {
  const { server, catalog, t, actions } = props
  const busy = props.useStore(value => value.busy), revision = props.useStore(value => value.serverRevision)
  const [argumentsValue, setArguments] = useState<ArgumentRow[]>(() => server.args.map(value => ({ id: randomUUID(), value })))
  const [environment, setEnvironment] = useState(() => rows(server.env, server.envRefs,
    props.initialSecrets?.filter(value => value.target === 'env')))
  const [headerState, setHeaderState] = useState(() => headerDraft(server, props.initialSecrets))
  const [auth, setAuth] = useState<'none' | 'bearer'>(() => headerState.bearer === null ? 'none' : 'bearer')
  const [bearer, setBearer] = useState<ValueRow>(() => headerState.bearer ?? { id: randomUUID(), key: 'Authorization', kind: 'secret', value: '' })
  const [validated, setValidated] = useState(false), [saving, setSaving] = useState(false)
  const [edited, setEdited] = useState(false), [confirmation, setConfirmation] = useState<'back' | 'delete' | null>(null)
  const [savedSignature, setSavedSignature] = useState(() => JSON.stringify(server))
  const headers = headerState.headers, authRow = auth === 'bearer' ? bearer : null
  const disabled = busy || saving || props.checking, dirty = edited || JSON.stringify(server) !== savedSignature
  const status: McpStatus | undefined = catalog.resources.statuses.find(value => value.id === server.id)
  const update = (patch: Partial<McpServer>) => { if (!disabled) { setEdited(true); actions.changeServer({ ...server, ...patch }) } }
  const sync = (env: ValueRow[], head: ValueRow[], authorization: ValueRow | null) => {
    const environmentValue = values(env), headerValue = values(head, authorization)
    update({ env: environmentValue.plain, envRefs: environmentValue.refs, headers: headerValue.plain, headerRefs: headerValue.refs })
  }
  const changeEnvironment = (value: ValueRow[]) => { setEnvironment(value); sync(value, headers, authRow) }
  const changeHeaders = (value: ValueRow[]) => { setHeaderState({ ...headerState, headers: value }); sync(environment, value, authRow) }
  const changeBearer = (value: ValueRow) => { setBearer(value); sync(environment, headers, auth === 'bearer' ? value : null) }
  const unresolved = (server.transport === 'stdio'
    ? [server.command, server.cwd, ...argumentsValue.map(value => value.value), ...environment.map(value => value.value)]
    : [server.url, ...headers.map(value => value.value), ...authRow === null ? [] : [authRow.value]])
    .some(externalVariable)
  const errors: Errors = server.transport === 'stdio' ? rowErrors(environment, false, t)
    : rowErrors([...headers, ...authRow === null ? [] : [authRow]], true, t)
  if (!server.name.trim()) errors.name = t('mcpNameRequired')
  if (server.transport === 'stdio' && !server.command.trim()) errors.command = t('mcpCommandRequired')
  if (server.transport === 'streamable-http') {
    try { if (!['http:', 'https:'].includes(new URL(server.url).protocol)) errors.url = t('mcpUrlInvalid') }
    catch (_error) { errors.url = t('mcpUrlInvalid') }
    if (authRow?.kind === 'plain' && !authRow.value) errors[`${authRow.id}-value`] = t('mcpSecretRequired')
  }
  if (unresolved) errors.variables = t('mcpVariables')
  const shownErrors = validated ? errors : {}
  const save = async (check: boolean) => {
    setValidated(true)
    if (Object.keys(errors).length > 0) return
    const secrets: McpSecretWrite[] = []
    for (const [target, entries] of [['env', environment], ['header', [...headers, ...authRow === null ? [] : [authRow]]]] as const) {
      for (const row of entries) if (row.kind === 'secret' && row.key.trim() && row.value && !externalVariable(row.value)) {
        secrets.push({ target, key: row.key.trim(), value: row === authRow ? `Bearer ${row.value}` : row.value })
      }
    }
    setSaving(true)
    try {
      const saved = await props.saveServer(server, revision, secrets)
      if (saved === null) return
      actions.editServer(saved, saved.revision)
      setSavedSignature(JSON.stringify(saved)); setEdited(false); setValidated(false)
      setEnvironment(rows(saved.env, saved.envRefs))
      const nextHeaders = headerDraft(saved)
      setHeaderState(nextHeaders); setAuth(nextHeaders.bearer === null ? 'none' : 'bearer')
      setBearer(nextHeaders.bearer ?? { id: randomUUID(), key: 'Authorization', kind: 'secret', value: '' })
      props.onSaved?.(saved)
      if (check) await props.onCheck(saved.id)
    } finally { setSaving(false) }
  }
  const remove = async () => { if (await props.deleteServer(server.id)) actions.closeServer(); setConfirmation(null) }
  return <div className={css.editorLayout}><form noValidate className={css.editorForm}
    onSubmit={(event) => { event.preventDefault(); void save(false) }}>
    <div className={pageCss.editorActions}><ActionIcon label={t('back')} disabled={disabled} onClick={() => { if (dirty) setConfirmation('back'); else actions.closeServer() }}><IconChevronLeftOutlineRegular size={16} /></ActionIcon>
      <div className={pageCss.actions}><Button size="sm" type="submit" variant="outline" disabled={disabled || unresolved}>{t('save')}</Button>
        <Button size="sm" variant="primary" disabled={disabled || unresolved} onClick={() => { void save(true) }}>{t('mcpSaveCheck')}</Button></div></div>
    {unresolved && <p className={css.error} role="alert">{t('mcpVariables')}</p>}
    <label className={css.field}>{t('name')}<input disabled={disabled} value={server.name} aria-label={t('name')} aria-invalid={!!shownErrors.name}
      onChange={(event) => { update({ name: event.target.value }) }} />{shownErrors.name && <small className={css.error} role="alert">{shownErrors.name}</small>}</label>
    <fieldset className={css.fieldGroup}><legend>{t('transport')}</legend><div className={css.transportChoices}>
      {(['stdio', 'streamable-http'] as const).map(transport => <label key={transport} className={css.transportChoice} data-selected={server.transport === transport}>
        <input type="radio" name={`${server.id}-transport`} value={transport} checked={server.transport === transport} disabled={disabled}
          onChange={() => { update({ transport }) }} />{transport === 'stdio' ? <IconCpuOutlineRegular size={18} /> : <IconGlobeOutlineRegular size={18} />}<span>{t(transport === 'stdio' ? 'stdio' : 'http')}</span></label>)}
    </div></fieldset>
    {server.transport === 'stdio' ? <>
      <label className={css.field}>{t('command')}<input disabled={disabled} value={server.command} placeholder={t('mcpCommandHint')}
        aria-label={t('command')} aria-invalid={!!shownErrors.command || externalVariable(server.command)}
        onChange={(event) => { update({ command: event.target.value }) }} />
      {shownErrors.command && <small className={css.error} role="alert">{shownErrors.command}</small>}</label>
      <fieldset className={css.fieldGroup}><legend>{t('args')}</legend><p className={css.help}>{t('mcpArgsHint')}</p>
        {argumentsValue.map((argument, index) => <div key={argument.id} className={css.argsRow}>
          <input disabled={disabled} value={argument.value}
            aria-label={`${t('args')} ${index + 1}`} aria-invalid={externalVariable(argument.value)} onChange={(event) => {
              const next = argumentsValue.map(value => value.id === argument.id ? { ...value, value: event.target.value } : value)
              setArguments(next); update({ args: next.map(value => value.value) })
            }} /><ActionIcon label={t('mcpRemoveArgument')} disabled={disabled} onClick={() => {
            const next = argumentsValue.filter(value => value.id !== argument.id)
            setArguments(next); update({ args: next.map(value => value.value) })
          }}><IconTrashOutlineRegular size={16} /></ActionIcon></div>)}
        <Button size="sm" disabled={disabled} onClick={() => { const next = [...argumentsValue, { id: randomUUID(), value: '' }]; setArguments(next); update({ args: next.map(value => value.value) }) }}><IconPlusOutlineRegular size={16} />{t('mcpAddArgument')}</Button>
      </fieldset>
      <ValueRows title={t('env')} entries={environment} disabled={disabled} errors={shownErrors} onChange={changeEnvironment} t={t} />
      <details className={css.advanced}><summary>{t('advanced')}</summary><label className={css.field}>{t('cwd')}<input disabled={disabled} value={server.cwd}
        aria-invalid={externalVariable(server.cwd)} onChange={(event) => { update({ cwd: event.target.value }) }} /></label></details>
    </> : <>
      <label className={css.field}>{t('url')}<input disabled={disabled} type="url" value={server.url} aria-label={t('url')} aria-invalid={!!shownErrors.url || externalVariable(server.url)}
        onChange={(event) => { update({ url: event.target.value }) }} />{shownErrors.url && <small className={css.error} role="alert">{shownErrors.url}</small>}</label>
      <label className={css.field}>{t('mcpAuth')}<Select disabled={disabled} aria-label={t('mcpAuth')} value={auth}
        options={[{ value: 'none', label: t('mcpNoAuth') }, { value: 'bearer', label: t('mcpBearer') }]} onChange={(value) => {
          const next = value as 'none' | 'bearer'; setAuth(next); sync(environment, headers, next === 'bearer' ? bearer : null)
        }} /></label>
      {auth === 'bearer' && <fieldset className={css.fieldGroup}><legend>{t('secret')}</legend>
        <label className={css.field}>{t('mcpValueType')}<Select disabled={disabled} value={bearer.kind} aria-label={`${t('secret')} ${t('mcpValueType')}`}
          options={(['secret', 'reference'] as const).map(kind => ({ value: kind,
            label: t(kind === 'secret' ? 'mcpSensitive' : 'mcpReference') }))}
          onChange={(kind) => { changeBearer({ ...bearer, kind: kind as ValueKind, value: '' }) }} /></label>
        <label className={css.field}>{t(bearer.kind === 'reference' ? 'mcpReference' : 'secret')}<input disabled={disabled}
          type={bearer.kind === 'reference' || externalVariable(bearer.value) ? 'text' : 'password'} autoComplete="new-password" value={bearer.value}
          aria-label={t(bearer.kind === 'reference' ? 'mcpReference' : 'secret')} aria-invalid={!!shownErrors[`${bearer.id}-value`] || externalVariable(bearer.value)}
          placeholder={bearer.kind === 'reference' ? t('mcpReferencePlaceholder') : ''}
          onChange={(event) => { changeBearer({ ...bearer, value: event.target.value }) }} />
        {shownErrors[`${bearer.id}-value`] && <small className={css.error} role="alert">{shownErrors[`${bearer.id}-value`]}</small>}</label>
        <p className={css.help}>{t('mcpBearerHint')}</p></fieldset>}
      <ValueRows title={t('headers')} entries={headers} disabled={disabled} errors={shownErrors} onChange={changeHeaders} t={t} />
    </>}
    <div className={css.toggle}><span>{t('enabled')}</span><Switch label={t('enabled')} disabled={disabled} checked={server.enabled} onChange={(enabled) => { update({ enabled }) }} /></div>
    {revision !== null && <ActionIcon label={t('remove')} className={css.danger} disabled={disabled} onClick={() => { setConfirmation('delete') }}><IconTrashOutlineRegular size={16} /></ActionIcon>}
  </form><aside className={css.checkPanel}>
    <McpCheckPanel {...status === undefined ? {} : { status }} t={t} checking={props.checking} cancel={props.cancelGeneration} />
    {dirty && revision !== null && <p className={css.help}>{t('mcpUnsavedCheck')}</p>}
    <Button variant="outline" disabled={disabled || dirty || revision === null} onClick={() => { void props.onCheck(server.id) }}>{t('test')}</Button>
  </aside>
  <Modal open={confirmation !== null} title={t(confirmation === 'delete' ? 'mcpDeleteHeading' : 'confirmDiscard')} closeLabel={t('close')}
    onClose={() => { setConfirmation(null) }} footer={<>
      <Button disabled={busy} onClick={() => { setConfirmation(null) }}>{t('cancel')}</Button>
      <Button variant="primary" disabled={busy} onClick={() => {
        if (confirmation === 'delete') void remove()
        else { actions.closeServer(); setConfirmation(null) }
      }}>{t(confirmation === 'delete' ? 'remove' : 'discard')}</Button></>}>
    <p>{t(confirmation === 'delete' ? 'mcpDeleteRoles' : 'discardHint')}</p>
  </Modal>
  </div>
}
