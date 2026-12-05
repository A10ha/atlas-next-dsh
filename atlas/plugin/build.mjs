import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transform } from 'lightningcss'
import { Rolldown } from 'tsdown'
import { buildTypes } from './build-types.mjs'
import { ICON_ARTWORK, ICON_REGULAR_STROKE } from '../../packages/client/ui-primitives/src/icons/artwork.ts'

const workspace = fileURLToPath(new URL('../../', import.meta.url))
const source = fileURLToPath(new URL('./', import.meta.url))
const output = join(workspace, 'atlas', '.local')
await mkdir(output, { recursive: true })
const staging = await mkdtemp(join(output, 'dsh-atlas-pack-'))
const bundle = join(staging, 'bundle')
const lib = join(bundle, 'lib')
const browser = join(staging, 'browser')
await mkdir(lib, { recursive: true })
await mkdir(browser)

const workbench = join(workspace, 'packages', 'atlas', 'atlas-workbench', 'lib')
const memory = join(workspace, 'packages', 'atlas', 'atlas-memory', 'lib')
const decision = join(workspace, 'packages', 'atlas', 'atlas-decision', 'lib')
const decisionAudit = join(workspace, 'packages', 'experimental', 'atlas-decision-audit', 'lib', 'index.js')
const approval = join(workspace, 'packages', 'atlas', 'atlas-approval', 'lib')
const takeoverInbox = join(workspace, 'packages', 'experimental', 'atlas-takeover-inbox', 'src', 'index.ts')
const learning = join(workspace, 'packages', 'atlas', 'atlas-learning', 'lib')
const agents = join(workspace, 'packages', 'atlas', 'atlas-agents', 'lib')
const channels = join(workspace, 'packages', 'atlas', 'atlas-channels', 'lib')
const query = join(workspace, 'packages', 'session-query')
const sessionController = join(workspace, 'packages', 'api', 'session-controller', 'lib')
const standalone = ['costs', 'balances', 'dashboard', 'recovery']
const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'))
const args = process.argv.slice(2)
if (args.length > 0) {
  if (args.length !== 2 || args[0] !== '--probe-dsh' || args[1] !== '0.2.3-alpha.3') {
    throw new Error('Usage: node atlas/plugin/build.mjs [--probe-dsh 0.2.3-alpha.3]')
  }
  const previous = manifest.engines.dsh
  manifest.engines.dsh = args[1]
  manifest.version += '.dsh23'
  manifest.publishConfig.tag = 'alpha-dsh23'
  for (const [name, version] of Object.entries(manifest.peerDependencies)) {
    if (version === previous) manifest.peerDependencies[name] = args[1]
  }
  Object.assign(manifest.peerDependencies, {
    '@deepseek-ai/cordis': '4.2.0-alpha.2',
    '@deepseek-ai/cosmokit': '1.10.0-alpha.2',
    '@deepseek-ai/cordis-plugin-include': '1.2.0-alpha.2',
    '@deepseek-ai/schemastery': '3.20.0-alpha.2',
  })
  delete manifest.peerDependencies['@deepseek-ai/dsh-tool-executor-native']
  manifest.peerDependencies['@deepseek-ai/dsh-tool-registry-native'] = args[1]
  manifest.peerDependencies['@deepseek-ai/dsh-client-ui-workspace'] = args[1]
  manifest.dependencies['@deepseek-ai/dsh-browser-use'] = args[1]
}
// 源码目录不能直接发布，只有完整暂存包允许发布。
delete manifest.private
function replaceImport(code, from, originalName, replacement) {
  const specifier = `from "${originalName}"`
  if (!code.includes(specifier)) throw new Error(`Atlas domain artifact no longer imports ${originalName}: ${from}`)
  return code.replaceAll(specifier, 'from "' + replacement + '"')
}
async function copyDomain(from, to, originalName, replacement = './decision-domain.js') {
  const code = await readFile(from, 'utf8')
  await writeFile(join(lib, to), replaceImport(code, from, originalName, replacement))
}
async function copyAuditDomain(from, to, originalName) {
  let code = await readFile(from, 'utf8')
  if (originalName !== undefined) code = replaceImport(code, from, originalName, './decision-domain.js')
  if (args.length > 0) {
    const legacy = 'import { NativeToolExecutor } from "@deepseek-ai/dsh-tool-executor-native";'
    if (!code.includes(legacy)) throw new Error(`Atlas audit artifact no longer imports its legacy executor: ${from}`)
    // 后台会话各自选择原生根注册表，调用点继续限制继承的工具。
    code = code.replace(legacy, 'import { NativeToolRegistry as AuditToolRegistry } from "@deepseek-ai/dsh-tool-registry-native";')
      .replaceAll(/\b(\w+)\.tools\.setExecutor\(new NativeToolExecutor\(\1\)\)/gu, '$1.tools.setRoot(new AuditToolRegistry())')
    if (code.includes('NativeToolExecutor')) throw new Error(`Unmapped Atlas audit executor in ${from}`)
  }
  await writeFile(join(lib, to), code)
}
async function copyApprovalDomain() {
  const code = await readFile(join(approval, 'index.js'), 'utf8')
  const imports = [
    ['@deepseek-ai/dsh-atlas-decision', './decision-domain.js'],
    ['@deepseek-ai/dsh-tool-fs', './reviewed-fs.js'],
  ]
  let portable = code
  for (const [from, to] of imports) {
    if (!portable.includes('from "' + from + '"')) throw new Error(`Missing review dependency: ${from}`)
    portable = portable.replaceAll('from "' + from + '"', 'from "' + to + '"')
  }
  await writeFile(join(lib, 'approval-domain.js'), portable)
}
await Promise.all([
  ...['cordis.patch.yml', 'locale', 'icon.svg'].map(name =>
    cp(join(source, name), join(bundle, name), { recursive: true })),
  cp(join(source, 'PUBLIC.md'), join(bundle, 'README.md')),
  readFile(join(source, 'README.md'), 'utf8').then(contents =>
    writeFile(join(bundle, 'README.en.md'), contents.replace('(PUBLIC.md)', '(README.md)'))),
  readFile(join(source, 'README.zh.md'), 'utf8').then(contents => writeFile(join(bundle, 'README.zh.md'),
    contents.replace('[English](README.md)', '[English](README.en.md)').replace('(PUBLIC.md)', '(README.md)'))),
  cp(join(workspace, 'LICENSE'), join(bundle, 'LICENSE')),
  cp(join(workspace, 'packages', 'client', 'ui-atlas-channels', 'THIRD-PARTY-NOTICES.txt'), join(bundle, 'THIRD-PARTY-NOTICES.txt')),
  cp(join(workspace, 'packages', 'client', 'ui-atlas-channels', 'lib', 'assets'), join(lib, 'assets'), { recursive: true }),
  cp(join(source, 'host.mjs'), join(lib, 'index.js')),
  cp(join(source, 'plugin-manager-host.mjs'), join(lib, 'plugin-manager-host.js')),
  writeFile(join(lib, 'workspace-config.js'), args.length === 0 ? 'export const Config = undefined\n'
    : 'export { Config } from "@deepseek-ai/dsh-client-ui-workspace"\n'),
  cp(join(workbench, 'index.js'), join(lib, 'workbench.js')),
  cp(join(workbench, 'typert.host.js'), join(lib, 'workbench.typert.js')),
  cp(join(source, 'memory.mjs'), join(lib, 'memory.js')),
  copyAuditDomain(join(memory, 'index.js'), 'memory-domain.js'),
  cp(join(memory, 'compaction.js'), join(lib, 'compaction.js')),
  cp(join(memory, 'typert.host.js'), join(lib, 'memory.typert.js')),
  cp(join(source, 'decision.mjs'), join(lib, 'decision.js')),
  cp(join(decision, 'index.js'), join(lib, 'decision-domain.js')),
  cp(join(decision, 'typert.host.js'), join(lib, 'decision.typert.js')),
  copyDomain(decisionAudit, 'decision.audit.js', '@deepseek-ai/dsh-atlas-decision'),
  cp(join(source, 'approval.mjs'), join(lib, 'approval.js')),
  cp(join(source, 'reviewed-fs-tools.mjs'), join(lib, 'reviewed-fs-tools.js')),
  cp(join(approval, 'typert.host.js'), join(lib, 'approval.typert.js')),
  copyApprovalDomain(),
  cp(join(source, 'learning.mjs'), join(lib, 'learning.js')),
  copyAuditDomain(join(learning, 'index.js'), 'learning-domain.js', '@deepseek-ai/dsh-atlas-decision/types'),
  cp(join(learning, 'typert.host.js'), join(lib, 'learning.typert.js')),
  cp(join(source, 'agents.mjs'), join(lib, 'agents.js')),
  cp(join(source, 'skills.mjs'), join(lib, 'skills.js')),
  cp(join(source, 'tools.mjs'), join(lib, 'tools.js')),
  cp(join(source, 'mcp-resources.mjs'), join(lib, 'mcp-resources.js')),
  copyAuditDomain(join(agents, 'index.js'), 'agents-domain.js'),
  cp(join(agents, 'binding.js'), join(lib, 'role-binding.js')),
  cp(join(source, 'purge-binding.mjs'), join(lib, 'purge-binding.js')),
  cp(join(source, 'purge.mjs'), join(lib, 'purge.js')),
  cp(join(source, 'purge-sandbox.mjs'), join(lib, 'purge-sandbox.js')),
  cp(join(source, 'purge-approval.mjs'), join(lib, 'purge-approval.js')),
  cp(join(source, 'purge-policy-loader.mjs'), join(lib, 'purge-policy-loader.js')),
  cp(join(agents, 'typert.host.js'), join(lib, 'agents.typert.js')),
  cp(join(source, 'channels.mjs'), join(lib, 'channels.js')),
  cp(join(channels, 'index.js'), join(lib, 'channels-domain.js')),
  cp(join(channels, 'typert.host.js'), join(lib, 'channels.typert.js')),
  cp(join(source, 'audit-session.mjs'), join(lib, 'audit-session.js')),
  cp(join(source, 'history.mjs'), join(lib, 'history.js')),
  cp(join(sessionController, 'typert.host.js'), join(lib, 'history.host-schema.js')),
  cp(join(sessionController, 'typert.remote-client.js'), join(browser, 'history.remote-schema.js')),
  cp(join(source, 'history.remote.mjs'), join(browser, 'history.remote.js')),
  copyDomain(join(query, 'session-query-sqlite', 'lib', 'index.js'), 'history-sqlite.js',
    '@deepseek-ai/dsh-session-query', './history-query.js'),
  writeFile(join(lib, 'history-query.js'), [
    'export { default } from "@deepseek-ai/dsh-session-query"',
    'export * from "@deepseek-ai/dsh-session-query"',
    'export { buildSessionMessageSearchDocuments } from "./history-documents.js"',
    '',
  ].join('\n')),
  writeFile(join(browser, 'history.client.js'), 'export * from ' + JSON.stringify(join(source, 'history.client.mjs')) + '\n'),
  writeFile(join(browser, 'chat-bot-source.js'), 'export * from ' + JSON.stringify(join(source, 'chat-bot-source.mjs')) + '\n'),
  writeFile(join(browser, 'trajectory.client.js'), 'export * from ' + JSON.stringify(join(source, 'trajectory.client.mjs')) + '\n'),
  ...standalone.flatMap((name) => {
    const artifacts = join(workspace, 'packages', 'atlas', `atlas-${name}`, 'lib')
    return [
      cp(join(source, `${name}.mjs`), join(lib, `${name}.js`)),
      cp(join(artifacts, 'index.js'), join(lib, `${name}-domain.js`)),
      cp(join(artifacts, 'typert.host.js'), join(lib, `${name}.typert.js`)),
      cp(join(artifacts, 'typert.remote-client.js'), join(browser, `${name}.remote.js`)),
    ]
  }),
  cp(join(source, 'client.mjs'), join(browser, 'index.mjs')),
  cp(join(source, 'client-styles.mjs'), join(browser, 'client-styles.mjs')),
  cp(join(workbench, 'typert.remote-client.js'), join(browser, 'workbench.remote.js')),
  cp(join(memory, 'typert.remote-client.js'), join(browser, 'memory.remote.js')),
  cp(join(decision, 'typert.remote-client.js'), join(browser, 'decision.remote.js')),
  cp(join(approval, 'typert.remote-client.js'), join(browser, 'approval.remote.js')),
  cp(join(learning, 'typert.remote-client.js'), join(browser, 'learning.remote.js')),
  cp(join(agents, 'typert.remote-client.js'), join(browser, 'agents.remote.js')),
  cp(join(channels, 'typert.remote-client.js'), join(browser, 'channels.remote.js')),
])

const reviewHost = await Rolldown.rolldown({
  input: {
    'reviewed-fs': join(source, 'reviewed-fs.mjs'),
    'approval-record': join(workspace, 'packages', 'experimental', 'atlas-decision-audit', 'src', 'file-review.ts'),
  },
  plugins: [{
    name: 'atlas-reviewed-file-definition',
    resolveId(specifier, importer) {
      if (specifier !== '@deepseek-ai/dsh-tools') return
      if (importer === join(workspace, 'packages', 'fs', 'tool-fs', 'src', 'write.ts') ||
          importer === join(workspace, 'packages', 'fs', 'tool-fs', 'src', 'edit.ts')) {
        return { id: './reviewed-fs-tools.js', external: true }
      }
      return { id: specifier, external: true }
    },
  }],
  external: [/^@deepseek-ai\/(?!dsh-tools$)/u],
  platform: 'node',
})
try {
  await reviewHost.write({ dir: lib, format: 'es' })
} finally { await reviewHost.close() }

const searchHost = await Rolldown.rolldown({
  input: {
    'history-documents': join(query, 'session-query', 'src', 'message-documents.ts'),
    'history-authorization': join(sessionController, '..', 'src', 'message-search.ts'),
  },
  external: ['@deepseek-ai/dsh-session-query'],
  platform: 'node',
})
try {
  await searchHost.write({ dir: lib, format: 'es' })
} finally { await searchHost.close() }

const portableHost = await Rolldown.rolldown({
  input: { browser: join(source, 'browser.mjs'), 'memory-presets': join(source, 'memory-presets.mjs'), 'takeover-inbox': takeoverInbox },
  plugins: [{
    name: 'atlas-browser-provider-name',
    resolveId(specifier) {
      if (specifier === '@deepseek-ai/dsh-browser-use/brand') return join(workspace, 'packages/browser-use/browser-use/src/brand.ts')
    },
  }],
  external: ['@deepseek-ai/schemastery', '@deepseek-ai/dsh-browser-use', '@deepseek-ai/dsh-mcp-client', '@deepseek-ai/dsh-scope', '@deepseek-ai/dsh-session', '@deepseek-ai/cordis-plugin-include', '@deepseek-ai/dsh-agent-preset-registry', 'js-yaml', 'zod'],
  platform: 'node',
})
try {
  await portableHost.write({ dir: lib, format: 'es' })
} finally { await portableHost.close() }

// 复用 Atlas 构建的浏览器工厂，在同一个 Cordis 组合中加载。
const prelude = 'window.__ModuleLoader__.load({'
async function writeClientFactory(artifact, owner, feature, factoryName, extraParameter = '') {
  await writeFile(join(browser, `${feature}.client.js`), [
    `export function ${factoryName}(require, addStyle${extraParameter}) {`,
    '  let plugin',
    '  const load = ({ factory, meta }) => {',
    '    plugin = factory(require)',
    `    for (const [path, sheet] of Object.entries(meta?.().stylesheets ?? {})) addStyle(${JSON.stringify(`${feature}/`)} + path, sheet.text({ asset: require.asset }))`,
    '  }',
    artifact.replace(prelude, 'load({')
      .replaceAll(`${owner}/`, `${manifest.name}/${feature}/`)
      .replaceAll(`plugins/${manifest.name}/${feature}/assets/`, `plugins/${manifest.name}/assets/`)
      .replaceAll(owner, manifest.name)
      .replace(/^\/\/# sourceMappingURL=.*$/mu, ''),
    '  return plugin',
    '}',
    '',
  ].join('\n'))
}
async function copyClient(feature, factoryName, directory = `ui-atlas-${feature}`, adapt = artifact => artifact) {
  const owner = `@deepseek-ai/dsh-client-${directory}`
  const artifact = await readFile(join(workspace, 'packages', 'client', directory, 'lib', 'client.js'), 'utf8')
  if (!artifact.startsWith(prelude) || !artifact.includes(`id: "${owner}"`)) {
    throw new Error(`Atlas ${feature} Client artifact has an unexpected entry format. Run the repository artifact build.`)
  }
  await writeClientFactory(adapt(artifact), owner, feature, factoryName)
}

function patchStockClient(artifact, fragment, replacement, count = 1) {
  if (artifact.split(fragment).length !== count + 1) throw new Error(`Unexpected stock Client fragment: ${fragment}`)
  return artifact.replaceAll(fragment, () => replacement)
}

function adaptStockWorkspace(artifact) {
  const edits = [
    ['const list=useSessions(state=>state);', 'const list=useSessions(state=>state);const browsingList=useBrowsingSessions(list);'],
    ['(FlatList,{useSessionAccess,usePanelInfo,list,', '(FlatList,{useSessionAccess,usePanelInfo,list:browsingList,'],
    ['(SessionTree,{useSessionAccess,useWorkspaceAccess,usePanelInfo,list,', '(SessionTree,{useSessionAccess,useWorkspaceAccess,usePanelInfo,list:browsingList,'],
    ['const shortcutControls=createWorkspaceShortcutControls();', 'const shortcutControls=createWorkspaceShortcutControls();bindTitleSearch?.(shortcutControls.search);'],
    ['requestSearch:shortcutControls.search', 'requestSearch:historySearch?.open??shortcutControls.search'],
    ['installWorkspaceShortcuts(ctx,uiWorkspace,shortcutControls,', 'installWorkspaceShortcuts(ctx,uiWorkspace,{...shortcutControls,search:historySearch?.open??shortcutControls.search},'],
    ['onClick:()=>{requestSearch()}', 'onClick:event=>{if(historySearch!==undefined)event.stopPropagation();requestSearch()}', 2],
    ['"aria-label":t(`search.sessions.aria`)', '"aria-label":historySearch?.label()??t(`search.sessions.aria`)', 2],
    ['label:t(`search`),shortcutKeys:searchShortcut', 'label:historySearch?.label()??t(`search`),shortcutKeys:searchShortcut', 2],
  ]
  return edits.reduce((code, [fragment, replacement, count]) => patchStockClient(code, fragment, replacement, count), artifact)
}

function adaptStockSidebar(artifact) {
  const entries = 'ctx.slots.entriesOfSlot(`sidebar.panellist`)'
  const panels = patchStockClient(artifact, `${entries}.map(`, `${entries}.filter(({options})=>!atlasNavigation||options.id!=="plugins").map(`)
  return patchStockClient(panels, 'const hasEntryActions=useEntryActions(registered=>registered);',
    'const hasEntryActions=useEntryActions(registered=>registered)&&!atlasNavigation;')
}

function adaptStockLayout(artifact) {
  const children = '"main":{kind:`keyed`,scope:`root`},'
  const layout = patchStockClient(artifact, children, children + '"main.status":{kind:`list`,scope:`root`},')
  return patchStockClient(layout, 'CenterColumn,{inert:drawerOpen,children:main}',
    'CenterColumn,{inert:drawerOpen,children:[renderSlot(`main.status`,{}),main]}')
}

async function copyStockClient(feature, factoryName, checksums, adapt, extraParameter) {
  const owner = `@deepseek-ai/dsh-client-ui-${feature}`
  const release = `${owner}@${manifest.engines.dsh}`
  const archive = spawnSync('npm', ['pack', release, '--json', '--ignore-scripts', '--prefer-offline',
    '--registry=https://registry.npmjs.org', '--pack-destination', staging], { encoding: 'utf8', cwd: staging })
  if (archive.status !== 0) throw new Error(`Cannot obtain ${release}: ${archive.error?.message ?? archive.stderr}`)
  const [{ filename }] = JSON.parse(archive.stdout)
  const extracted = spawnSync('tar', ['-xOf', join(staging, filename), 'package/lib/client.js'], { encoding: 'utf8' })
  if (extracted.status !== 0) throw new Error(`Cannot read ${release} Client: ${extracted.error?.message ?? extracted.stderr}`)
  const checksum = checksums[manifest.engines.dsh]
  if (createHash('sha256').update(extracted.stdout).digest('hex') !== checksum) throw new Error(`Unexpected ${release} Client artifact`)
  await writeClientFactory(adapt(extracted.stdout), owner, feature, factoryName, extraParameter)
}
await Promise.all([
  copyClient('workbench', 'createWorkbenchClient'), copyClient('memory', 'createMemoryClient'), copyClient('decision', 'createDecisionClient'),
  copyClient('agents', 'createAgentsClient'), copyClient('channels', 'createChannelsClient'),
  copyClient('costs', 'createCostsClient'), copyClient('dashboard', 'createDashboardClient'), copyClient('guide', 'createGuideClient'),
  copyClient('recovery', 'createRecoveryClient'), copyClient('schedule', 'createScheduleClient', 'ui-schedule'),
  copyClient('plugin-manager', 'createPluginManagerClient', 'ui-plugin-manager', artifact =>
    patchStockClient(artifact, 'updatable: bundle.updatable,', 'updatable: bundle.updatable ?? (bundle.update === "registry"),')),
  copyStockClient('workspace', 'createWorkspaceClient', {
    '0.2.2-rc.5': '3ff4116dc91b7dc5cc57e7672e0d7935f992b339be3444a7a72992df218765ba',
    '0.2.3-alpha.3': 'c5184d5269e85aaef6b03a845555094ba22f28e19c95b2ba1f694fdd687d089b',
  }, adaptStockWorkspace, ', useBrowsingSessions, historySearch, bindTitleSearch'),
  copyStockClient('sidebar', 'createSidebarClient', {
    '0.2.2-rc.5': '4fa43eb1a1166a5cae250a9e77a8c5bae4dc08a19daeb9ac6704dbe1fd617061',
    '0.2.3-alpha.3': 'e1e33763c3e6dca163366e575a80232ff80beb86a56e08ff3dfc2a41687bb5a3',
  }, adaptStockSidebar, ', atlasNavigation'),
  copyStockClient('layout', 'createLayoutClient', {
    '0.2.2-rc.5': 'dfbc793b4147fd695fdb2a57c0982d73c668e57493f609945d5d04fb36fdd48e',
    '0.2.3-alpha.3': '7bf3ef6f34f0e0c5a3e7ded683080c70279858196ba3f8fc31b823d48ce54ded',
  }, adaptStockLayout),
])

// 用原有组件补齐原版 0.2.2-rc.5 尚未导出的界面组件。
const primitives = '@deepseek-ai/dsh-client-ui-primitives'
const primitivesSource = join(workspace, 'packages', 'client', 'ui-primitives', 'src')
const workspaceSource = join(workspace, 'packages', 'client', 'ui-workspace', 'src')
const trajectorySource = join(workspace, 'packages', 'client', 'ui-trajectory', 'src')
const primitiveEntry = join(browser, 'primitives.js')
const searchPrimitives = join(browser, 'history-primitives.js')
await writeFile(searchPrimitives, [
  'export { Button, FileTypeIcon, IconSearchOutlineRegular, Input, Modal, Tooltip, extractMarkdownPlainText } from ' + JSON.stringify(primitives),
  'export { Select } from "./primitives.js"',
  '',
].join('\n'))
const gridArtwork = ICON_ARTWORK['grid-outline'].svg(ICON_REGULAR_STROKE).replace(/^<svg[^>]*>|<\/svg>$/gu, '')
await writeFile(primitiveEntry, [
  ...[
    ['AnchoredPanel', 'AnchoredPanel.tsx'], ['EmptyIllustration', 'EmptyIllustration.tsx'],
    ['Select', 'Select.tsx'], ['DOCUMENT_ZOOM', 'document-zoom.ts'], ['useAnchoredPosition', 'useAnchoredPosition.ts'],
  ].map(([name, file]) => `export { ${name} } from ${JSON.stringify(join(primitivesSource, file))}`),
  'import { createElement } from "react"',
  `export function IconGridOutlineRegular({ size = 16 } = {}) {
    return createElement("svg", { width: size, height: size, viewBox: "0 0 16 16", fill: "none",
      stroke: "currentColor", strokeWidth: ${ICON_REGULAR_STROKE}, "aria-hidden": true, focusable: false,
      "data-icon": "dsw-icon-grid-outline-regular", dangerouslySetInnerHTML: { __html: ${JSON.stringify(gridArtwork)} } })
  }`,
].join('\n'))

const stockImports = new Set([
  './Button.tsx', './MenuSurface.tsx', './ShortcutKeys.tsx', './Tooltip.tsx',
  './focus.ts', './icons/index.tsx', './useModalLayer.ts',
])
const compatPrimitives = {
  name: 'atlas-stock-primitives',
  resolveId(specifier, importer) {
    if (specifier === primitives && importer?.startsWith(`${workspaceSource}/`)) return searchPrimitives
    if (importer?.startsWith(`${primitivesSource}/`) && stockImports.has(specifier)) return { id: primitives, external: true }
    if ([primitivesSource, workspaceSource, trajectorySource].some(path => importer?.startsWith(`${path}/`))) {
      if (!specifier.endsWith('.module.css')) return
      return `\0atlas-css:${relative(workspace, resolve(dirname(importer), specifier))}.js`
    }
  },
  async load(id) {
    if (!id.startsWith('\0atlas-css:')) return
    const file = resolve(workspace, id.slice('\0atlas-css:'.length, -'.js'.length))
    const { code, exports } = transform({ filename: basename(file), code: await readFile(file), cssModules: true })
    const classes = Object.fromEntries(Object.keys(exports).sort().map(name => [name, exports[name].name]))
    return `
      import { defineStyle } from ${JSON.stringify(join(browser, 'client-styles.mjs'))}
      defineStyle(${JSON.stringify(relative(workspace, file))}, ${JSON.stringify(Buffer.from(code).toString('utf8'))})
      export default ${JSON.stringify(classes)}
    `
  },
}

const client = await Rolldown.rolldown({
  cwd: browser,
  input: 'index.mjs',
  external: (id, importer) => id === primitives
    ? !importer?.startsWith(`${workspaceSource}/`)
    : ['zod', 'react', 'react/jsx-runtime', 'react-dom', '@tanstack/react-virtual', '@deepseek-ai/dsh-client-store'].includes(id),
  platform: 'browser',
  transform: { jsx: 'react-jsx' },
  plugins: [compatPrimitives],
})
try {
  await client.write({
    file: join(lib, 'client.js'),
    format: 'cjs',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(manifest.name)}, factory: (require) => { const exports = {};`,
    footer: 'return exports; } });',
  })
} finally {
  await client.close()
}

await buildTypes(workspace, lib, manifest)
await writeFile(join(bundle, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
const pack = spawnSync('pnpm', ['pack', '--pack-destination', staging], {
  cwd: bundle, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
})
if (pack.error !== undefined) throw pack.error
if (pack.status !== 0) throw new Error(`pnpm pack failed (${pack.status ?? pack.signal})`)
process.stdout.write(pack.stdout)
