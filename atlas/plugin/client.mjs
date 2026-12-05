import workbenchRemote from './workbench.remote.js'
import memoryRemote from './memory.remote.js'
import decisionRemote from './decision.remote.js'
import approvalRemote from './approval.remote.js'
import learningRemote from './learning.remote.js'
import agentsRemote from './agents.remote.js'
import channelsRemote from './channels.remote.js'
import costsRemote from './costs.remote.js'
import balancesRemote from './balances.remote.js'
import dashboardRemote from './dashboard.remote.js'
import recoveryRemote from './recovery.remote.js'
import historyRemote from './history.remote.js'
import * as history from './history.client.js'
import * as botSource from './chat-bot-source.js'
import * as trajectory from './trajectory.client.js'
import { createWorkspaceClient } from './workspace.client.js'
import { createSidebarClient } from './sidebar.client.js'
import { createLayoutClient } from './layout.client.js'
import { createPluginManagerClient } from './plugin-manager.client.js'
import { useMemo, useSyncExternalStore } from 'react'
import { createWorkbenchClient } from './workbench.client.js'
import { createMemoryClient } from './memory.client.js'
import { createDecisionClient } from './decision.client.js'
import { createAgentsClient } from './agents.client.js'
import { createChannelsClient } from './channels.client.js'
import { createCostsClient } from './costs.client.js'
import { createDashboardClient } from './dashboard.client.js'
import { createGuideClient } from './guide.client.js'
import { createRecoveryClient } from './recovery.client.js'
import { createScheduleClient } from './schedule.client.js'
import * as addedPrimitives from './primitives.js'
import { mountClientStyles } from './client-styles.mjs'

/** 界面在原生远程调用服务就绪后启动。 */
export const inject = ['remote', 'modules', 'locale']

function mountWorkspace(ctx, config, createWithStyles, groups, bindTitleSearch) {
  if (ctx.modules.manifest.plugins.some(row => row.id === '@deepseek-ai/dsh-client-ui-workspace')) return
  const useBrowsingSessions = groups === undefined ? list => list : function useBrowsingSessions(list) {
    const snapshot = useSyncExternalStore(groups.source.subscribe, groups.source.getSnapshot)
    return useMemo(() => history.ordinarySessions(list, { ...snapshot, ready: true }), [list, snapshot])
  }
  const historySearch = groups === undefined ? undefined : {
    open: () => { ctx.emit('workspace/message-search') },
    label: () => ctx.locale.bind(history.searchLocale)('title'),
  }
  return ctx.plugin(createWithStyles(createWorkspaceClient, require, useBrowsingSessions, historySearch, bindTitleSearch), config)
}

function mountSidebar(ctx, config, createWithStyles, atlasNavigation) {
  if (ctx.modules.manifest.plugins.some(row => row.id === '@deepseek-ai/dsh-client-ui-sidebar')) return
  return ctx.plugin(createWithStyles(createSidebarClient, require, atlasNavigation), config)
}

/** 同一 Client 实例持有调用描述与界面贡献。 */
export async function apply(ctx, config) {
  const createWithStyles = mountClientStyles(ctx)
  if (!ctx.modules.manifest.plugins.some(row => row.id === '@deepseek-ai/dsh-client-ui-layout')) {
    await ctx.plugin(createWithStyles(createLayoutClient, require))
  }
  // LiveShare 的查看页使用独立载体。保留会话导航，私人 Atlas 界面由所有者页面挂载。
  if (globalThis.__DSH_LIVESHARE_VIEWER__ !== undefined) {
    await mountWorkspace(ctx, config, createWithStyles)
    await mountSidebar(ctx, config, createWithStyles, false)
    return
  }
  await ctx.remote.$mount(workbenchRemote)
  await ctx.remote.$mount(memoryRemote)
  await ctx.remote.$mount(decisionRemote)
  await ctx.remote.$mount(approvalRemote)
  await ctx.remote.$mount(learningRemote)
  await ctx.remote.$mount(agentsRemote)
  await ctx.remote.$mount(channelsRemote)
  await ctx.remote.$mount(costsRemote)
  await ctx.remote.$mount(balancesRemote)
  await ctx.remote.$mount(dashboardRemote)
  await ctx.remote.$mount(recoveryRemote)
  await ctx.remote.$mount(historyRemote)
  const primitivesId = '@deepseek-ai/dsh-client-ui-primitives'
  const primitives = require(primitivesId)
  // 使用当前原版主题已提供的图标，缺少的控件由现有 Atlas 组件提供。
  const atlasPrimitives = {
    ...addedPrimitives,
    ...primitives,
    IconBadgeCheckOutlineRegular: primitives.IconChecklistOutlineRegular,
    IconBookOpenOutlineMedium: primitives.IconArchiveOutlineRegular,
    IconBookOpenOutlineRegular: primitives.IconArchiveOutlineRegular,
    IconBrainOutlineMedium: primitives.IconDatabaseOutlineRegular,
    IconBrainOutlineRegular: primitives.IconDatabaseOutlineRegular,
    IconChartLineOutlineMedium: primitives.IconDataOutlineRegular,
    IconCpuOutlineRegular: primitives.IconAgentPresetOutlineRegular,
    IconFileTextOutlineRegular: primitives.IconChecklistOutlineRegular,
    IconGridOutlineRegular: primitives.IconGridOutlineRegular ?? addedPrimitives.IconGridOutlineRegular,
    IconHardDriveOutlineMedium: primitives.IconArchiveOutlineRegular,
    IconHardDriveOutlineRegular: primitives.IconArchiveOutlineRegular,
    IconLibraryOutlineRegular: primitives.IconArchiveOutlineRegular,
    IconNetworkOutlineRegular: primitives.IconLinkOutlineRegular,
    IconRotateLeftOutlineRegular: primitives.IconRefreshOutlineRegular,
    IconStickyNoteOutlineRegular: primitives.IconChecklistOutlineRegular,
  }
  const requireForAtlas = name => name === primitivesId ? atlasPrimitives : require(name)
  requireForAtlas.asset = reference => require.asset(reference)
  const groups = new history.SessionGroups()
  ctx.effect(() => () => { groups.dispose() })
  ctx.effect(() => ctx.locale.register(history.searchLocale, history.searchDictionaries))
  let searchTitles
  await mountWorkspace(ctx, config, createWithStyles, groups, search => { searchTitles = search })
  await mountSidebar(ctx, config, createWithStyles, true)
  if (!ctx.modules.manifest.plugins.some(row => row.id === '@deepseek-ai/dsh-client-ui-plugin-manager')) {
    await ctx.plugin(createWithStyles(createPluginManagerClient, requireForAtlas))
  }
  await ctx.plugin(createWithStyles(createDecisionClient, requireForAtlas), { stockHost: true })
  const agents = createWithStyles(createAgentsClient, requireForAtlas)
  await ctx.plugin({ ...agents, apply: agents.applyForStockHost })
  if (!ctx.modules.manifest.plugins.some(row => row.id === '@deepseek-ai/dsh-client-ui-schedule')) {
    await ctx.plugin(createWithStyles(createScheduleClient, requireForAtlas))
  }
  const channels = createWithStyles(createChannelsClient, requireForAtlas)
  await ctx.plugin({ ...channels, inject: channels.stockInject, apply: scope => {
    channels.applyForStockHost(scope, group => groups.register(group))
  } })
  await ctx.plugin(botSource)
  await ctx.plugin({ inject: [...history.inject, 'layout'], apply: async scope => {
    const focus = history.createHistoryFocus(scope)
    history.apply(scope, groups.source, focus, searchTitles)
    const canOpenSource = () => scope.layout.panelInfo.getSnapshot().activePanelId === 'atlas-memory'
    const memory = createWithStyles(createMemoryClient, requireForAtlas)
    // 原版设置壳通过账户菜单打开，尚未订阅页面导航事件。
    await scope.plugin({ ...memory, apply: memory.applyForStockHost }, {
      focusSource: (source, signal) => focus.open(source, '', signal, canOpenSource),
    })
    await scope.plugin(createWithStyles(createWorkbenchClient, requireForAtlas), {
      focusSource: (source, seq, signal) => focus.open({ sessionId: source.sessionId, seq }, '', signal, canOpenSource),
    })
  } })
  await ctx.plugin(trajectory)
  for (const create of [createCostsClient, createDashboardClient, createGuideClient, createRecoveryClient]) {
    const plugin = createWithStyles(create, requireForAtlas)
    await ctx.plugin({ ...plugin, inject: plugin.stockInject ?? plugin.inject, apply: plugin.applyForStockHost })
  }
}
