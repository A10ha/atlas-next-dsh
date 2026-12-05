/** 独立包声明复用领域编译产物；公开入口的构造与配置由适配层声明。 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'

const classDomains = {
  index: 'workbench', memory: 'memory', decision: 'decision', approval: 'approval',
  learning: 'learning', channels: 'channels', costs: 'costs', balances: 'balances',
  dashboard: 'dashboard', recovery: 'recovery',
}
const context = 'import type { Context } from "@deepseek-ai/cordis";'
const schema = 'import type Schema from "@deepseek-ai/schemastery";'
const inject = 'export declare const inject: string[];'

function sourceFile(path, text) {
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
}

function moduleReferences(file) {
  const names = []
  const visit = (node) => {
    const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
      : ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) ? node.argument.literal
        : undefined
    if (specifier !== undefined && ts.isStringLiteral(specifier)) names.push(specifier)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return names
}

function namedDeclarations(file, names) {
  return names.map(name => {
    const declaration = file.statements.find(node =>
      (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name?.text === name)
    if (declaration === undefined) throw new Error(`Missing declaration ${name} in ${file.fileName}`)
    return declaration.getFullText(file).trim()
  }).join('\n')
}

function declarationName(specifier) {
  return specifier.replace(/\.(?:ts|js)$/u, '') + '.d.ts'
}

function referencePath(from, to) {
  const path = relative(dirname(from), to).replaceAll('\\', '/').replace(/\.d\.ts$/u, '.js')
  return path.startsWith('.') ? path : './' + path
}

/**
 * 在暂存包写入声明闭包及条件导出，拒绝指向未随包发布的引用。
 * @param {string} workspace 完成领域构建的工作区。
 * @param {string} lib 当前候选包的 lib 目录。
 * @param {object} manifest 暂存包清单。
 */
export async function buildTypes(workspace, lib, manifest) {
  const typeRoot = join(lib, 'types')
  const domainRoot = domain => join(workspace, 'packages', 'atlas', `atlas-${domain}`, 'lib', 'types')
  const domains = new Map(Object.values(classDomains).concat('agents').map(domain => [domainRoot(domain), join(typeRoot, domain)]))
  const reviewedEffects = join(workspace, 'packages', 'fs', 'tool-fs', 'lib', 'types', 'effects.d.ts')
  const effectTarget = join(typeRoot, 'reviewed-fs', 'effects.d.ts')
  const takeover = join(workspace, 'packages', 'experimental', 'atlas-takeover-inbox', 'lib', 'types', 'index.d.ts')
  const pending = new Map()
  const publicEntries = new Set()
  const nativePackages = new Set(Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }))
  const mountWorkspace = nativePackages.has('@deepseek-ai/dsh-client-ui-workspace')
  const domainType = (domain, file) => {
    const root = domainRoot(domain)
    if (!domains.has(root)) throw new Error(`Unknown Atlas declaration domain: ${domain}`)
    const target = join(domains.get(root), file)
    pending.set(target, join(root, file))
    return target
  }
  const write = async (target, content) => {
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content.trim() + '\n')
  }
  const entry = async (name, content) => {
    publicEntries.add(name)
    await write(join(lib, `${name}.d.ts`), content)
  }
  for (const [name, domain] of Object.entries(classDomains)) {
    const target = domainType(domain, 'index.d.ts')
    const module = JSON.stringify(referencePath(join(lib, `${name}.d.ts`), target))
    const domainTypes = JSON.stringify(referencePath(join(lib, `${name}.d.ts`), domainType(domain, 'types.d.ts')))
    if (name === 'index' && mountWorkspace) {
      await entry(name, `${context}
${schema}
import Domain, { type Config as WorkbenchConfig } from ${module};
import type { Config as NavigationConfig } from "@deepseek-ai/dsh-client-ui-workspace";
export type * from ${domainTypes};
/** 素材与原版 Workspace 共用的已解析配置。 */
export type Config = WorkbenchConfig & NavigationConfig;
type Input = Parameters<typeof Domain.Config>[0] & Parameters<typeof NavigationConfig>[0];
/** 挂载素材服务及原版 Workspace 所读取的同步配置。 */
declare const AtlasPlugin: Omit<typeof Domain, "Config"> & {
    readonly Config: Schema<Input, Config>;
    new (ctx: Context, config?: Config): Domain;
};
export default AtlasPlugin;`)
      continue
    }
    const config = `import type { Config } from ${module};\nexport type { Config } from ${module};`
    const optional = name === 'index' || domain === 'dashboard' ? '?' : ''
    const argument = `, config${optional}: Config`
    await entry(name, `${context}
import Domain from ${module};
${config}
export type * from ${domainTypes};
/** 将 Atlas 领域服务挂载到当前原版 DSH 配置档。 */
export default class AtlasPlugin extends Domain {
    constructor(ctx: Context${argument});
}`)
  }
  const pureAdapters = ['memory-presets', 'skills', 'tools', 'mcp-resources', 'purge-binding', 'purge-sandbox', 'purge-approval']
  for (const name of pureAdapters) {
    const result = name === 'purge-binding' ? 'void' : 'Promise<void>'
    await entry(name, `${context}
${inject}
export declare function apply(ctx: Context): ${result};`)
  }
  const clientConfig = mountWorkspace ? 'import("@deepseek-ai/dsh-client-ui-workspace").Config' : 'object'
  await entry('plugin-manager-host', `import PluginRegistryProbe from "@deepseek-ai/dsh-client-ui-plugin-manager";
export default class AtlasPluginRegistryProbe extends PluginRegistryProbe {}`)
  const remotes = Object.values(classDomains).concat('agents')
  for (const domain of remotes) {
    pending.set(join(typeRoot, 'remote', `${domain}.d.ts`), resolve(domainRoot(domain), '../typert.remote-client.d.ts'))
  }
  await entry('client', `${context}
import type { TypertRemoteNamespaceMap } from "@deepseek-ai/dsh-typert-protocol";
import type {} from "./history.js";
${remotes.map(domain => `import type {} from "./types/remote/${domain}.js";`).join('\n')}
/** 可由原版 Client 远程调用层解析的 Atlas 命名空间。 */
export type AtlasClientRemotes = Pick<TypertRemoteNamespaceMap,
    "atlasWorkbench" | "atlasMemory" | "atlasDecision" | "atlasApproval" | "atlasLearning" |
    "atlasRoles" | "atlasResources" | "atlasSuggestions" | "atlasChannels" | "atlasCosts" |
    "atlasBalances" | "atlasDashboard" | "atlasRecovery" | "atlasHistory">;
${inject}
/** 由 DSH Web 模块加载器调用的浏览器工厂入口。 */
export declare function apply(ctx: Context, config?: ${clientConfig}): Promise<void>;`)
  await entry('agents', `${context}
${schema}
import type { Config as DomainConfig } from "./types/agents/config.js";
export type * from "./types/agents/types.js";
export type { AtlasRoles } from "./types/agents/roles.js";
export type { AtlasResources } from "./types/agents/resources.js";
/** 独立部署的配置，包括浏览器模式开关。 */
export type Config = ReturnType<typeof DomainConfig> & { browserMode: boolean };
export declare const Config: Schema<Parameters<typeof DomainConfig>[0] & { browserMode?: boolean }, Config>;
${inject}
export declare function apply(ctx: Context, config: Config): Promise<void>;`)
  for (const file of ['config', 'types', 'roles', 'resources']) domainType('agents', `${file}.d.ts`)
  for (const [name, domain, file] of [['compaction', 'memory', 'compaction'], ['role-binding', 'agents', 'binding']]) {
    const module = JSON.stringify(referencePath(join(lib, `${name}.d.ts`), domainType(domain, `${file}.d.ts`)))
    await entry(name, name === 'compaction' ? `export { default } from ${module};` : `export * from ${module};`)
  }
  const browser = join(domainRoot('browser'), 'index.d.ts')
  await entry('browser', `${context}
${schema}
${namedDeclarations(sourceFile(browser, await readFile(browser, 'utf8')), ['Config'])}
export declare const Config: Schema<Omit<Config, "headless"> & { headless?: boolean }, Config>;
${inject}
export declare function apply(ctx: Context, config: Config): Promise<void>;`)
  const sqlite = join(workspace, 'packages', 'session-query', 'session-query-sqlite', 'lib', 'types')
  const historyIndex = join(sqlite, 'index.d.ts')
  const historySchema = join(sqlite, 'schema.d.ts')
  const historyTypes = join(workspace, 'packages', 'session-query', 'session-query', 'lib', 'types', 'types.d.ts')
  await entry('history', `${context}
${schema}
import type { Config as SessionQueryConfig, SessionSearchCursor, SessionSearchPage } from "@deepseek-ai/dsh-session-query";
import type { SessionId, SessionSeq } from "@deepseek-ai/dsh-session/types";
import type { RemoteResult } from "@deepseek-ai/dsh-typert-protocol";
${namedDeclarations(sourceFile(historyIndex, await readFile(historyIndex, 'utf8')), ['OpenAt', 'Config'])}
${namedDeclarations(sourceFile(historySchema, await readFile(historySchema, 'utf8')), ['JournalMode'])}
${namedDeclarations(sourceFile(historyTypes, await readFile(historyTypes, 'utf8')), [
    'SessionMessageKind', 'SessionMessageSearchRequest', 'SessionMessageSearchHit', 'SessionMessageSearchPage',
  ])}
interface AtlasHistoryRemote {
    searchMessages(request: SessionMessageSearchRequest, signal?: AbortSignal): Promise<RemoteResult<SessionMessageSearchPage>>;
}
declare module "@deepseek-ai/dsh-typert-protocol" {
    interface TypertRemoteNamespaceMap { atlasHistory: AtlasHistoryRemote }
    interface TypertRemoteMap { "atlasHistory/searchMessages": AtlasHistoryRemote["searchMessages"] }
}
export declare const Config: Schema<Config>;
${inject}
export declare function apply(ctx: Context, config: Config): Promise<void>;`)
  await entry('reviewed-fs', `${context}
export { Config, inject } from "@deepseek-ai/dsh-tool-fs";
export { fsToolEffectsData } from "./types/reviewed-fs/effects.js";
export declare const name: "atlas-reviewed-fs";
export declare function apply(ctx: Context, config: import("@deepseek-ai/dsh-tool-fs").Config): Promise<void>;`)
  await write(effectTarget, namedDeclarations(sourceFile(reviewedEffects, await readFile(reviewedEffects, 'utf8')),
    ['FsToolEffectsData', 'fsToolEffectsData']))
  await entry('purge', `${context}
import { Service } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type { ScopeKey } from "@deepseek-ai/dsh-scope";
import type { Session } from "@deepseek-ai/dsh-session";
/** 当前会话的显式 Purge 状态。 */
export default class AtlasPurge extends Service {
    static inject: string[];
    constructor(ctx: Context);
    available(): boolean;
    allowsExecution(session: Session): boolean;
    registerPresetScope(ctx: Context): () => void;
    armFresh(agent: Agent): void;
    arm(agent: Agent, presetScope?: ScopeKey): boolean;
    command(agent: Agent, action: string, signal: AbortSignal): Promise<{ kind: "error" | "success"; text: string }>;
}
declare module "@deepseek-ai/cordis" { interface Context { atlasPurge: AtlasPurge } }`)
  pending.set(join(lib, 'takeover-inbox.d.ts'), takeover)
  publicEntries.add('takeover-inbox')

  for (const [target, source] of pending) {
    let code = (await readFile(source, 'utf8')).replace(/^\/\/# sourceMappingURL=.*\n?/gmu, '')
    if (target === join(typeRoot, 'recovery', 'index.d.ts')) {
      // 启动事务由 Atlas 应用拥有，独立归档服务不公开该入口。
      code = code.replace(/^export \{ (?:prepareRecovery|capturePluginData) \} from '[^']+';\n/gmu, '')
    }
    if (target === join(typeRoot, 'agents', 'binding.d.ts')) {
      // 原版 DSH 版本的工具准备方式不同；绑定入口只接收角色。
      const file = sourceFile(source, code)
      code = file.statements.filter(node => !ts.isInterfaceDeclaration(node) || node.name.text !== 'ToolPreparation')
        .map(node => node.getFullText(file)).join('')
    }
    const file = sourceFile(source, code)
    const replacements = []
    for (const specifier of moduleReferences(file)) {
      const value = specifier.text
      if (value === '@deepseek-ai/dsh-llm/brand') {
        replacements.push([specifier.getStart(file), specifier.end, '"@deepseek-ai/dsh-llm"'])
        continue
      }
      let destination
      if (value.startsWith('.')) {
        const reference = declarationName(value)
        destination = resolve(dirname(target), reference)
        pending.set(destination, resolve(dirname(source), reference))
      } else {
        const domain = /^@deepseek-ai\/dsh-atlas-([\w-]+)(?:\/(types))?$/u.exec(value)
        if (domain !== null) destination = domainType(domain[1], domain[2] === 'types' ? 'types.d.ts' : 'index.d.ts')
        else if (value === '@deepseek-ai/dsh-tool-fs' && target === join(typeRoot, 'approval', 'index.d.ts')) destination = effectTarget
        else {
          const owner = value.startsWith('@') ? value.split('/').slice(0, 2).join('/') : value.split('/')[0]
          if (!value.startsWith('node:') && !nativePackages.has(owner)) {
            throw new Error(`Unpublished declaration dependency ${value} in ${source}`)
          }
        }
      }
      if (destination !== undefined) replacements.push([specifier.getStart(file), specifier.end, JSON.stringify(referencePath(target, destination))])
    }
    const relocated = replacements.sort(([left], [right]) => right - left).reduce(
      (text, [start, end, value]) => text.slice(0, start) + value + text.slice(end), code)
    await write(target, relocated)
  }
  for (const [name, path] of Object.entries(manifest.exports)) {
    if (!path.endsWith('.js')) continue
    const entryName = path.slice('./lib/'.length, -'.js'.length)
    if (!publicEntries.delete(entryName)) throw new Error(`Atlas export ${name} has no declaration`)
    manifest.exports[name] = { types: path.replace(/\.js$/u, '.d.ts'), default: path }
  }
  if (publicEntries.size > 0) throw new Error(`Unmapped Atlas declarations: ${[...publicEntries].join(', ')}`)
  manifest.types = './lib/index.d.ts'
}
