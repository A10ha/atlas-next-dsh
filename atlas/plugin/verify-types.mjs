/** 验证消费者只能使用其独立安装产物中的声明与依赖。 */
import { spawnSync } from 'node:child_process'
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.argv.length !== 3) throw new Error('Usage: node atlas/plugin/verify-types.mjs ATLAS_BUNDLE_TARBALL')
const bundle = resolve(process.argv[2])
const root = await mkdtemp(join(tmpdir(), 'atlas-dsh-type-consumer-'))
const tsc = fileURLToPath(new URL('../../node_modules/typescript/bin/tsc', import.meta.url))
const fixture = new URL('./type-consumer.mts', import.meta.url)
const nodeTypes = JSON.parse(await readFile(new URL('../../node_modules/@types/node/package.json', import.meta.url), 'utf8')).version
const yamlTypes = JSON.parse(await readFile(new URL('../../node_modules/@types/js-yaml/package.json', import.meta.url), 'utf8')).version

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', timeout: 180000 })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) throw new Error(`${command} exited with code ${result.status ?? result.signal}`)
}

try {
  await cp(fixture, join(root, 'consumer.mts'))
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'atlas-dsh-type-consumer', private: true,
    type: 'module', dependencies: { '@atlas-next/dsh-atlas': `file:${bundle}`, '@types/node': nodeTypes, '@types/js-yaml': yamlTypes } }) + '\n')
  await writeFile(join(root, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, module: 'NodeNext', lib: ['ESNext', 'DOM'], types: ['node', 'js-yaml'] },
    files: ['consumer.mts'],
  }) + '\n')
  run('pnpm', ['install', '--ignore-scripts', '--prefer-offline', '--registry=https://registry.npmjs.org'])
  const installed = JSON.parse(await readFile(join(root, 'node_modules', '@atlas-next', 'dsh-atlas', 'package.json'), 'utf8'))
  if (installed.peerDependencies['@deepseek-ai/dsh-client-ui-workspace'] !== undefined) {
    await appendFile(join(root, 'consumer.mts'), '\nconst workspace = Workbench.Config({ recentViewLimit: 12 });\n'
      + 'const limit: number = workspace.recentViewLimit.get();\nvoid limit;\n')
  }
  run(process.execPath, [tsc, '--project', 'tsconfig.json'])
  console.log(JSON.stringify({ package: installed.name, version: installed.version, dsh: installed.engines.dsh,
    typedExports: Object.values(installed.exports).filter(value => typeof value === 'object' && value.types).length,
    isolatedStrictNodeNextConsumer: true }))
} finally {
  await rm(root, { recursive: true, force: true })
}
