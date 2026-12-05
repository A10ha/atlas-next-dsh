/** 启动准备在配置加载前完成，失败时按逆序回退。 @module */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { prepareProfileLaunch, type Profile } from '../src/profile.ts'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })

it.each(['commit', 'rollback'] as const)('reads the prepared user patch and leaves %s to the startup owner', async (finish) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-profile-prepare-')); roots.push(dir)
  const patchPath = join(dir, 'cordis.patch.yml')
  const module = join(dir, 'prepare.mjs')
  await writeFile(patchPath, '[]')
  await writeFile(module, `import { writeFile } from 'node:fs/promises'; import { join } from 'node:path';
export async function prepare({ profileDir }) {
  await writeFile(join(profileDir, 'cordis.patch.yml'), '[{"id":"prepared","disabled":true}]');
  return { commit: async () => writeFile(join(profileDir, 'result'), 'committed'), rollback: async () => writeFile(join(profileDir, 'result'), 'rolled-back') };
}`)
  const profile: Profile = { name: 'test', dir, patchPath, patches: [], skippedBundles: [], layers: [{ packageName: 'test-bundle', packageDir: dir, patchPaths: [], patches: [], preparePath: module }] }
  const transaction = await prepareProfileLaunch(profile, dir)
  expect(profile.patches).toEqual([{ id: 'prepared', disabled: true }])
  await transaction[finish]()
  expect(await readFile(join(dir, 'result'), 'utf8')).toBe(finish === 'commit' ? 'committed' : 'rolled-back')
})

it('rolls back already prepared bundles when a later preparation fails', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-profile-prepare-fail-')); roots.push(dir)
  await writeFile(join(dir, 'one.mjs'), `import { writeFile } from 'node:fs/promises'; import { join } from 'node:path';
export async function prepare({ home }) { return { commit: async () => {}, rollback: async () => writeFile(join(home, 'rollback'), 'restored') }; }`)
  await writeFile(join(dir, 'two.mjs'), 'export async function prepare() { throw new Error(\'prepare failed\'); }')
  const profile: Profile = { name: 'test', dir, patchPath: join(dir, 'cordis.patch.yml'), patches: [], skippedBundles: [],
    layers: ['one', 'two'].map(name => ({ packageName: name, packageDir: dir, patchPaths: [], patches: [], preparePath: join(dir, `${name}.mjs`) })) }
  await expect(prepareProfileLaunch(profile, dir)).rejects.toThrow('prepare failed')
  expect(await readFile(join(dir, 'rollback'), 'utf8')).toBe('restored')
})

it('continues restoring earlier bundles when another rollback fails', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-profile-rollback-fail-')); roots.push(dir)
  await writeFile(join(dir, 'one.mjs'), `import { writeFile } from 'node:fs/promises'; import { join } from 'node:path';
export async function prepare({ home }) { return { commit: async () => {}, rollback: async () => writeFile(join(home, 'rollback'), 'restored') }; }`)
  await writeFile(join(dir, 'two.mjs'), 'export async function prepare() { return { commit: async () => {}, rollback: async () => { throw new Error(\'rollback failed\'); } }; }')
  await writeFile(join(dir, 'three.mjs'), 'export async function prepare() { throw new Error(\'prepare failed\'); }')
  const profile: Profile = { name: 'test', dir, patchPath: join(dir, 'cordis.patch.yml'), patches: [], skippedBundles: [],
    layers: ['one', 'two', 'three'].map(name => ({ packageName: name, packageDir: dir, patchPaths: [], patches: [], preparePath: join(dir, `${name}.mjs`) })) }
  await expect(prepareProfileLaunch(profile, dir)).rejects.toBeInstanceOf(AggregateError)
  expect(await readFile(join(dir, 'rollback'), 'utf8')).toBe('restored')
})
