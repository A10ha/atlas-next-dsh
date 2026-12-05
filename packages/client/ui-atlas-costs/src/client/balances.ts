/** 余额查询视图与 Remote 生命周期装配。 @module */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { BalancesState } from './balances-state.ts'
import type { BalancesInjected } from './ProviderBalances.tsx'
import type { CostsKey } from './locales.ts'
import { ProviderBalances, ProviderBalancesFooter, BalanceNotice } from './ProviderBalances.tsx'

/** 余额查询按服务可用性装配，与原生用量监测分别读取。
 * @param ctx 费用插件上下文。
 * @param stockHost 是否使用原版模型页的底部插槽。
 */
export function installBalances(ctx: Context, stockHost = false): void {
  ctx.inject(['remote.atlasBalances', 'remote.credentials'], (scope) => {
    const state = createSnapshotStore<BalancesState>({ catalog: null, failed: false, pending: {}, notice: null })
    let alive = true; let reads = 0; let sequence = 0
    const isAlive = (): boolean => alive
    const notify = (key: CostsKey): void => { if (alive) state.set({ ...state.getSnapshot(), notice: { key, id: ++sequence } }) }
    const read = async (): Promise<void> => {
      if (!alive) return
      const ticket = ++reads
      try {
        const result = await scope.remote.atlasBalances.catalog()
        if (!result.ok) throw new Error('Balance metadata unavailable')
        if (isAlive() && ticket === reads) state.set({ ...state.getSnapshot(), catalog: result.value, failed: false })
      } catch (_error) {
        // 读回未完成时保留旧值，但展示端必须标为过期。
        if (isAlive() && ticket === reads) state.set({ ...state.getSnapshot(), failed: true })
      }
    }
    const begin = (provider: string, operation: 'query' | 'save'): boolean => {
      if (!alive || state.getSnapshot().pending[provider] !== undefined) return false
      reads++
      state.set({ ...state.getSnapshot(), pending: { ...state.getSnapshot().pending, [provider]: operation } })
      return true
    }
    const finish = (provider: string): void => {
      if (!alive) return
      const pending = Object.fromEntries(Object.entries(state.getSnapshot().pending).filter(([key]) => key !== provider))
      state.set({ ...state.getSnapshot(), pending })
    }
    const actions: BalancesInjected = {
      hooks: { balances: state }, read,
      configureBalance: async (provider, query, revision) => {
        if (!begin(provider, 'save')) return null
        try {
          const result = await scope.remote.atlasBalances.configure({ provider, query, ifRevision: revision })
          if (!result.ok) throw new Error('Balance configuration not confirmed')
          notify('balanceSettingsSaved')
          return { revision: result.value.revision, query: result.value.providers.find(row => row.provider === provider)?.query ?? null }
        } catch (_error) { notify('balanceSaveUnconfirmed'); return null }
        finally { finish(provider); await read() }
      },
      refreshBalance: async (provider) => {
        if (!begin(provider, 'query')) return
        try {
          const result = await scope.remote.atlasBalances.refresh({ provider })
          if (!result.ok) throw new Error('Balance query not confirmed')
          notify(result.value.providers.find(row => row.provider === provider)?.status === 'failed' ? 'balanceQueryFailed' : 'balanceQueryFinished')
        } catch (_error) { notify('balanceQueryUnconfirmed') }
        finally { finish(provider); await read() }
      },
      cancelBalance: async (provider) => {
        if (!alive) return
        try { const result = await scope.remote.atlasBalances.cancel({ provider }); if (!result.ok) notify('balanceQueryUnconfirmed') }
        catch (_error) { notify('balanceQueryUnconfirmed') }
        await read()
      },
      saveBalanceCredential: async (provider, ref, secret) => {
        if (!begin(provider, 'save')) return false
        try {
          const result = await scope.remote.credentials.set(ref, secret)
          if (!result.ok) throw new Error('Credential write not confirmed')
          notify('balanceCredentialSaved'); return true
        } catch (_error) { notify('balanceCredentialUnconfirmed'); return false }
        finally { finish(provider); await read() }
      },
      dismissBalanceNotice: () => { state.set({ ...state.getSnapshot(), notice: null }) },
    }
    scope.effect(() => { void read(); return () => { alive = false; reads++ } }, 'atlas-balances: view lifetime')
    scope.on('connection/reset', () => { void read() })
    scope.effect(() => scope.remote.$on('settings/document-updated', () => { void read() }), 'atlas-balances: settings invalidation')
    if (stockHost) {
      scope.slots.inject('atlas.usage.balance', () => scope.slots.register({ name: 'atlas.usage.balance',
        locale: 'atlas.costs', inject: () => actions }, ProviderBalancesFooter))
    } else {
      scope.slots.inject('settings.models.provider-info', () => scope.slots.register({ name: 'settings.models.provider-info',
        id: 'atlas-balances', order: -10, locale: 'atlas.costs', inject: () => actions }, ProviderBalances))
    }
    scope.slots.inject('shell.overlay', () => scope.slots.register({ name: 'shell.overlay', id: 'atlas-balances.notice', locale: 'atlas.costs', inject: () => actions }, BalanceNotice))
  })
}
