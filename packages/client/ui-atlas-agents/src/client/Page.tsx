/** 配置中心使用同一角色草稿连接资源管理与原生试用。 @module */
import { useEffect, useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, IconSparkleRegular, Select, Toast, IconPlusOutlineRegular, IconChevronLeftOutlineRegular, IconLoadingOutlineRegular, IconCheckOutlineRegular, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { Role, RoleId, RoleCheck, McpServer, McpId, McpStatus, ManagedSkill, SkillImportPreview } from '@deepseek-ai/dsh-atlas-agents/types'
import type { createConfigViewStore, ConfigTab, ConfigView, McpSecretWrite } from './view-store.ts'
import type { McpCatalogPage, McpSourceScan, McpSourceSelection, SkillMarketId, SkillMarketPage, SkillMarketPreview, SkillMarketPreviewId, SkillTrashId, TrashedSkill } from '@deepseek-ai/dsh-atlas-agents/types'
import type { ModelChoices } from './models.ts'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { McpManager } from './McpManager.tsx'
import { SkillManager } from './SkillManager.tsx'
import { ConfigModal as Modal } from './ConfigModal.tsx'
import { ActionIcon } from './ActionIcon.tsx'
import { RoleEditor } from './RoleEditor.tsx'
import { RoleCollection } from './RoleCollection.tsx'
import type { ConfigKey } from './locales.ts'
import rolesCss from './Roles.module.css'
import css from './Page.module.css'

const roleIssueHints = new Map<string, ConfigKey>([
  ['credential-required', 'credentialHint'],
  ['skill-tool-disabled', 'roleSkillDisabled'],
  ['mcp-role-policy-unavailable', 'stockMcpPolicy'],
])

/** UI 只接收业务数据与窄操作。 */
export interface ConfigInjected {
  hooks: { models: HostObservable<ModelChoices> }
  saveRole: (role: Role, revision: number | null) => Promise<Role | null>
  makeDefault: (id: RoleId) => Promise<void>
  removeRole: (id: RoleId) => Promise<boolean>
  checkRole: (role: Role) => Promise<RoleCheck | null>
  generate: (instruction: string, route: string, base: Role | null) => Promise<Role | null>
  cancelGeneration: () => void
  trial: (role: Role) => void
  readSkill: (skill: ManagedSkill) => Promise<string | null>
  saveSkill: (name: string, document: string, previous: string | null) => Promise<boolean>
  deleteSkill: (name: string, previous: string) => Promise<boolean>
  enableSkill: (name: string, enabled: boolean) => Promise<boolean>
  previewSkillImport: (path: string) => Promise<SkillImportPreview | null>
  importSkill: (path: string, fingerprint?: string) => Promise<string | null>
  saveDirectories: (paths: string[]) => Promise<boolean>
  saveServer: (server: McpServer, revision: number | null, secrets: McpSecretWrite[]) => Promise<McpServer | null>
  deleteServer: (id: McpId) => Promise<boolean>
  testServer: (id: McpId) => Promise<McpStatus | null>
  previewServers: (document: string, format?: 'json' | 'toml') => Promise<McpServer[] | null>
  scanMcpSources: () => Promise<McpSourceScan | null>
  previewMcpSource: (selection: McpSourceSelection) => Promise<McpServer | null>
  browseMcpCatalog: (request: { query: string; cursor?: string; refresh?: boolean }) => Promise<McpCatalogPage | null>
  browseSkillMarket: (request: { query: string; cursor?: string; refresh?: boolean }) => Promise<SkillMarketPage | null>
  previewMarketSkill: (id: SkillMarketId) => Promise<SkillMarketPreview | null>
  importMarketSkill: (request: { id: SkillMarketPreviewId; fingerprint: string }) => Promise<string | null>
  releaseMarketSkill: (id: SkillMarketPreviewId) => Promise<void>
  trashedSkills: () => Promise<TrashedSkill[] | null>
  restoreSkill: (id: SkillTrashId) => Promise<string | null>
  configureModels?: (() => void) | undefined
  openPlugins?: (() => void) | undefined
}
/** 插槽提供资源订阅、词典和跨页面草稿。 */
export type ConfigPageProps = PropsRuntime<'main'> & PropsRenderFactories & PropsLocale<'atlas.agents'> & PropsStore<ReturnType<typeof createConfigViewStore>> & InjectFace<ConfigInjected>

function newRole(): Role {
  return { id: `role-${randomUUID()}` as RoleId, revision: 0, name: '', description: '', prompt: '', template: 'standard', capabilities: ['read', 'web', 'skills'], skills: { mode: 'all', names: [] }, mcp: { mode: 'none', names: [] }, delegates: [], enabled: true, advanced: false }
}

/** 配置中心主页面。 @param props 框架属性与业务动作。 @returns 角色、Skill 和 MCP 的完整编辑流程。 */
export function ConfigPage(props: ConfigPageProps) {
  const { t, actions } = props
  const state = props.useStore(value => value)
  const cwd = props.useSessions(value => Object.values(value.byId).find(session => (session.retainedBy.mainView ?? 0) > 0)?.cwd)
  const resource = props.useResource<'atlas-agent-config'>(`dsh-resource://atlas-agent-config/current${cwd === undefined ? '' : `?cwd=${encodeURIComponent(cwd)}`}`)
  const models = props.useModels(value => value)
  const catalog = resource.value
  const [check, setCheck] = useState<{ draft: string; result: RoleCheck } | null>(null)
  const [confirmation, setConfirmation] = useState<{ kind: 'discard' | 'delete'; run: () => void } | null>(null)
  const generation = useRef(0)
  const content = useRef<HTMLDivElement>(null)
  useEffect(() => () => { generation.current++; props.cancelGeneration() }, [props.cancelGeneration])
  const role = state.role
  const builtInMode = role !== null && catalog?.builtInRoleIds?.includes(role.id) === true
  const checkDraft = state.tab === 'roles' && role !== null ? JSON.stringify({ role, catalog }) : ''
  const change = (patch: Partial<Role>) => {
    if (role !== null && !state.busy) { actions.changeRole({ ...role, ...patch }); setCheck(null) }
  }
  const cancel = () => { generation.current++; props.cancelGeneration() }
  const closeGeneration = () => { cancel(); actions.ai(false); actions.proposal(null) }
  const generate = () => {
    const request = ++generation.current
    void props.generate(state.instruction, state.model || models.default, role).then((value) => {
      if (value !== null && request === generation.current) actions.proposal(value)
    })
  }
  const leave = () => {
    const saved = catalog?.roles.find(value => value.id === role?.id)
    if (role !== null && JSON.stringify(saved) !== JSON.stringify(role)) setConfirmation({ kind: 'discard', run: () => { actions.closeRole() } })
    else actions.closeRole()
  }
  const save = async (tryIt: boolean) => {
    if (role === null || builtInMode) return
    const result = await props.saveRole(role, state.roleRevision)
    if (result !== null) { actions.editRole(result, result.revision); if (tryIt) props.trial(result) }
  }
  const tab = (value: ConfigTab) => {
    if (state.busy) return
    if (value === 'plugins' && props.openPlugins !== undefined) { props.openPlugins(); return }
    actions.tab(value); setCheck(null)
    if (content.current !== null) content.current.scrollTop = 0
  }
  return <section className={css.page} data-atlas-agents="" data-role-editor={state.tab === 'roles' && role !== null || undefined} data-plugins={state.tab === 'plugins' || undefined}>
    <nav className={css.tabs} aria-label={t('resources')}>{(['roles', 'skills', 'mcp', 'plugins'] as const).map(value => <button type="button" key={value} aria-current={state.tab === value ? 'page' : undefined} disabled={state.busy} onClick={() => { tab(value) }}>{t(value)}</button>)}</nav>
    <div ref={content} className={css.content} data-config-body hidden={state.tab === 'plugins'}>
      {state.tab === 'roles' && <header className={css.header}><div><h1>{role === null ? t('roles') : role.name || t('newRole')}</h1></div>
        <div className={css.actions}>{role === null && <><ActionIcon label={t('aiCreate')} disabled={state.busy} onClick={() => { actions.ai(true) }}><IconSparkleRegular size={16} /></ActionIcon><Button size="sm" variant="primary" disabled={state.busy} onClick={() => { actions.editRole(newRole(), null) }}><IconPlusOutlineRegular size={16} />{t('newRole')}</Button></>}
          {role !== null && <ActionIcon label={t('back')} disabled={state.busy} onClick={leave}><IconChevronLeftOutlineRegular size={16} /></ActionIcon>}
        </div></header>}

      {resource.status === 'failed' && <p className={css.warning} role="alert">{t('stale')}</p>}
      {catalog === undefined ? <div className={css.empty}><IconLoadingOutlineRegular size={24} aria-label={t('loading')} /></div> : <>
        {state.tab === 'roles' && <>
          {(state.ai || state.proposal !== null) && <section className={css.aiPanel}><div className={css.row}><h2>{t('aiTitle')}</h2><ActionIcon label={t('close')} onClick={closeGeneration}><IconCloseOutlineRegular size={16} /></ActionIcon></div>
            <textarea aria-label={t('aiTitle')} disabled={state.busy} placeholder={t('aiHint')} rows={3} value={state.instruction} onChange={(event) => { actions.instruction(event.target.value) }} />
            <div className={css.row}><Select aria-label={t('model')} disabled={state.busy} value={state.model || models.default} placeholder={t('model')} options={models.items} onChange={actions.model} />
              <div className={css.actions}>{state.busy ? <Button onClick={cancel}>{t('cancel')}</Button> : <Button variant="primary" disabled={!state.instruction.trim() || !(state.model || models.default)} onClick={generate}><IconSparkleRegular size={16} />{t('generate')}</Button>}</div></div>
            {models.partial && <p className={css.warning} role="alert">{t('modelPartial')}</p>}
            {models.items.length === 0 && <p>{t('modelUnavailable')} {props.configureModels !== undefined &&
              <Button size="sm" disabled={state.busy} onClick={props.configureModels}>{t('configureModels')}</Button>}</p>}
            {state.proposal !== null && <div className={css.proposal}><h3>{t('reviewDraft')}</h3><p>{t('generatedHint')}</p><strong>{state.proposal.name}</strong><p>{state.proposal.description}</p><pre>{state.proposal.prompt}</pre>
              <div className={css.chips}>{state.proposal.capabilities.map(cap => <span key={cap}>{t(`cap.${cap}`)}</span>)}</div>
              <p><strong>{t('template')}</strong>: {t(state.proposal.template === 'standard' ? 'native' : state.proposal.template)}</p>
              <p><strong>{t('skills')}</strong>: {t(state.proposal.skills.mode)} {state.proposal.skills.names.join(', ')}</p>
              <p><strong>{t('mcp')}</strong>: {t(state.proposal.mcp.mode)} {state.proposal.mcp.names.map(id => catalog.resources.servers.find(server => server.id === id)?.name ?? id).join(', ')}</p>
              {state.proposal.capabilities.includes('delegate') && <p><strong>{t('delegates')}</strong>: {state.proposal.delegates.length === 0 ? t('inheritDelegate') : state.proposal.delegates.map(id => catalog.roles.find(value => value.id === id)?.name ?? id).join(', ')}</p>}
              <div className={css.actions}><Button variant="primary" disabled={state.busy} onClick={() => { const proposal = state.proposal; if (proposal !== null) actions.editRole(proposal, state.roleRevision) }}>{t('applyDraft')}</Button>
                {role !== null && <Button variant="outline" disabled={state.busy} onClick={() => { if (state.proposal !== null) { change({ prompt: state.proposal.prompt }); actions.proposal(null); actions.ai(false) } }}>{t('roleApplyPrompt')}</Button>}<Button disabled={state.busy} onClick={() => { actions.proposal(null) }}>{t('discard')}</Button></div>
            </div>}
          </section>}
          {role === null ? <RoleCollection t={t} catalog={catalog} search={state.search} busy={state.busy}
            onSearch={actions.search} onEdit={(value) => { setCheck(null); actions.editRole(value, value.revision) }}
            onCopy={(value) => { setCheck(null); actions.editRole({ ...value, id: `role-${randomUUID()}` as RoleId, revision: 0, name: `${value.name} · ${t('roleCopySuffix')}`, advanced: false }, null) }}
            onDefault={(value) => { void props.makeDefault(value.id) }} onTrial={props.trial} />
            : <><RoleEditor t={t} role={role} catalog={catalog}
              busy={state.busy} saved={state.roleRevision !== null}
              onChange={change} onGenerate={() => { actions.ai(true) }} onManage={tab}
              onDelete={() => { setConfirmation({ kind: 'delete', run: () => { void props.removeRole(role.id).then((ok) => { if (ok) actions.closeRole() }) } }) }} />
            <footer className={rolesCss.footer}>
              {check !== null && check.draft === checkDraft && <div className={rolesCss.feedback} data-ready={check.result.ready} role="status">
                {check.result.ready ? <><IconCheckOutlineRegular size={16} />{t('ready')}</> : <div>{t('missing')}<ul>{[...new Map(check.result.issues.map(issue => [`${issue.code}:${issue.resource}`, issue])).values()].map((issue) => {
                  const hint = roleIssueHints.get(issue.code) ?? 'unavailable'
                  return <li key={`${issue.code}:${issue.resource}`}>{catalog.roles.find(value => value.id === issue.resource)?.name ?? catalog.resources.servers.find(value => value.id === issue.resource)?.name ?? (issue.resource || t('skills'))}: {t(hint)}</li>
                })}</ul></div>}
              </div>}
              <div className={rolesCss.footerInfo}><Button size="sm" disabled={state.busy} onClick={() => {
                const draft = checkDraft
                void props.checkRole(role).then((result) => { if (result !== null) setCheck({ draft, result }) })
              }}><IconCheckOutlineRegular size={16} />{t('check')}</Button></div>
              <div className={rolesCss.actions}>{builtInMode
                ? <Button variant="primary" disabled={state.busy || !role.enabled} onClick={() => { props.trial(role) }}>{t('trial')}</Button>
                : <><Button variant="outline" disabled={state.busy || !role.name.trim()} onClick={() => { void save(false) }}>{t('save')}</Button>
                  <Button variant="primary" disabled={state.busy || !role.name.trim() || !role.enabled} onClick={() => { void save(true) }}>{t('saveTrial')}</Button></>}</div>
            </footer></>}

        </>}
        <div hidden={state.tab !== 'mcp'}><McpManager {...props} catalog={catalog} /></div>
      </>}
      <div hidden={state.tab !== 'skills'}><SkillManager {...props} catalog={catalog} onRole={(selected) => {
        setCheck(null)
        if (selected === null) tab('roles'); else actions.editRole(selected, selected.revision)
      }} /></div>
    </div>
    {state.tab === 'plugins' && <div className={css.pluginPanel}>{props.renderFactorySlot('plugins.manager', { embedded: true })}</div>}
    <Modal open={confirmation !== null} title={t(confirmation?.kind === 'delete' ? 'roleDeleteHeading' : 'confirmDiscard')} closeLabel={t('close')} onClose={() => { setConfirmation(null) }} footer={<><Button onClick={() => { setConfirmation(null) }}>{t('cancel')}</Button><Button variant="primary" onClick={() => { confirmation?.run(); setConfirmation(null) }}>{t(confirmation?.kind === 'delete' ? 'remove' : 'confirmDiscard')}</Button></>}><p>{t(confirmation?.kind === 'delete' ? 'roleDeleteHint' : 'discardHint')}</p></Modal>

  </section>
}

/** 全局反馈随页面关闭仍然可见。 @param props 框架词典及共享操作状态。 @returns 操作 Toast。 */
export function ConfigNotice({ useConfigView, dismiss }: { useConfigView: ConfigPageProps['useStore']; dismiss: () => void }) {
  const notice = useConfigView(value => value.notice)
  return notice === null ? null : <Toast key={notice.id} text={notice.message} {...notice.error ? {} : { tone: 'success' as const }} onDone={dismiss} />
}

/** 返回角色编辑的原生会话入口。 @param props 会话状态和返回动作。 @returns 试用会话的返回操作。 */
export function ReturnToRole({ useSession, useConfigView, open, compact, t }: PropsRuntime<'conversation.session.header.utilities' | 'conversation.input.left'> & PropsLocale<'atlas.agents'> & InjectFace<{ hooks: { configView: HostObservable<ConfigView> }; open: () => void; compact: boolean }>) {
  const session = useSession(value => value.sessionId)
  const isTrial = useConfigView(value => value.trials.includes(session))
  if (!isTrial) return null
  return compact
    ? <ActionIcon label={t('backEditor')} onClick={open}><IconChevronLeftOutlineRegular size={16} /></ActionIcon>
    : <Button size="sm" onClick={open}>{t('backEditor')}</Button>
}
