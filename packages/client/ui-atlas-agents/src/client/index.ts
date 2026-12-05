/**
 * 角色与资源通过原生 main/会话插槽组合。
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { IconAgentPresetOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { RoleCatalog, Role, McpServer } from '@deepseek-ai/dsh-atlas-agents/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-atlas-agents/remote'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { AutomationRoleField } from './AutomationRoleField.tsx'
import { ConfigPage, ConfigNotice, ReturnToRole, type ConfigInjected } from './Page.tsx'
import { createConfigViewStore, type ConfigTab } from './view-store.ts'
import { Models } from './models.ts'
import { en, zh, type ConfigKey } from './locales.ts'
import { FollowUp } from './FollowUp.tsx'

class ConfigActionFailure extends Error {
  constructor(readonly label: ConfigKey) { super(label) }
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'atlas.agents': ConfigKey }
  interface ResourceProtocolMap { 'atlas-agent-config': RoleCatalog }
}

/** 页面仅通过已声明服务进行数据读取与导航。 */
export const inject = ['slots', 'locale', 'remote', 'remote.atlasRoles', 'remote.atlasResources', 'remote.session', 'resources', 'layout', 'uiWorkspace', 'pluginNavigation', 'sessions', 'workspaces']

/**
 * 注册共享资源与草稿，保持原生聊天和设置外壳。
 * @param ctx 客户端插件上下文。
 */
export function apply(ctx: Context): void { assemble(ctx, false) }

/**
 * 通过原版的插件列表与角色页面装配资源管理。
 * @param ctx 客户端插件上下文。
 */
export function applyForStockHost(ctx: Context): void { assemble(ctx, true) }

function assemble(ctx: Context, stockHost: boolean): void {
  ctx.effect(() => ctx.locale.register('atlas.agents', { en, zh }))
  ctx.inject(['remote.atlasSuggestions'], (scope) => {
    const generate = async (sessionId: Parameters<typeof scope.remote.atlasSuggestions.generate>[0], turn: number, signal: AbortSignal) => {
      const result = await scope.remote.atlasSuggestions.generate(sessionId, turn, signal)
      if (!result.ok) {
        if (result.error.code === 'gateway/cancelled' || result.error.code === 'remote-access/denied') return undefined
        throw new Error(result.error.code)
      }
      return result.value ?? undefined
    }
    if (stockHost) {
      scope.slots.inject('conversation.composer.dock', () => scope.slots.register({ name: 'conversation.composer.dock',
        id: 'atlas-follow-up', order: 1, locale: 'atlas.agents', inject: () => ({ generate }) }, FollowUp))
    } else {
      scope.on('conversation/request-follow-up', generate)
    }
  })
  const t = ctx.locale.bind('atlas.agents'), roles = ctx.remote.atlasRoles, resources = ctx.remote.atlasResources
  const models = new Models(ctx.remote.session)
  const panel = 'atlas-agents' as MainPanelId
  // 原版宿主只提供插件列表入口，集成宿主还可注册嵌入页面。
  const navigation: Pick<Context['pluginNavigation'], 'openList'> & Partial<Pick<Context['pluginNavigation'], 'registerDestination'>> =
    ctx.pluginNavigation
  const registerDestination = navigation.registerDestination?.bind(navigation)
  const handle = createConfigViewStore(), instance = handle.create(), store: typeof handle = { ...handle, create: () => instance }
  let generation: AbortController | undefined, closed = false, noticeId = 0
  const isClosed = () => closed
  const currentCwd = () => Object.values(ctx.sessions.list.getSnapshot().byId).find(session => (session.retainedBy.mainView ?? 0) > 0)?.cwd
  const unwrap = <T>(result: RemoteResult<T>): T => {
    if (result.ok) return result.value
    const failure = result.error
    if (failure.code === 'gateway/cancelled') throw new ConfigActionFailure('cancel')
    if (failure.code === 'atlas-config/invalid') {
      const messages: Record<string, ConfigKey> = { conflict: 'conflictHint', 'credential-required': 'credentialHint',
        'skill-role-policy-unavailable': 'stockSkillPolicy', 'skill-global-policy-unavailable': 'stockSkillPolicy',
        'mcp-role-policy-unavailable': 'stockMcpPolicy',
        'builtin-mode': 'builtInModeHint', 'builtin-mode-default': 'builtInModeDefaultHint',
        'skill-import-invalid': 'skillImportInvalid', 'skill-exists': 'skillExists', 'invalid-directory': 'skillDirectoryInvalid',
        'invalid-skill-name': 'skillNameInvalid', 'skill-not-found': 'skillNotFound',
        'invalid-mcp-document': 'invalidJson', 'skill-trash-invalid': 'skillTrashInvalid',
        'catalog-query-short': 'catalogQueryShort', 'catalog-network': 'catalogNetwork', 'catalog-rate-limited': 'catalogRateLimited',
        'catalog-invalid-response': 'catalogInvalid', 'catalog-too-large': 'catalogTooLarge', 'catalog-expired': 'catalogExpired',
        'catalog-unsupported-download': 'catalogUnsupportedDownload',
        'unsupported-transport': 'mcpUnsupportedTransport', 'invalid-connection': 'mcpInvalidConfig', 'default-role': 'defaultRoleHint', 'invalid-generation': 'invalidGenerationHint', 'minimal-template-capabilities': 'minimalHint', 'invalid-skill': 'invalidSkillHint' }
      throw new ConfigActionFailure(messages[failure.details.code] ?? 'failed')
    }
    throw failure
  }
  const reportFailure = (error: unknown, fallback: ConfigKey = 'failed') => {
    if (!isClosed() && !(error instanceof ConfigActionFailure && error.label === 'cancel')) {
      instance.actions.notice({ id: ++noticeId, error: true, message: t(error instanceof ConfigActionFailure ? error.label : fallback) })
    }
  }
  const operation = async <T>(run: () => Promise<T>, success: ConfigKey | false = 'saved'): Promise<T | null> => {
    if (closed || instance.getSnapshot().busy) return null
    instance.actions.busy(true)
    try {
      const result = await run()
      if (!isClosed() && success !== false) instance.actions.notice({ id: ++noticeId, error: false, message: t(success) })
      return result
    } catch (error) {
      reportFailure(error)
      return null
    } finally { if (!isClosed()) instance.actions.busy(false) }
  }
  const cancellable = <T>(run: (signal: AbortSignal) => Promise<RemoteResult<T>>) => operation(async () => {
    generation = new AbortController()
    try { return unwrap(await run(generation.signal)) }
    finally { generation = undefined }
  }, false)
  const open = (tab: ConfigTab) => { instance.actions.tab(tab); ctx.layout.selectPanel(panel) }
  const split = (value: string) => {
    const result: unknown = JSON.parse(value)
    if (!Array.isArray(result) || result.length !== 2 || typeof result[0] !== 'string' || typeof result[1] !== 'string') throw new Error('Invalid model route')
    return { provider: result[0], model: result[1] }
  }
  ctx.effect(() => ctx.resources.register<'atlas-agent-config'>({
    protocol: 'atlas-agent-config',
    async *open(address, { signal }) {
      const cwd = new URL(address).searchParams.get('cwd') ?? undefined
      const stream = ctx.remote.$stream<RoleCatalog>({ name: 'Atlas role catalog', open: stop => roles.followCatalog(cwd, stop), ended: () => new Error('Role catalog ended') })
      const abort = () => { void stream.dispose() }
      signal.addEventListener('abort', abort, { once: true })
      try { for await (const frame of stream) { if (signal.aborted) return; yield { ok: true, value: frame.value }; frame.accept() } }
      finally { signal.removeEventListener('abort', abort); await stream.dispose() }
    },
  }))
  const injected: ConfigInjected = {
    hooks: { models: models.source },
    saveRole: (role, ifRevision) => operation(async () => unwrap(await roles.save({ role, ifRevision }))),
    makeDefault: async (id) => { await operation(async () =>{  unwrap(await roles.makeDefault(id)) }, 'roleDefaultSaved') },
    removeRole: async id => (await operation(async () =>{  unwrap(await roles.deleteRole(id)) }, 'roleDeleted')) !== null,
    checkRole: role => operation(async () => unwrap(await roles.check(role, currentCwd())), false),
    generate: (instruction, route, base) => operation(async () => {
      generation = new AbortController()
      try {
        const cwd = currentCwd()
        const request = { instruction, ...split(route), base, ...(cwd === undefined ? {} : { cwd }) }
        return unwrap(await roles.generate(request, generation.signal))
      }
      finally { generation = undefined }
    }, false),
    cancelGeneration: () => { generation?.abort() },
    trial: (role: Role) => { void operation(async () => {
      instance.actions.editRole(role, role.revision)
      const sessions = Object.values(ctx.sessions.list.getSnapshot().byId)
      const current = sessions.find(session => (session.retainedBy.mainView ?? 0) > 0)
      const workspaces = ctx.workspaces.list.getSnapshot().items
      const workspace = workspaces.find(value => current !== undefined && value.sessionIds.includes(current.id)) ?? workspaces[0]
      if (workspace === undefined) throw new ConfigActionFailure('workspaceHint')
      const check = unwrap(await roles.check(role, workspace.path))
      if (!check.ready) throw new ConfigActionFailure('missing')
      const id = await ctx.uiWorkspace.connectWorkspace(workspace.workspaceId, { agentPreset: role.id })
      instance.actions.trial(id)
      ctx.uiWorkspace.openSession(id)
    }, false) },
    readSkill: skill => operation(async () => unwrap(await resources.readSkill(skill.path, currentCwd())), false),
    saveSkill: async (name, document, previous) =>
      (await operation(async () => unwrap(await resources.saveSkill({ name, document, previous })))) !== null,
    deleteSkill: async (name, previous) =>
      (await operation(async () => { unwrap(await resources.deleteSkill({ name, previous })) }, 'skillTrashed')) !== null,
    enableSkill: async (name, enabled) => (await operation(async () => { unwrap(await resources.setSkillEnabled({ name, enabled })) }, enabled ? 'skillEnabled' : 'skillDisabled')) !== null,
    previewSkillImport: path => operation(async () => unwrap(await resources.previewSkillImport(path)), false),
    importSkill: (path, fingerprint) => operation(async () => unwrap(await resources.importSkill(path, fingerprint)), 'skillImported'),
    saveDirectories: async paths => (await operation(async () => { unwrap(await resources.setDirectories(paths)) }, 'skillDirectoriesSaved')) !== null,
    saveServer: (server, ifRevision, secrets) => operation(async () => {
      const saved: McpServer = { ...server, env: { ...server.env }, envRefs: { ...server.envRefs },
        headers: { ...server.headers }, headerRefs: { ...server.headerRefs } }
      for (const secret of secrets) {
        const ref = unwrap(await resources.saveSecret({ id: server.id, ...secret }))
        const plain = secret.target === 'env' ? saved.env : saved.headers
        const refs = secret.target === 'env' ? saved.envRefs : saved.headerRefs
        Reflect.deleteProperty(plain, secret.key)
        refs[secret.key] = ref
      }
      return unwrap(await resources.saveServer({ server: saved, ifRevision }))
    }),
    deleteServer: async id => (await operation(async () =>{  unwrap(await resources.deleteServer(id)) })) !== null,
    testServer: id => operation(async () => {
      generation = new AbortController()
      try {
        return unwrap(await resources.testServer(id, generation.signal))
      } finally { generation = undefined }
    }, false),
    previewServers: (document, format) => operation(async () => unwrap(await resources.previewServers(document, format)), false),
    scanMcpSources: () => operation(async () => unwrap(await resources.scanMcpSources(currentCwd())), false),
    previewMcpSource: selection => operation(async () => unwrap(await resources.previewMcpSource(selection, currentCwd())), false),
    browseMcpCatalog: request => cancellable(signal => resources.browseMcpCatalog(request, signal)),
    browseSkillMarket: request => cancellable(signal => resources.browseSkillMarket(request, signal)),
    previewMarketSkill: id => cancellable(signal => resources.previewMarketSkill(id, signal)),
    importMarketSkill: request => operation(async () => unwrap(await resources.importMarketSkill(request)), 'skillImported'),
    releaseMarketSkill: async (id) => {
      if (isClosed()) return
      try { unwrap(await resources.releaseMarketSkill(id)) }
      catch (error) { reportFailure(error, 'catalogReleaseFailed') }
    },
    trashedSkills: () => operation(async () => unwrap(await resources.trashedSkills()), false),
    restoreSkill: id => operation(async () => unwrap(await resources.restoreSkill(id)), 'skillRestored'),
    configureModels: stockHost ? undefined : () => { ctx.emit('settings/open', 'models') },
    openPlugins: registerDestination === undefined ? () => { navigation.openList() } : undefined,
  }
  if (registerDestination !== undefined) {
    ctx.effect(() => registerDestination(panel, () => { open('plugins') }))
  }
  ctx.effect(() => ctx.slots.registerFactory({ name: 'schedule.task.role', scope: 'root' }, AutomationRoleField))
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panel, locale: 'atlas.agents', store, inject: () => injected }, ConfigPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panel,
    order: 40, locale: 'atlas.agents', label: () => t('navigation'),
  }, IconAgentPresetOutlineRegular))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'atlas-agents-notice',
    inject: () => ({ hooks: { configView: instance }, dismiss: () => { instance.actions.notice(null) } }),
  }, ConfigNotice))
  const injectRoleReturn = () => ({ hooks: { configView: instance }, open: () => { open('roles') }, compact: stockHost })
  if (stockHost) {
    // 原版会话首页隐藏标题栏和输入区底栏，输入工具行仍可返回角色编辑。
    ctx.slots.inject('conversation.input.left', () => ctx.slots.register({ name: 'conversation.input.left', id: 'atlas-role-return',
      locale: 'atlas.agents', inject: injectRoleReturn }, ReturnToRole))
  } else {
    ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({ name: 'conversation.session.header.utilities',
      id: 'atlas-role-return', locale: 'atlas.agents', inject: injectRoleReturn }, ReturnToRole))
  }
  ctx.on('connection/reset', () => { void models.load() })
  ctx.effect(() => () => { closed = true; generation?.abort(); models.dispose() })
  void models.load()
}
