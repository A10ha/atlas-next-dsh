/** 原生 Settings 投影必须包含实际便签防抖值，不依赖客户端默认值。 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import Settings from '@deepseek-ai/dsh-settings'
import Storage from '@deepseek-ai/dsh-storage'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import AtlasWorkbench from '../src/index.ts'

const contexts: Context[] = []
const roots: string[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
it.each([{ override: undefined, expected: 600 }, { override: 1400, expected: 1400 }])(
  'projects the effective interval $expected through the real Settings service', async ({ override, expected }) => {
    const home = await mkdtemp(join(tmpdir(), 'atlas-note-settings-'))
    roots.push(home)
    const dir = join(home, 'profiles', 'test')
    initProfile(dir, ['note-fixture'])
    const bundle = join(dir, 'node_modules', 'note-fixture')
    await mkdir(bundle, { recursive: true })
    await writeFile(join(home, 'package.json'), '{"name":"atlas-note-settings-test"}\n')
    await writeFile(join(bundle, 'package.json'), JSON.stringify({ name: 'note-fixture', version: '1.0.0',
      dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
    await writeFile(join(bundle, 'cordis.patch.yml'), JSON.stringify([{ insert: [
      { id: 'storage', name: 'cordis:storage' },
      { id: 'json', name: 'cordis:json', config: { root: join(home, 'storage') } },
      { id: 'domain', name: 'cordis:domain', config: { backend: 'json' } },
      { id: 'config-editor', name: 'cordis:editor' },
      { id: 'settings', name: 'cordis:settings' },
      { id: 'atlas-workbench', name: 'cordis:atlas',
        config: override === undefined ? {} : { captureSaveDelayMs: override } },
    ] }]))
    await writeFile(join(dir, 'cordis.yml'), '[]\n')
    const profile: ProfileContext = { name: 'test', startedBundles: ['note-fixture'], dir,
      patchPath: join(dir, 'cordis.patch.yml'), installAnchor: join(home, 'package.json'), cwd: home, home,
      overlays: [], telemetryDisabledEnv: undefined }
    const ctx = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', profile), (ctx) => {
      ctx.provide('profileContext', profile)
      Object.assign(ctx.loader.builtins, { editor: ConfigEditor, settings: Settings, storage: Storage,
        json: JsonStorage, domain: Domain, atlas: AtlasWorkbench })
    })
    contexts.push(ctx)
    const descriptor = ctx.settings.describe({ redactSecrets: true }).find(value => value.ns === 'atlas-workbench')
    expect(descriptor?.value).toEqual({ captureEnabled: true, captureSaveDelayMs: expected })
    expect(descriptor?.autoGenerate).toBe(false)
  },
)
