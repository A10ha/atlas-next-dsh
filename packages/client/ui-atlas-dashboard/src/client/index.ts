/** 原生顶部插槽接入共享模型目录和只读领域状态流。 @module */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-atlas-dashboard/remote'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-atlas-memory/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { ModelCatalogState, ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { DashboardRoot, Dashboard, type DashboardInjected } from './Dashboard.tsx'
import { DashboardModel, type ModelCheck } from './model.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { Config, dashboardConfigKey } from '../config.ts'
import { en, zh } from './locales.ts'

/** 依赖已有原生状态服务，不创建独立模型目录。 */
export const inject = ['slots', 'locale', 'layout', 'remote', 'remote.atlasDashboard', 'remote.llm', 'modelDirectories', 'sessions', 'connection']
/** 原版没有全局模型目录观察源，通过原生 Remote 获取默认模型。 */
export const stockInject = [...inject, 'remote.session']
/** 安装观察、原生导航和单行状态入口。
 * @param ctx 浏览器插件上下文。
 */
export function apply(ctx: Context): void { assemble(ctx, false) }

/**
 * 原版使用顶部状态条，通过原生 Remote 读取默认模型。
 * @param ctx 浏览器插件上下文。
 */
export function applyForStockHost(ctx: Context): void { assemble(ctx, true) }

function assemble(ctx: Context, stockHost: boolean): void {
  ctx.effect(() => ctx.locale.register('atlas.dashboard', { en, zh }), 'atlas-dashboard: locale')
  const model = new DashboardModel(ctx.remote.atlasDashboard)
  const config = Config((globalThis as Partial<Record<typeof dashboardConfigKey, unknown>>)[dashboardConfigKey] ?? {})
  const checks = createSnapshotStore<ModelCheck | null>(null)
  const catalog = stockHost ? stockModelCatalog(ctx) : ctx.modelDirectories.catalogSource
  const watchModel = (provider: string, id: string): (() => void) => {
    let retry: ReturnType<typeof setTimeout> | undefined
    let pending = false
    const lifetime = new AbortController()
    const isAborted = (): boolean => lifetime.signal.aborted
    checks.set(null)
    const refresh = async (): Promise<void> => {
      if (pending || isAborted() || document.hidden) return
      clearTimeout(retry)
      pending = true
      try {
        const response = await ctx.remote.atlasDashboard.checkModel(provider, id)
        if (!isAborted()) {
          checks.set({ provider, model: id, result: response.ok ? response.value.result : 'check-unavailable',
            checkedAt: response.ok ? response.value.checkedAt : Date.now() })
        }
      } catch (_error) {
        if (!isAborted()) checks.set({ provider, model: id, result: 'check-unavailable', checkedAt: Date.now() })
      } finally {
        pending = false
        if (!isAborted()) retry = setTimeout(check, config.retryIntervalMs)
      }
    }
    const check = (): void => { void refresh() }
    check()
    window.addEventListener('online', check)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      lifetime.abort()
      clearTimeout(retry)
      window.removeEventListener('online', check)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
      checks.set(null)
    }
  }
  const absent: HostObservable<ModelDirectoryState | null> = { getSnapshot: () => null, subscribe: () => () => {} }
  const open: DashboardInjected['open'] = (feature) => {
    if (stockHost && feature === 'memory') {
      ctx.layout.selectPanel('atlas-memory' as MainPanelId)
      return
    }
    switch (feature) {
      case 'model': case 'decision': ctx.emit('settings/open', 'models'); break
      case 'memory': case 'learning': ctx.emit('settings/open', 'atlas-memory'); break
      case 'mcp': ctx.layout.selectPanel('atlas-agents' as MainPanelId); break
      case 'bots': ctx.layout.selectPanel('atlas-channels' as MainPanelId); break
      case 'backup': ctx.emit('settings/open', 'atlas-recovery'); break
      case 'jobs': break
      case 'classification': ctx.emit('atlas-memory/open-classification'); break
      /* v8 ignore next -- 封闭功能集合由类型系统约束。 */
      default: assertNever(feature)
    }
  }
  const children = { 'atlas.dashboard': { kind: 'single', scope: 'session-maybe' } } as const
  ctx.slots.inject('main.status', () => ctx.slots.register({ name: 'main.status', id: 'atlas-dashboard', children }, DashboardRoot))
  ctx.slots.inject('atlas.dashboard', () => ctx.slots.register({ name: 'atlas.dashboard', locale: 'atlas.dashboard',
    inject: (sessionId): DashboardInjected => ({ hooks: { dashboard: model.store, modelCheck: checks,
      catalog,
      directory: sessionId === undefined ? absent : ctx.modelDirectories.directoryFor(sessionId).store },
    watchModel, open, showBackup: true,
    canOpen: feature => !stockHost || feature === 'memory' || feature === 'bots' || feature === 'mcp' }) }, Dashboard))
  ctx.effect(() => {
    const connect = () => ctx.remote.$stream({ name: 'Atlas dashboard', open: signal => ctx.remote.atlasDashboard.watch(signal),
      ended: () => new Error('Atlas dashboard stream ended'), carrierFailed: () => { model.unavailable(true) } })
    let stream = connect(), closed = false
    let retry: ReturnType<typeof setTimeout> | undefined
    let established = (ctx.get('connection') as ConnectionHandle).generation.getSnapshot() !== undefined
    ctx.on('connection/reset', () => {
      if (established) { model.unavailable(true); stream.restart() }
      established = true
    })
    const consume = async (): Promise<void> => {
      try { for await (const frame of stream) { model.receive(frame.value); frame.accept() } }
      catch (_error) {
        if (closed) return
        model.unavailable()
        void model.read()
        retry = setTimeout(() => { stream = connect(); void consume() }, config.retryIntervalMs)
      }
    }
    void consume()
    return async () => { closed = true; clearTimeout(retry); model.dispose(); await stream.dispose() }
  }, 'atlas-dashboard: state stream')
}

function stockModelCatalog(ctx: Context): HostObservable<ModelCatalogState> {
  const catalog = createSnapshotStore<ModelCatalogState>({ value: null, status: 'idle', error: null })
  ctx.effect(() => {
    let generation = 0
    const refresh = async (): Promise<void> => {
      const request = ++generation
      catalog.set({ value: null, status: 'loading', error: null })
      try {
        const response = await ctx.remote.session.modelCatalog()
        if (!response.ok) throw new Error(response.error.message)
        if (request === generation) catalog.set({ value: response.value, status: 'ready', error: null })
      } catch (error) {
        if (request === generation) catalog.set({ value: null, status: 'error', error: String(error) })
      }
    }
    const schedule = (): void => { void refresh() }
    ctx.on('connection/reset', schedule)
    ctx.remote.$on('llm/adapters-updated', schedule)
    ctx.remote.$on('llm/models-updated', schedule)
    ctx.remote.$on('settings/document-updated', schedule)
    ctx.remote.$on('credentials/record-updated', schedule)
    ctx.remote.$on('credentials/reference-updated', schedule)
    schedule()
    return () => { ++generation }
  }, 'atlas-dashboard: native model catalog')
  return catalog
}
