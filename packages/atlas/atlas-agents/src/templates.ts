/**
 * 复用随应用发布的组合模板，仅修改角色拥有的能力。
 * @module
 */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { load } from 'js-yaml'
import * as include from '@deepseek-ai/cordis-plugin-include'
import { entryListProblem, type PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Role, RoleTemplate } from './types.ts'

const loader: typeof include & { parseEntryYaml?: (content: string) => unknown } = include

/**
 * 读取已发布的原生模板；不接受用户提供的代码或 YAML。
 * @param name 原生模板标识。
 * @param compaction 负责排除可撤回记忆的摘要插件入口。
 * @param fileTools 独立宿主用于审核实际文件修改的工具入口。
 * @returns 可注册的原生模板及该模板的顺序和元数据。
 */
export async function readNativePreset(name: RoleTemplate, compaction: string, fileTools?: string): Promise<PresetDefinition> {
  const resolve = createRequire(import.meta.url).resolve
  const path = resolve(`@deepseek-ai/dsh-web-app/presets/${name}.patch.yml`)
  const source = await readFile(path, 'utf8')
  const value: unknown = typeof loader.parseEntryYaml === 'function'
    ? loader.parseEntryYaml(source) : load(source, { schema: loader.entryListSchema })
  if (!Array.isArray(value)) throw new Error(`Invalid built-in template: ${name}`)
  const row: unknown = value[0]
  if (typeof row !== 'object' || row === null || !('insert' in row) || !Array.isArray(row.insert)) throw new Error(`Missing template: ${name}`)
  const declaration: unknown = row.insert[0]
  if (typeof declaration !== 'object' || declaration === null || !('config' in declaration)) throw new Error(`Missing template config: ${name}`)
  const config = declaration.config
  if (typeof config !== 'object' || config === null || !('id' in config) || config.id !== name || !('plugins' in config)) throw new Error(`Missing template plugins: ${name}`)
  const problem = entryListProblem(config.plugins)
  if (problem !== undefined) throw new Error(problem)
  const plugins = config.plugins as PresetDefinition['plugins']
  const group = plugins.find(plugin => plugin.id === 'compaction' && plugin.group)
  const incoming: unknown = group?.config
  if (group === undefined || !Array.isArray(incoming)) throw new Error(`Missing compaction group: ${name}`)
  const children = incoming as PresetDefinition['plugins']
  const provider = children.find(plugin => plugin.id === 'compaction-basic' && plugin.name === '@deepseek-ai/dsh-compaction-basic')
  if (provider === undefined) throw new Error(`Missing native compaction provider: ${name}`)
  return { ...config, id: name, plugins: plugins.map((plugin) => {
    if (plugin === group) return { ...group, config: children.map(child => child === provider ? { ...child, name: compaction } : child) }
    if (fileTools !== undefined && plugin.id === 'tool-fs' && plugin.name === '@deepseek-ai/dsh-tool-fs') return { ...plugin, name: fileTools }
    return plugin
  }) }
}

/**
 * 读取各角色继承的插件配置。
 * @param compaction 负责排除可撤回记忆的摘要插件入口。
 * @param fileTools 独立宿主用于审核实际文件修改的工具入口。
 * @returns 四个原生模板的子插件定义。
 */
export async function readTemplates(compaction = '@deepseek-ai/dsh-atlas-memory/compaction', fileTools?: string): Promise<Record<RoleTemplate, PresetDefinition['plugins']>> {
  const read = async (name: RoleTemplate) => (await readNativePreset(name, compaction, fileTools)).plugins
  return { standard: await read('standard'), ptc: await read('ptc'), minimal: await read('minimal'), cordis: await read('cordis') }
}

/**
 * 编译受管角色；未选择的能力不会挂载。
 * @param role 已验证角色。
 * @param rows 对应原生模板。
 * @returns 可交给原生注册表的组合。
 */
export function compileRole(role: Role, rows: PresetDefinition['plugins']): PresetDefinition {
  const has = (name: Role['capabilities'][number]) => role.capabilities.includes(name)
  const plugins = rows.flatMap((row) => {
    const id = row.id ?? ''
    if (id === 'persona') return [{ ...row, config: { ...(typeof row.config === 'object' ? row.config : {}), prefix: role.prompt } }]
    if (id === 'tool-fs') return has('read') || has('write') ? [{ ...row, config: {
      read: role.template !== 'minimal' && has('read'), readImage: has('read'), write: role.template !== 'minimal' && has('write'), edit: role.template !== 'minimal' && has('write'), applyPatch: false,
    } }] : []
    if (id === 'tool-fs-search' && !has('read')) return []
    if (['tool-bash', 'tool-pwsh', 'persistent-shell'].includes(id) && !has('terminal')) return []
    if (id === 'tool-web' && !has('web')) return []
    if (['tool-skill', 'skill-filesystem'].includes(id) && !has('skills')) return []
    if (id === 'skill-filesystem' && role.template !== 'cordis') return []
    if (id === 'delegation' && !has('delegate')) return []
    if (id === 'delegation' && role.delegates.length > 0 && Array.isArray(row.config)) return [{ ...row,
      config: (row.config as PresetDefinition['plugins']).map(child => child.id === 'tool-subagent' ? { ...child,
        config: { ...(typeof child.config === 'object' ? child.config : {}), allowedAgentPresets: role.delegates },
      } : child),
    }]
    if (id === 'tool-schedule' && !has('schedule')) return []
    if (role.template !== 'cordis' && ['tool-plugin-manager', 'tool-plugin-market'].includes(id)) return []
    return [row]
  })
  return { id: role.id, name: role.name, description: role.description, plugins }
}

/**
 * 首次创建的可编辑角色。
 * @param prefix 区分角色与宿主现有预设的标识前缀。
 * @returns 日常角色及高级模板。
 */
export function initialRoles(prefix = ''): [Role, ...Role[]] {
  const make = (id: string, name: string, description: string, template: RoleTemplate, capabilities: Role['capabilities'], advanced = false): Role => ({
    id: brandString<Role['id']>(prefix + id), revision: 1, name, description, template, capabilities, advanced, enabled: true,
    prompt: `你是${name}。${description}。先理解用户目标，使用获准的工具完成任务；以清晰、可核查的结果回答。`,
    skills: { mode: capabilities.includes('skills') ? 'all' : 'none', names: [] }, mcp: { mode: 'none', names: [] }, delegates: [],
  })
  return [
    make('standard', '通用助理', '处理日常资料、文件与任务', 'standard', ['read', 'write', 'terminal', 'web', 'skills', 'delegate', 'schedule']),
    make('developer', '开发工程师', '理解代码、实施修改并验证结果', 'standard', ['read', 'write', 'terminal', 'web', 'skills', 'delegate']),
    make('researcher', '资料研究员', '搜索资料、核对依据并整理结论，不修改文件', 'standard', ['read', 'web', 'skills']),
    make('ptc', '程序式助理', '通过程序批量调用工具并整理结果', 'ptc', ['read', 'write', 'terminal', 'web', 'skills', 'delegate'], true),
    make('minimal', '极简终端', '使用持久终端和图片读取处理任务', 'minimal', ['read', 'terminal'], true),
    make('cordis', '扩展开发', '开发和管理插件、组合及自定义能力', 'cordis', ['read', 'write', 'terminal', 'web', 'skills', 'delegate', 'schedule'], true),
  ]
}

/** 原版 DSH 中 Atlas 内置角色使用的前缀。 */
export const stockRolePrefix = 'atlas-role-'

const applicationRoleIds = new Set<string>(initialRoles().map(role => role.id))

/**
 * 将 Atlas 应用内置角色标识转换为独立插件预设标识。
 * @param id Atlas 应用角色或原生预设标识。
 * @returns 目标预设标识。
 */
export function stockPresetId(id: string): string {
  return applicationRoleIds.has(id) ? stockRolePrefix + id : id
}

/**
 * 源码拥有的可选工作模式，不写入或覆盖用户角色。
 * @returns 保持默认角色不变的模式目录。
 */
export function builtInModes(): Role[] {
  const standard = initialRoles()[0]
  return [
    { ...standard, id: brandString<Role['id']>('purge'), name: 'Purge 工作模式', advanced: true,
      description: '明确选用后，当前会话使用完全权限与持续执行指令；空闲时用 /purge off 恢复原权限和提示词。' },
    { ...standard, id: brandString<Role['id']>('browser'), name: '浏览器助理', advanced: true,
      description: '在独立浏览器中访问网页、执行操作并核对截图。',
      prompt: '在用户授权范围内使用独立浏览器完成网页任务；核对页面状态与截图，准确报告结果及未完成的操作。',
      capabilities: ['read', 'write', 'terminal', 'web', 'skills'] },
  ]
}
