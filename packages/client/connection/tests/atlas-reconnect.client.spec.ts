/** 真实 HTTP/WebSocket 断线重连驱动 Atlas 控制器；不替换 Connection 或 Gateway。 */
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import WebSocket, { WebSocketServer } from 'ws'
import { z } from 'zod'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import * as Gateway from '@deepseek-ai/dsh-api-gateway/client'
import { parseRemoteStreamClientMessage } from '@deepseek-ai/dsh-api-gateway/stream-protocol'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-atlas-memory/client'
import * as Workbench from '@deepseek-ai/dsh-client-ui-atlas-workbench/client'
import * as Costs from '@deepseek-ai/dsh-client-ui-atlas-costs/client'
import type { WorkbenchInjected } from '@deepseek-ai/dsh-client-ui-atlas-workbench/src/client/Page.tsx'
import type { UsageInjected } from '@deepseek-ai/dsh-client-ui-atlas-costs/src/client/UsagePage.tsx'
import type { UsageReport } from '@deepseek-ai/dsh-atlas-costs/types'
import workbenchRemote from '@deepseek-ai/dsh-atlas-workbench/remote'
import costsRemote from '@deepseek-ai/dsh-atlas-costs/remote'
import sessionRemote from '@deepseek-ai/dsh-api-session-controller/remote'
import { installConnection, type ConnectionHandle } from '../src/client/index.ts'

function AtlasFrame({ renderSlot }: PropsRuntime<'root'> & PropsRenderSlots<'atlas.memory.materials' | 'settings.section'>) {
  return [
    renderSlot('atlas.memory.materials', { memories: [], loadingMemory: false, includeMaterials: true, creatingMaterial: false, selectedMemory: null, onCloseMaterial: () => {}, onMaterialEditing: () => {}, onSelectMemory: () => {}, onRefreshMemory: async () => {}, onCandidate: async () => 'saved', onViewCandidates: () => {} }),
    renderSlot('settings.section', { close: () => {} }),
  ]
}

const envelope = z.object({ rpcId: z.string(), method: z.string(), payload: z.object({ args: z.record(z.string(), z.unknown()) }) })
const querySchema = z.object({ since: z.number().nullable(), until: z.number(), utcOffsetMinutes: z.number() })
function catalog(method: string, revision: number, request: unknown): unknown {
  if (method === 'atlasWorkbench/catalog')
    return {
      notes: [
        {
          id: 'reconnect-note',
          version: revision,
          title: 'Revision ' + String(revision),
          text: 'Authoritative catalog',
          color: 'neutral',
          pinned: false,
          assets: [],
          updatedAt: revision,
        },
      ],
      flows: [],
      runs: [],
    }
  if (method === 'atlasCosts/usage') {
    const value: UsageReport = { prices: [], requests: [], query: querySchema.parse(request),
      totals: { calls: revision, unknownCalls: 0, input: revision * 100, output: revision * 10, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
      providers: [], models: [], sessions: [], days: [], scannedSessions: revision, omittedSessions: 0, failedSessions: 0,
      truncated: false, updatedAt: revision }
    return value
  }
  throw new Error('Unexpected fixture RPC: ' + method)
}

describe('Atlas controllers on the real Connection carrier', () => {
  it('repulls authoritative catalogs after a physical disconnect and ignores late results after unload', async () => {
    const ctx = new Context()
    const rawSockets = new Set<Duplex>()
    const mux = new WebSocketServer({ noServer: true })
    const calls: string[] = []
    const states: string[] = []
    const resets: number[] = []
    const heldUpgrades: (() => void)[] = []
    const heldReplies: (() => void)[] = []
    const heldUsageFrames: (() => void)[] = []
    const usageGenerations: number[] = []
    let revision = 1
    let opened = 0
    let pauseUpgrades = false
    let pauseReplies = false
    let receivedResponses = 0
    const server = createServer((request, response: ServerResponse) => {
      const receive = async () => {
        let text = ''
        for await (const chunk of request) text += String(chunk)
        const { rpcId, method, payload } = envelope.parse(JSON.parse(text))
        calls.push(method)
        const value = catalog(method, revision, payload.args.request)
        const reply = () => {
          response.setHeader('content-type', 'application/json')
          response.end(JSON.stringify({ type: 'server-response', rpcId, result: { ok: true, value } }))
        }
        if (pauseReplies) heldReplies.push(reply)
        else reply()
      }
      void receive().catch((error: unknown) => {
        response.destroy(error instanceof Error ? error : undefined)
      })
    })
    server.on('upgrade', (request, socket, head) => {
      rawSockets.add(socket)
      socket.once('close', () => {
        rawSockets.delete(socket)
      })
      socket.on('error', () => {
        socket.destroy()
      })
      const accept = () => {
        mux.handleUpgrade(request, socket, head, (peer) => {
          const generation = ++opened
          peer.on('error', () => {
            peer.terminate()
          })
          peer.on('message', (data) => {
            const text = Array.isArray(data)
              ? Buffer.concat(data).toString('utf8')
              : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data).toString('utf8')
            const frame = parseRemoteStreamClientMessage(text)
            if (frame.type === 'open' && frame.endpoint === 'atlasCosts/watchUsage') {
              usageGenerations.push(generation)
              const emit = () => { peer.send(JSON.stringify({ type: 'item', streamId: frame.streamId, value: revision })) }
              // 卸载场景同时延迟首帧，避免重连失效与首帧失效产生两次竞态读取。
              if (pauseReplies) heldUsageFrames.push(emit)
              else emit()
            }
            if (frame.type === 'open' && frame.endpoint === '$events')
              peer.send(
                JSON.stringify({
                  type: 'item',
                  streamId: frame.streamId,
                  value: {
                    type: 'ready',
                    clientId: 'atlas-loopback',
                    host: { home: '/fixture/generation-' + String(generation) },
                  },
                }),
              )
          })
        })
      }
      if (pauseUpgrades) heldUpgrades.push(accept)
      else accept()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Loopback server has no address')
    const base = 'http://127.0.0.1:' + String(address.port) + '/mount/'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      installConnection(ctx, {
        interactions: 'answer',
        recovery: { backoffBaseMs: 1, backoffFactor: 1, backoffMaxMs: 5, generationReadyTimeoutMs: 5000 },
        transport: {
          streamBaseUrl: base,
          createWebSocket: url => new WebSocket(url),
          fetch: async (input, init) => {
            // 允许已到达 Host 的用量应答晚于取消完成，验证卸载后仍不发布旧结果。
            const usage = typeof init?.body === 'string' && envelope.parse(JSON.parse(init.body)).method === 'atlasCosts/usage'
            const transportInit = usage ? { ...init } : init
            if (usage && transportInit !== undefined) delete transportInit.signal
            const response = await fetch(new URL(input, base), transportInit)
            receivedResponses++
            return response
          },
        },
      })
      const connection = ctx.get('connection') as ConnectionHandle
      connection.state.subscribe(() => {
        states.push(connection.state.getSnapshot() ?? 'unmounted')
      })
      ctx.on('connection/reset', () => {
        resets.push(connection.generation.getSnapshot()?.id ?? 0)
      })
      await ctx.plugin(TypertRegistry)
      await ctx.plugin(Gateway)
      await ctx.remote.$mount(workbenchRemote)
      await ctx.remote.$mount(costsRemote)
      await ctx.remote.$mount(sessionRemote)
      await ctx.plugin(SlotRegistry)
      const locale = new LocaleRuntime(ctx)
      locale.setLocale('en')
      ctx.provide('locale', locale)
      ctx.slots.installLocale(locale)
      ctx.provide('shortcuts', { register: () => () => {} })
      // 此组合不挂载随手记浮层；意外读取其表单应立即失败。
      ctx.provide('configForms', { get: () => { throw new Error('Capture overlay is outside this fixture') } })
      ctx.provide('uiWorkspace', { openSession: () => {} })
      ctx.slots.register(
        {
          name: 'root',
          children: {
            'atlas.memory.materials': { kind: 'single', scope: 'root' },
            'settings.section': { kind: 'list', scope: 'root' },
          },
        },
        AtlasFrame,
      )
      const workbench = await ctx.plugin(Workbench)
      const costs = await ctx.plugin(Costs)
      const workbenchFace = ctx.slots
        .entries('atlas.memory.materials')[0]
        ?.inject?.()
      const costsFace = ctx.slots
        .entries('settings.section')[0]
        ?.inject?.()
      if (workbenchFace === undefined || costsFace === undefined)
        throw new Error('Actual Atlas entries did not register')
      // 原生 SlotRegistry 在存储入口擦除 inject 类型；注册已验证此业务面。
      const notes = (workbenchFace.hooks as WorkbenchInjected['hooks']).catalog
      const usage = (costsFace.hooks as UsageInjected['hooks']).usage
      const refreshUsage = costsFace.refreshUsage as UsageInjected['refreshUsage']
      // 模拟已挂载监测面读取失效源；隐藏界面本身不扫描会话。
      const removeVisibleUsage = usage.subscribe(() => { if (usage.getSnapshot().status === 'idle') void refreshUsage() })
      void refreshUsage()
      await vi.waitFor(() => {
        expect(connection.generation.getSnapshot()?.id).toBe(1)
        expect(notes.getSnapshot().catalog.notes[0]?.version).toBe(1)
        expect(usage.getSnapshot()).toMatchObject({ status: 'ready', report: { totals: { calls: 1, input: 100 } } })
      })
      const beforeReconnect = calls.length
      pauseUpgrades = true
      revision = 2
      for (const peer of mux.clients) peer.close(1012, 'synthetic physical disconnect')
      await vi.waitFor(() => {
        expect(connection.generation.getSnapshot()).toBeUndefined()
        expect(connection.state.getSnapshot()).toBe('connecting')
        expect(heldUpgrades).toHaveLength(1)
      })
      pauseUpgrades = false
      for (const accept of heldUpgrades.splice(0)) accept()
      await vi.waitFor(() => {
        expect(connection.generation.getSnapshot()?.id).toBe(2)
        expect(notes.getSnapshot().catalog.notes[0]?.version).toBe(2)
        expect(usage.getSnapshot()).toMatchObject({ status: 'ready', report: { totals: { calls: 2, input: 200 } } })
      })
      expect(calls.length).toBeGreaterThanOrEqual(beforeReconnect + 2)
      expect(resets).toEqual([1, 2])
      expect(states).toContain('connecting')
      expect(states.filter(state => state === 'connected')).toHaveLength(2)

      pauseReplies = true
      revision = 3
      connection.reconnect()
      await vi.waitFor(() => {
        expect(heldReplies.length).toBeGreaterThanOrEqual(2)
        expect(usageGenerations).toEqual([1, 2, 3])
      })
      const notesBefore = notes.getSnapshot()
      const usageBefore = usage.getSnapshot()
      const notifyNotes = vi.fn()
      const notifyUsage = vi.fn()
      const removeNotes = notes.subscribe(notifyNotes)
      const removeUsage = usage.subscribe(notifyUsage)
      await workbench.dispose()
      await costs.dispose()
      expect(ctx.slots.entries('main')).toHaveLength(0)
      expect(ctx.slots.entries('sidebar.panellist')).toHaveLength(0)
      const responsesBefore = receivedResponses
      const lateReplies = heldReplies.splice(0)
      for (const reply of lateReplies) reply()
      for (const emit of heldUsageFrames.splice(0)) emit()
      await vi.waitFor(() => {
        expect(receivedResponses).toBe(responsesBefore + lateReplies.length)
      })
      await new Promise<void>((resolve) => {
        setImmediate(resolve)
      })
      expect(notes.getSnapshot()).toBe(notesBefore)
      expect(usage.getSnapshot()).toBe(usageBefore)
      expect(notifyNotes).not.toHaveBeenCalled()
      expect(notifyUsage).not.toHaveBeenCalled()
      pauseReplies = false
      const callsBeforeUnmountedReset = calls.length
      connection.reconnect()
      await vi.waitFor(() => {
        expect(connection.generation.getSnapshot()?.id).toBe(4)
      })
      expect(resets).toEqual([1, 2, 3, 4])
      expect(calls).toHaveLength(callsBeforeUnmountedReset)
      removeNotes()
      removeUsage()
      removeVisibleUsage()
    } finally {
      await ctx.fiber.dispose()
      for (const socket of rawSockets) socket.destroy()
      for (const peer of mux.clients) peer.terminate()
      await new Promise<void>((resolve) => {
        mux.close(() => {
          resolve()
        })
      })
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) resolve()
          else reject(error)
        })
      })
      warn.mockRestore()
    }
  }, 20000)
})
