/** 原生用量监测、余额查询与模型设置插槽。 @module */
import { IconChartLineOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-atlas-costs/remote'
import type {} from '@deepseek-ai/dsh-atlas-balances/remote'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { installBalances } from './balances.ts'
import { UsageMonitor } from './usage-monitor.ts'
import { SessionCost, type SessionCostInjected } from './SessionCost.tsx'
import { sessionCostCny } from './usage-records.ts'
import { UsagePage, UsageNotice, type UsageInjected } from './UsagePage.tsx'
import { en, zh, type CostsKey } from './locales.ts'

const NS = 'atlas.costs'
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'atlas.costs': CostsKey }
  interface SlotMap {
    /** 注册用量统计页末尾唯一的账户余额组件。页面不传入属性，组件通过注入获取余额状态和操作。没有贡献时不显示余额区域。 */
    'atlas.usage.balance': { kind: 'single'; scope: 'root' }
  }
}
/** 标准插槽和原生用量 Remote。 */
export const inject = ['slots', 'locale', 'remote', 'remote.atlasCosts', 'uiWorkspace']
/** 注册用量与余额，并在结算或价格变化后刷新可见的用量页和会话费用。
 * @param ctx 客户端插件上下文。
 */
export function apply(ctx: Context): void { assemble(ctx, false) }

/**
 * 在原版宿主将账户余额与用量统计放在同一页。
 * @param ctx 客户端插件上下文。
 */
export function applyForStockHost(ctx: Context): void { assemble(ctx, true) }

function assemble(ctx: Context, stockHost: boolean): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'atlas-costs: dictionaries')
  installBalances(ctx, stockHost)
  const monitor = new UsageMonitor(ctx.remote.atlasCosts)
  const costRevision = createSnapshotStore<number | null>(0)
  const unavailable = (): void => { monitor.unavailable(); costRevision.set(null) }
  ctx.effect(() => {
    let alive = true
    const isAlive = (): boolean => alive
    const stream = ctx.remote.$stream<number>({ name: 'Atlas usage',
      open: signal => ctx.remote.atlasCosts.watchUsage(signal), ended: () => new Error('Atlas usage stream ended'),
      carrierFailed: unavailable,
    })
    const task = (async () => {
      try {
        for await (const frame of stream) {
          if (!isAlive()) return
          monitor.invalidate()
          costRevision.set((costRevision.getSnapshot() ?? 0) + 1)
          frame.accept()
        }
      } catch (_error) { if (isAlive()) unavailable() }
    })()
    return async () => {
      alive = false; monitor.dispose()
      try { await stream.dispose() } finally { await task }
    }
  }, 'atlas-usage: native settlement subscription')
  ctx.on('connection/reset', () => { monitor.invalidate() })
  const sessionCost: SessionCostInjected = { hooks: { costRevision }, readSessionCost: async (sessionId, signal) => {
    try {
      const result = await ctx.remote.atlasCosts.usage({
        sessionId, since: null, until: Number.MAX_SAFE_INTEGER, utcOffsetMinutes: 0,
      }, signal)
      return result.ok ? sessionCostCny(result.value) : null
    } catch (_error) { return null }
  } }
  ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
    name: 'conversation.composer.dock', id: 'atlas-session-cost', order: 2, locale: NS, inject: () => sessionCost,
  }, SessionCost))
  const actions: UsageInjected = { hooks: { usage: monitor.store }, refreshUsage: () => monitor.refresh(),
    dismissUsageNotice: () => { monitor.dismiss() },
    syncPricing: async (binding) => {
      try {
        const result = await ctx.remote.atlasCosts.syncPricing(binding === undefined ? {} : { binding })
        if (!result.ok) throw new Error('Pricing sync unconfirmed')
        monitor.invalidate(); await monitor.refresh()
        monitor.notify(result.value.failure === null ? 'pricing.synced' : `pricing.error.${result.value.failure}`)
        return result.value.failure === null
      } catch (_error) { monitor.notify('pricing.unconfirmed'); return false }
    },
    configurePricing: async (automatic) => {
      try {
        const result = await ctx.remote.atlasCosts.configurePricing({ automatic })
        if (!result.ok) throw new Error('Pricing preference unconfirmed')
        monitor.invalidate(); await monitor.refresh()
        monitor.notify('pricing.configured')
        return true
      } catch (_error) { monitor.notify('pricing.unconfirmed'); return false }
    },
    cancelPricing: async () => {
      try { const result = await ctx.remote.atlasCosts.cancelPricing(); if (!result.ok) monitor.notify('pricing.unconfirmed') }
      catch (_error) { monitor.notify('pricing.unconfirmed') }
      monitor.invalidate(); await monitor.refresh()
    },
    loadPricingCatalog: async () => {
      try { const result = await ctx.remote.atlasCosts.pricingCatalog(); return result.ok ? result.value : null }
      catch (_error) { return null }
    },
    savePrice: async (price) => {
      try {
        const result = await ctx.remote.atlasCosts.addPrice(price)
        if (!result.ok) throw new Error('Price save unconfirmed')
        monitor.invalidate(); await monitor.refresh(); monitor.notify('records.saved'); return true
      } catch (_error) { monitor.notify('records.saveFailed'); return false }
    },
    selectUsageScope: (scope) => { monitor.selectScope(scope) },
    selectUsageRange: (range) => { monitor.select(range) }, setUsageDates: (dates) => { monitor.selectDates(dates) },
    open: (id) => { ctx.uiWorkspace.openSession(id) } }
  const icon = { name: 'settings.section.icon', key: 'atlas-usage', id: 'atlas-usage' } as const
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register(icon, IconChartLineOutlineMedium))
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register({ name: 'settings.section', id: 'atlas-usage', order: 15, label: () => ctx.locale.bind(NS)('monitor.title'),
      locale: NS, children: { 'atlas.usage.balance': { kind: 'single', scope: 'root' } }, inject: () => actions }, UsagePage))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'atlas-usage.notice', locale: NS, inject: () => actions }, UsageNotice))
}
