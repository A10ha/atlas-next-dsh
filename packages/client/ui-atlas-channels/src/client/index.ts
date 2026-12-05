/**
 * Bot 页面沿用原生 Remote、目录与工作区导航。
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-atlas-channels/remote'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-agent-preset/client'
import type {} from '@deepseek-ai/dsh-client-ui-permission-presets/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SessionGroupDefinition } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ChannelCatalog } from '@deepseek-ai/dsh-atlas-channels/types'
import { ChannelPanel, BotNotice, type ChannelInjected } from './Panel.tsx'
import { ChannelIcon } from './icon.tsx'
import { ChannelCatalogSource } from './catalog.ts'
import { BotChoiceSource } from './choices.ts'
import { createBotViewStore } from './view-store.ts'
import { botImageProvider } from './image-resource.ts'
import { botLabels } from './labels.ts'
import { BotSessionGroupSource } from './session-group.ts'
import { BotMessageSource, BotSessionLeading } from './SessionDecorations.tsx'
import { en, zh, type ChannelLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'atlas.channels': ChannelLocaleKey }
}

/** 所有运行时读取均由本注册声明服务依赖。 */
export const inject = ['slots', 'locale', 'resources', 'remote', 'remote.atlasChannels', 'remote.session', 'remote.agentPresets', 'remote.permissionPresets', 'uiWorkspace', 'uiConversation']
/** 原版打开 Bot 会话前可能需要补齐初始会话目录。 */
export const stockInject = [...inject, 'sessions', 'layout']

/**
 * 注册 Bot 页面、原生导航与全局反馈，并排空实时流。
 * @param ctx 浏览器插件上下文。
 */
export function apply(ctx: Context): void { assemble(ctx, false) }

/**
 * 在原版 Host 中使用 Bot 自带的会话列表和原生会话。
 * @param ctx 浏览器插件上下文。
 * @param registerGroup 独立包的搜索分组注册。
 */
export function applyForStockHost(ctx: Context, registerGroup: (definition: SessionGroupDefinition) => () => void): void {
  assemble(ctx, true, registerGroup)
}

function assemble(ctx: Context, stockHost: boolean, registerGroup?: (definition: SessionGroupDefinition) => () => void): void {
  ctx.effect(() => ctx.locale.register('atlas.channels', { en, zh }))
  const remote = ctx.remote.atlasChannels
  ctx.effect(() => ctx.resources.register(botImageProvider(remote)))
  const source = new ChannelCatalogSource(remote)
  const t = ctx.locale.bind('atlas.channels')
  const group = new BotSessionGroupSource(source.source, ctx.locale, () => t('botSessions'),
    () => t(source.source.getSnapshot().catalog === null ? 'sessionGroupFailed' : 'stale'))
  ctx.effect(() => () => { group.dispose() })
  const definition = { id: 'atlas-bots', source: group.source, hideFromSidebar: true } satisfies SessionGroupDefinition
  ctx.effect(() => registerGroup === undefined ? ctx.uiWorkspace.registerSessionGroup(definition) : registerGroup(definition))
  const choices = new BotChoiceSource(ctx.remote)
  if (!stockHost) ctx.effect(() => ctx.uiConversation.userSources.register('atlas-channel'))
  const labels = botLabels(ctx.locale.bind('settings.agentPreset'), ctx.locale.bind('permission.access'))
  let disposed = false
  let streamGeneration = 0
  const currentStream = (generation: number): boolean => !disposed && generation === streamGeneration
  let stopStream = async (): Promise<void> => {}
  const follow = async (): Promise<void> => {
    const generation = ++streamGeneration
    await stopStream()
    if (!currentStream(generation)) return
    const stream = ctx.remote.$stream<ChannelCatalog>({
      name: 'Atlas Bot catalog', open: signal => remote.followCatalog(signal),
      ended: () => new Error('Atlas Bot catalog stream ended'),
      carrierFailed: () => { source.disconnected() },
    })
    stopStream = () => stream.dispose()
    try {
      for await (const item of stream) {
        if (!currentStream(generation)) return
        source.accept(item.value)
        item.accept()
      }
    } catch (_error) {
      if (currentStream(generation)) source.disconnected()
    }
  }
  ctx.effect(() => async () => { disposed = true; streamGeneration++; source.dispose(); choices.dispose(); await stopStream() })
  ctx.on('connection/reset', () => { choices.reset(); void follow() })
  ctx.effect(() => ctx.remote.$on('agent-preset/definitions-changed', () => { void choices.load() }))
  const address = (path: string, kind: 'callback' | 'abpPath'): string => {
    if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return path
    const url = new URL(path, window.location.origin)
    if (kind === 'abpPath') url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    return url.href
  }
  const panel = 'atlas-channels' as MainPanelId
  let openGeneration = 0
  const open: ChannelInjected['open'] = (id) => {
    const generation = ++openGeneration
    const listed = (): boolean => ctx.sessions.list.getSnapshot().byId[id] !== undefined
    if (!stockHost || listed()) {
      ctx.uiWorkspace.openSession(id)
      return
    }
    const current = (): boolean => !disposed && generation === openGeneration && ctx.layout.panelInfo.getSnapshot().activePanelId === panel
    void (async (): Promise<void> => {
      try {
        await ctx.sessions.refresh()
        if (!current()) return
        if (!listed()) source.report(false, 'session-open-unavailable')
        else ctx.uiWorkspace.openSession(id)
      } catch (_error) {
        if (current()) source.report(false, 'session-open-unavailable')
      }
    })()
  }
  const injected: ChannelInjected = {
    ...labels,
    hooks: { catalog: source.source, choices: choices.source }, refresh: () => source.refresh(), loadChoices: () => choices.load(),
    configureModels: stockHost ? undefined : () => { ctx.emit('settings/open', 'models') },
    putNode: request => source.mutate(() => remote.putNode(request)), deleteNode: id => source.mutate(() => remote.deleteNode(id)),
    control: (id, desired) => source.mutate(() => remote.control(id, desired)),
    test: id => source.mutate(() => remote.testConnection(id), id),
    putCredentials: request => source.mutate(() => remote.putCredentials(request)),
    startAuthorization: id => source.mutate(() => remote.startAuthorization(id)),
    cancelAuthorization: id => source.mutate(() => remote.cancelAuthorization(id)),
    submitAuthorizationCode: (id, code) => source.mutate(() => remote.submitAuthorizationCode(id, code)),
    putRoute: route => source.mutate(() => remote.putRoute(route)), deleteRoute: id => source.mutate(() => remote.deleteRoute(id)),
    takeover: (key, mode) => source.mutate(() => remote.takeover(key, mode)), clear: key => source.mutate(() => remote.clearHistory(key)),
    cancel: id => source.mutate(() => remote.cancel(id)), open, address,
    searchBot: (nodeId) => {
      const catalog = source.source.getSnapshot().catalog
      if (catalog === null) return
      const node = catalog.nodes.find(node => node.id === nodeId)
      if (node === undefined) return
      const ids = new Set(catalog.bindings.filter(binding => binding.sourceNodeId === nodeId).map(binding => binding.sessionId))
      for (const delivery of catalog.deliveries) if (delivery.nodeId === nodeId && delivery.sessionId !== null) ids.add(delivery.sessionId)
      const scope = { sessionIds: [...ids], label: node.name }
      if (stockHost) ctx.emit('workspace/message-search', scope)
      else ctx.uiWorkspace.openMessageSearch(scope)
    },
    copyAddress: async (path, kind) => {
      try { await navigator.clipboard.writeText(address(path, kind)); source.report(true, 'address-copied') }
      catch (_error) { source.report(false, 'clipboard-unavailable') }
    },
  }
  ctx.slots.inject('main', () => {
    const handle = createBotViewStore()
    const instance = handle.create()
    const store: typeof handle = { ...handle, create: () => instance }
    return ctx.slots.register({ name: 'main', key: panel, locale: 'atlas.channels', store, inject: () => injected }, ChannelPanel)
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panel, order: 35, locale: 'atlas.channels', label: () => t('title') }, ChannelIcon))
  ctx.slots.inject('sidebar.session.row.leading', () => ctx.slots.register({ name: 'sidebar.session.row.leading', id: 'atlas-bot-session',
    inject: () => ({ hooks: { botSessionGroup: group.source } }) }, BotSessionLeading))
  ctx.slots.inject('conversation.chat.user.before', () => ctx.slots.register({ name: 'conversation.chat.user.before', locale: 'atlas.channels',
    select: ({ source }) => source !== null && typeof source === 'object' && 'kind' in source && source.kind === 'atlas-channel' ? {} : null,
  }, BotMessageSource))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'atlas-bot-notice', locale: 'atlas.channels',
    inject: () => ({ hooks: { catalog: source.source }, dismiss: () => { source.dismiss() } }) }, BotNotice))
  void source.refresh()
  void choices.load()
  void follow()
}
