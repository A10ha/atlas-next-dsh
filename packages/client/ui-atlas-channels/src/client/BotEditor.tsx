/**
 * Bot 配置使用原生目录，凭据仅在当前表单中短暂存在。
 * @module
 */
import { useState } from 'react'
import { Button, Checkbox, Input, Select, Switch, Tooltip, IconRefreshOutlineRegular, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ChannelAuthorization, ChannelCatalog, ChannelNode } from '@deepseek-ai/dsh-atlas-channels/types'
import type { BotPanelProps } from './Panel.tsx'
import type { BotChoice, BotChoices } from './choices.ts'
import { PlatformLogo } from './PlatformLogo.tsx'
import { failureKey } from './locales.ts'
import css from './Panel.module.css'

type EditorProps = Pick<BotPanelProps, 't' | 'useWorkspaces' | 'loadChoices' | 'configureModels' | 'putNode' | 'presetLabel' | 'permissionLabel'> & {
  readonly node: ChannelNode
  readonly ifRevision: number | null
  readonly choices: BotChoices
  readonly busy: boolean
  readonly onChange: (node: ChannelNode) => void
  readonly onSaved: () => void
  readonly onClose: () => void
}

function retain(value: string, options: readonly BotChoice[], missingLabel = value): readonly BotChoice[] {
  return value !== '' && !options.some(option => option.value === value) ?
    [{ value, label: missingLabel, disabled: true }, ...options] : options
}

/**
 * 配置保存后停留在账号连接步骤，不隐式启动或选择其他模型。
 * @param props 已编辑节点与原生选择目录。
 * @returns 配置表单。
 */
export function BotEditor(props: EditorProps) {
  const { t, node, choices, busy } = props
  const workspaces = props.useWorkspaces(state => state.items)
  const [manualPath, setManualPath] = useState(false)
  const update = <K extends keyof ChannelNode>(key: K, value: ChannelNode[K]): void => { props.onChange({ ...node, [key]: value }) }
  const models = choices.models.map(model => ({ value: JSON.stringify([model.provider, model.model]), label: model.label }))
  const selectedModel = node.provider !== '' && node.model !== '' ? JSON.stringify([node.provider, node.model]) : ''
  const configured = choices.models.some(model => model.provider === node.provider && model.model === node.model)
  const knownPreset = choices.presets.some(preset => preset.value === node.agentPreset && !preset.disabled)
  const knownPermission = choices.permissions.some(permission => permission.value === node.permissionPreset)
  const presets = choices.presets.map(option => ({ ...option, label: props.presetLabel(option.value, option.name) }))
  const permissions = choices.permissions.map(option => ({ ...option, label: props.permissionLabel(option.value, option.name) }))
  const valid = node.name.trim() !== '' && (node.globalWorkspace || node.cwd !== '') && configured && knownPreset && knownPermission
  return <form className={css.editor} onSubmit={(event) => {
    event.preventDefault()
    if (!valid || busy) return
    void props.putNode({ node, ifRevision: props.ifRevision }).then((ok) => { if (ok) props.onSaved() })
  }}>
    <div className={css.editorHeading}><PlatformLogo platform={node.platform} /><h2>{t(props.ifRevision === null ? 'stepConfigure' : 'configuration')}</h2>
      <Tooltip label={t('refresh')} portal><Button variant="ghost" size="sm" aria-label={t('refresh')} disabled={busy || choices.status === 'loading'} onClick={() => { void props.loadChoices() }}><IconRefreshOutlineRegular size={16} /></Button></Tooltip></div>
    {choices.status === 'error' && <p className={css.notice} role="alert">{t('directoriesFailed')}</p>}
    <fieldset disabled={busy} className={css.fields}>
      <label>{t('name')}<Input required value={node.name} onChange={(event) => { update('name', event.target.value) }} /></label>
      <label>{t('cwd')}{manualPath && !node.globalWorkspace ? <Input required value={node.cwd} onChange={(event) => { update('cwd', event.target.value) }} /> :
        <Select required aria-label={t('cwd')} value={node.globalWorkspace ? 'global' : node.cwd} placeholder={t('choose')} onChange={(value) => {
          props.onChange(value === 'global' ? { ...node, globalWorkspace: true, permissionPreset: 'read-only' } : { ...node, globalWorkspace: false, cwd: value })
        }} options={[{ value: 'global', label: t('globalWorkspace'), disabled: !choices.permissions.some(permission => permission.value === 'read-only') }, ...retain(node.cwd, workspaces.map(workspace => ({ value: workspace.path, label: workspace.title || workspace.path })))]} />}
      <Button variant="ghost" size="sm" className={css.inlineLink} onClick={() => { if (node.globalWorkspace) { props.onChange({ ...node, globalWorkspace: false }); setManualPath(true) } else setManualPath(!manualPath) }}>{t(manualPath && !node.globalWorkspace ? 'chooseExisting' : 'customPath')}</Button></label>
      {node.globalWorkspace && <p className={`${css.wideField} ${css.hint}`}>{t('globalWorkspaceHint')}</p>}
      <label className={css.wideField}>{t('model')}<Select required aria-label={t('model')} value={selectedModel} placeholder={t('chooseModel')} onChange={(value) => {
        const selection = choices.models.find(model => JSON.stringify([model.provider, model.model]) === value)
        if (selection) props.onChange({ ...node, provider: selection.provider, model: selection.model })
      }} options={retain(selectedModel, models, t('unavailable', { name: `${node.provider} / ${node.model}` }))} /></label>
      {choices.models.length === 0 && choices.status !== 'loading' && <div className={css.wideField}>
        <p className={css.hint}>{t('noModels')}</p>
        {props.configureModels !== undefined && <Button variant="outline" size="sm" onClick={props.configureModels}>{t('modelSettings')}</Button>}
      </div>}
      <label>{t('preset')}<Select required aria-label={t('preset')} value={node.agentPreset} placeholder={t('choose')} onChange={(value) => { update('agentPreset', value) }} options={retain(node.agentPreset, presets, t('unavailable', { name: props.presetLabel(node.agentPreset) }))} /></label>
      <label>{t('permission')}<Select required disabled={node.globalWorkspace === true} aria-label={t('permission')} value={node.permissionPreset} placeholder={t('choose')} onChange={(value) => { update('permissionPreset', value) }} options={retain(node.permissionPreset, permissions, t('unavailable', { name: props.permissionLabel(node.permissionPreset) }))} /></label>
      <div className={`${css.wideField} ${css.switchGroup}`}>
        <label className={css.switchSetting}><span>{t('enabled')}</span><Switch label={t('enabled')} checked={node.enabled} disabled={busy} onChange={(value) => { update('enabled', value) }} /></label>
      </div>
    </fieldset>
    <details className={css.advanced}><summary>{t('advanced')}</summary><fieldset disabled={busy} className={css.fields}>
      <label className={css.wideField}>{t('persona')}<textarea value={node.persona} onChange={(event) => { update('persona', event.target.value) }} /></label>
      <div className={css.wideField}><Checkbox label={t('allTools')} checked={node.toolAllow === null} onChange={(value) => { update('toolAllow', value ? null : []) }} /></div>
      {node.toolAllow !== null && <label className={css.wideField}>{t('tools')}<textarea value={node.toolAllow.join('\n')} onChange={(event) => { update('toolAllow', event.target.value.split('\n').map(value => value.trim()).filter(Boolean)) }} /></label>}
      <label>{t('transport')}<Select aria-label={t('transport')} value={node.transport} onChange={(value) => { update('transport', value as ChannelNode['transport']) }} options={[{ value: 'native', label: t('native') }, { value: 'abp', label: t('abp') }]} /></label>
      <label>{t('maxInflight')}<Input type="number" min={1} max={64} value={node.maxInflight} onChange={(event) => { update('maxInflight', Number(event.target.value)) }} /></label>
      <label>{t('apiOrigin')}<Input required value={node.apiOrigin} onChange={(event) => { update('apiOrigin', event.target.value) }} /></label>
      <label>{t('tokenOrigin')}<Input required value={node.tokenOrigin} onChange={(event) => { update('tokenOrigin', event.target.value) }} /></label>
      {(node.platform === 'qq_official' || node.platform === 'qq_official_webhook') && <label>{t('appId')}<Input value={node.appId} onChange={(event) => { update('appId', event.target.value) }} /></label>}
      {node.platform === 'qq_official_webhook' && <label>{t('publicKey')}<Input value={node.publicKey} onChange={(event) => { update('publicKey', event.target.value) }} /></label>}
      {node.platform === 'wecom_ai_bot' && <label>{t('receiveId')}<Input value={node.receiveId} onChange={(event) => { update('receiveId', event.target.value) }} /></label>}
    </fieldset></details>
    <footer className={css.editorFooter}><Button variant="ghost" disabled={busy} onClick={props.onClose}>{t('keep')}</Button><Button type="submit" variant="primary" disabled={busy || !valid || choices.status === 'loading'}>{t('save')}</Button></footer>
  </form>
}

type CredentialsProps = Pick<BotPanelProps, 't' | 'putCredentials' | 'startAuthorization' | 'cancelAuthorization' | 'submitAuthorizationCode'> & {
  readonly node: ChannelNode
  readonly catalog: ChannelCatalog
  readonly busy: boolean
}

/**
 * 授权二维码、验证码和手工凭据属于已保存 Bot。
 * @param props 当前 Bot 与 Host 授权状态。
 * @returns 账号连接表单。
 */
export function BotCredentials({ node, catalog, busy, t, ...actions }: CredentialsProps) {
  const [credentials, setCredentials] = useState<Record<string, string>>({})
  const [code, setCode] = useState('')
  const authorization: ChannelAuthorization | undefined = catalog.authorizations.find(value => value.nodeId === node.id)
  const active = authorization !== undefined && ['waiting', 'scanned', 'waiting-code'].includes(authorization.status)
  const presence = catalog.credentialPresence[node.id] ?? {}
  const fields = node.transport === 'abp' ? ['abp_token'] as const : node.platform === 'weixin_oc' ? ['bot_token'] as const :
    node.platform === 'wecom_ai_bot' ? ['token', 'aes_key'] as const : ['secret'] as const
  const form = <form className={css.credentialForm} onSubmit={(event) => {
    event.preventDefault()
    void actions.putCredentials({ nodeId: node.id, values: credentials, remove: [] }).then((ok) => { if (ok) setCredentials({}) })
  }}>
    <fieldset disabled={busy} className={css.fields}>{fields.map(field => <label key={field}>{t(field)}<Input type="password" autoComplete="off" value={credentials[field] ?? ''} placeholder={t(presence[field] ? 'credentialSaved' : 'credentialMissing')}
      onChange={(event) => { setCredentials({ ...credentials, [field]: event.target.value }) }} /></label>)}</fieldset>
    <div className={css.row}><Tooltip label={t('credentialHint')} openOnClick portal><Button variant="ghost" size="sm" aria-label={t('credentials')}><IconInfoOutlineRegular size={16} /></Button></Tooltip><Button type="submit" variant="outline" size="sm" disabled={busy || !Object.values(credentials).some(value => value.trim() !== '')}>{t('saveCredentials')}</Button></div>
  </form>
  return <section className={css.block} aria-label={t('credentials')}><div className={css.row}><h3>{t('credentials')}</h3><span className={css.hint}>{t(fields.every(field => presence[field]) ? 'credentialSaved' : 'credentialMissing')}</span></div>
    {node.platform === 'weixin_oc' && node.transport === 'native' ? <>
      {active && authorization.qrCodeDataUrl !== '' && <div className={css.authorization}><img className={css.qr} src={authorization.qrCodeDataUrl} alt={t('qrLabel')} width="176" height="176" /><div><h3>{t('qrLabel')}</h3><p role="status">{t(`auth.${authorization.status}`)}</p>{authorization.expiresAt > 0 && <p className={css.hint}>{t('qrExpires', { time: new Date(authorization.expiresAt).toLocaleTimeString() })}</p>}
        <div className={css.actions}><Button size="sm" variant="outline" disabled={busy} onClick={() => { void actions.startAuthorization(node.id) }}>{t('refreshQr')}</Button><Button size="sm" disabled={busy} onClick={() => { void actions.cancelAuthorization(node.id) }}>{t('cancelAuthorization')}</Button></div></div></div>}
      {authorization?.status === 'waiting-code' && <form className={css.codeForm} onSubmit={(event) => { event.preventDefault(); void actions.submitAuthorizationCode(node.id, code).then((ok) => { if (ok) setCode('') }) }}><label>{t('code')}<Input required autoComplete="one-time-code" value={code} onChange={(event) => { setCode(event.target.value) }} /></label><Button type="submit" variant="outline" disabled={busy || code.trim() === ''}>{t('submitCode')}</Button></form>}
      {!active && <div className={css.actions}>{authorization && <span className={authorization.status === 'error' ? css.error : css.hint} role="status">{t(`auth.${authorization.status}`)}</span>}<Button variant="outline" disabled={busy} onClick={() => { void actions.startAuthorization(node.id) }}>{t(presence.bot_token ? 'reauthorize' : 'authorize')}</Button></div>}
      {authorization?.error && <p className={css.error} role="alert">{t(failureKey(authorization.error))}<code className={css.errorCode}>{authorization.error}</code></p>}
      <details className={css.advanced}><summary>{t('manualAuth')}</summary>{form}</details>
    </> : form}
  </section>
}
