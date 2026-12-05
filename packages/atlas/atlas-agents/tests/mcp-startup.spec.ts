/** 使用持久配置和受控 stdio 服务验证启动检查。 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import McpResources from '@deepseek-ai/dsh-mcp-resources'
import Skills from '@deepseek-ai/dsh-skill'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import Tools from '@deepseek-ai/dsh-tools'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import { Config } from '../src/config.ts'
import { AtlasResources } from '../src/resources.ts'
import type { McpId, McpServer } from '../src/types.ts'

it('checks saved enabled services during startup, skips disabled services and releases the probe', async () => {
  const root = await mkdtemp(join(tmpdir(), 'atlas-mcp-startup-'))
  const eventsPath = join(root, 'events.jsonl'), releasePath = join(root, 'release')
  const fixture = fileURLToPath(new URL('../../../mcp/mcp-client/tests/fixtures/negotiation-lifecycle.mjs', import.meta.url))
  const ctx = new Context()
  try {
    await writeFile(eventsPath, '')
    await ctx.plugin(Storage)
    await ctx.plugin(JsonStorage, { root })
    await ctx.plugin(Domain, { backend: 'json' })
    await ctx.plugin(Skills)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(Tools)
    await ctx.plugin(NativeExecutor)
    await ctx.plugin(McpResources)
    ctx.provide('credentials', { resolve: async () => undefined } as never)
    ctx.provide('workingDirectory', {} as never)
    const config = Config({ managedSkillDirectory: join(root, 'skills') })
    const first = ctx.plugin(AtlasResources, config)
    await first
    const base: McpServer = {
      id: brandString<McpId>('available'), name: 'Available', namespace: 'available', revision: 0, enabled: true,
      transport: 'stdio', command: process.execPath, args: [fixture, eventsPath, releasePath], cwd: root, url: '',
      env: {}, headers: {}, envRefs: {}, headerRefs: {},
    }
    for (const server of [
      { ...base, id: brandString<McpId>('missing'), name: 'Missing', namespace: 'missing', envRefs: { TOKEN: 'MISSING_CREDENTIAL' } },
      base,
      { ...base, id: brandString<McpId>('disabled'), name: 'Disabled', namespace: 'disabled', enabled: false },
    ]) await ctx.atlasResources.saveServer({ server, ifRevision: null })
    await first.dispose()
    expect(await readFile(eventsPath, 'utf8')).toBe('')

    await ctx.plugin(AtlasResources, config)
    await vi.waitFor(async () => {
      expect(await readFile(eventsPath, 'utf8')).toContain('server/discover')
      expect(ctx.atlasResources.activitySummary().services).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'Available', checking: true }),
      ]))
    }, { timeout: 5_000 })
    await writeFile(releasePath, '')
    await vi.waitFor(() => {
      expect(ctx.atlasResources.activitySummary()).toMatchObject({ enabled: 2, connected: 0, tested: 1, failed: 1 })
    }, { timeout: 5_000 })
    const statuses = (await ctx.atlasResources.catalog()).statuses
    expect(statuses.find(status => status.id === 'available')).toMatchObject({ check: { status: 'passed' } })
    expect(statuses.find(status => status.id === 'missing')).toMatchObject({ check: { failure: 'credentials' } })
    expect(statuses.find(status => status.id === 'disabled')).toMatchObject({ check: null })
    const eventSchema = z.object({ event: z.string(), pid: z.number().int().positive() })
    const probeEvents = (await readFile(eventsPath, 'utf8')).trim().split('\n').map(line => eventSchema.parse(JSON.parse(line)))
    const probes = probeEvents.filter(row => row.event === 'start')
    expect(probes).toHaveLength(2)
    for (const probe of probes) expect(() => process.kill(probe.pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }))
  } finally {
    try { await ctx.fiber.dispose() }
    finally { await rm(root, { recursive: true, force: true }) }
  }
}, 15_000)
