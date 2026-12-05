/** 实际角色存储的内置模式补全、碰撞保留和只读规则。 @module */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import * as Json from '@deepseek-ai/dsh-storage-json'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, onTestFinished, vi } from 'vitest'
import { AtlasRoles } from '../src/roles.ts'
import { Config } from '../src/config.ts'
import { roleDomain } from '../src/schema.ts'
import { initialRoles } from '../src/templates.ts'
import type { Role, RoleId } from '../src/types.ts'

async function fixture(saved: Role[], options: { occupied?: string[]; broken?: string[] } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'atlas-role-modes-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(Storage)
  await ctx.plugin(Json, { root })
  await ctx.plugin(Domain, { backend: 'json' })
  const seed = await ctx.storageDomain.open(roleDomain)
  for (const role of saved) await seed.table('roles').put(role.id, role)
  await seed.close()
  const definitions = new Map<string, PresetDefinition>((options.occupied ?? []).map(id => [id, { id, plugins: [] }]))
  ctx.provide('agentPresets', {
    defaultId: 'standard',
    list: () => Promise.resolve([...definitions.values()]),
    resolve: (id: string) => Promise.resolve({ id, ...(options.broken?.includes(id) ? { broken: 'required owner unavailable' } : {}) }),
    register: (definition: PresetDefinition) => {
      if (definitions.has(definition.id)) throw new Error(`Duplicate preset ${definition.id}`)
      definitions.set(definition.id, definition)
      return Promise.resolve(() => { definitions.delete(definition.id); return Promise.resolve() })
    },
  })
  ctx.provide('atlasResources', {
    observe: () => () => {},
    catalog: () => Promise.resolve({ skills: [], servers: [], catalogs: [] }),
  })
  for (const name of ['agents', 'sessions', 'settings', 'credentials']) ctx.provide(name, {})
  const warning = vi.spyOn(ctx.logger, 'warn')
  const fiber = await ctx.plugin(AtlasRoles, Config({ managedSkillDirectory: join(root, 'skills') }))
  return { ctx, fiber, definitions, warning }
}

it('adds source modes to an existing catalog without writing them into the saved role domain', async () => {
  const saved = { ...initialRoles()[0], prompt: 'USER_OWNED_PROMPT', revision: 9 }
  const f = await fixture([saved])
  const catalog = await f.ctx.atlasRoles.catalog()
  expect(catalog.roles.find(role => role.id === saved.id)).toEqual(saved)
  expect(catalog.builtInRoleIds).toEqual(['purge', 'browser'])
  expect(catalog.defaultId).toBe('standard')
  expect(f.ctx.atlasRoles.isBuiltInMode('purge')).toBe(true)
  const purge = catalog.roles.find(role => role.id === 'purge')
  if (purge === undefined) throw new Error('Missing source Purge mode')
  await expect(f.ctx.atlasRoles.save({ role: purge, ifRevision: purge.revision })).rejects.toThrow('builtin-mode')
  await expect(f.ctx.atlasRoles.deleteRole(purge.id)).rejects.toThrow('builtin-mode')
  await expect(f.ctx.atlasRoles.makeDefault(purge.id)).rejects.toThrow('builtin-mode-default')
  await f.fiber.dispose()
  const reopened = await f.ctx.storageDomain.open(roleDomain)
  expect([...reopened.table('roles').entries()].map(([, role]) => role)).toEqual([saved])
  await reopened.close()
})

it('retains same-ID user roles and external presets without granting source mode ownership', async () => {
  const custom = { ...initialRoles()[0], id: brandString<RoleId>('purge'), prompt: 'CUSTOM_PURGE_ROLE' }
  const f = await fixture([custom], { occupied: ['browser'] })
  const catalog = await f.ctx.atlasRoles.catalog()
  expect(catalog.roles).toEqual([custom])
  expect(catalog.builtInRoleIds).toEqual([])
  expect(f.ctx.atlasRoles.isBuiltInMode('purge')).toBe(false)
  expect(f.ctx.atlasRoles.isBuiltInMode('browser')).toBe(false)
  expect(f.definitions.get('purge')?.plugins.some(row => row.id === 'atlas-purge-binding')).toBe(false)
  expect(f.definitions.get('browser')).toEqual({ id: 'browser', plugins: [] })
  expect(f.warning).toHaveBeenCalledTimes(2)
})

it('keeps native loading diagnostics but withholds source ownership from a failed mode', async () => {
  const f = await fixture([initialRoles()[0]], { broken: ['purge'] })
  expect((await f.ctx.atlasRoles.catalog()).builtInRoleIds).toEqual(['browser'])
  expect(f.ctx.atlasRoles.isBuiltInMode('purge')).toBe(false)
  expect(f.definitions.has('purge')).toBe(true)
  expect(f.warning).toHaveBeenCalledWith(expect.stringContaining('未能激活'), 'required owner unavailable')
})
