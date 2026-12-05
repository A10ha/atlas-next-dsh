/** 通过真实随包组合验证角色能力裁剪与特殊执行模板。 @module */
import { beforeAll, describe, expect, it } from 'vitest'
import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import { builtInModes, compileRole, initialRoles, readTemplates } from '../src/templates.ts'
import type { Role, RoleTemplate } from '../src/types.ts'

let templates: Record<RoleTemplate, PresetDefinition['plugins']>

function role(id: string, changes: Partial<Role> = {}): Role {
  const selected = initialRoles().find(item => item.id === id)
  if (selected === undefined) throw new Error(`Missing initial role: ${id}`)
  return { ...selected, ...changes }
}

function plugin(definition: PresetDefinition, id: string) {
  const selected = definition.plugins.find(item => item.id === id)
  if (selected === undefined) throw new Error(`Missing compiled plugin: ${id}`)
  return selected
}

beforeAll(async () => { templates = await readTemplates() })

describe('managed role templates', () => {
  it('loads the four real bundled YAML compositions including platform conditions', () => {
    expect(Object.keys(templates).sort()).toEqual(['cordis', 'minimal', 'ptc', 'standard'])
    for (const rows of Object.values(templates)) {
      expect(rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'persona', name: '@deepseek-ai/dsh-persona' }),
      ]))
    }
    expect(templates.standard.find(row => row.id === 'tool-bash')?.disabled).toBeDefined()
    expect(templates.minimal.find(row => row.id === 'persistent-shell')?.group).toBe(true)
  })

  it('installs the Atlas summarizer in every managed role template', () => {
    for (const selected of initialRoles()) {
      const compiled = compileRole(selected, templates[selected.template])
      const children: unknown = plugin(compiled, 'compaction').config
      expect(children).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'compaction-basic', name: '@deepseek-ai/dsh-atlas-memory/compaction' }),
        expect.objectContaining({ id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' }),
      ]))
    }
  })

  it('provides distinct everyday roles and advanced native execution templates', () => {
    const roles = initialRoles()
    expect(new Set(roles.map(item => item.id)).size).toBe(roles.length)
    expect(roles.filter(item => !item.advanced).map(item => item.id)).toEqual(['standard', 'developer', 'researcher'])
    expect(roles.filter(item => item.advanced).map(item => item.template)).toEqual(['ptc', 'minimal', 'cordis'])
    expect(roles.every(item => item.enabled && item.revision === 1 && item.prompt.length > 0)).toBe(true)
    expect(role('researcher').capabilities).not.toContain('write')
    expect(role('researcher').capabilities).not.toContain('terminal')
  })

  it('keeps browser and Purge modes separate from persisted defaults and describes full permissions', () => {
    const modes = builtInModes()
    expect(modes.map(mode => mode.id)).toEqual(['purge', 'browser'])
    expect(modes.every(mode => mode.advanced && mode.enabled && mode.template === 'standard')).toBe(true)
    expect(modes[0]?.description).toContain('完全权限')
    expect(modes[0]?.description).toContain('/purge off')
    expect(modes[0]?.prompt).toBe(initialRoles()[0].prompt)
    expect(initialRoles().some(role => modes.some(mode => mode.id === role.id))).toBe(false)
  })

  it('keeps researcher reads while removing file mutations and terminal execution', () => {
    const researcher = role('researcher')
    const compiled = compileRole(researcher, templates.standard)
    expect(compiled).toMatchObject({ id: researcher.id, name: researcher.name, description: researcher.description })
    expect(plugin(compiled, 'persona').config).toMatchObject({ prefix: researcher.prompt })
    expect(plugin(compiled, 'tool-fs').config).toMatchObject({ read: true, readImage: true, write: false, edit: false, applyPatch: false })
    expect(plugin(compiled, 'tool-fs-search')).toBeDefined()
    for (const id of ['tool-bash', 'tool-pwsh', 'persistent-shell']) {
      expect(compiled.plugins.some(row => row.id === id), id).toBe(false)
    }
  })

  it('omits unselected web, skill, delegation, scheduling and file capabilities', () => {
    const compiled = compileRole(role('standard', { capabilities: [] }), templates.standard)
    for (const id of ['tool-web', 'skill-filesystem', 'tool-skill', 'delegation', 'tool-schedule', 'tool-fs', 'tool-fs-search', 'tool-bash', 'tool-pwsh']) {
      expect(compiled.plugins.some(row => row.id === id), id).toBe(false)
    }
    expect(plugin(compiled, 'persona')).toBeDefined()
    expect(plugin(compiled, 'compaction')).toBeDefined()
  })

  it('removes plugin installation from native roles and retains the extension developer tools', () => {
    const native = compileRole(role('standard'), templates.standard)
    expect(native.plugins.some(row => row.id === 'tool-plugin-manager' || row.id === 'tool-plugin-market')).toBe(false)
    const creator = compileRole(role('cordis'), templates.cordis)
    expect(plugin(creator, 'tool-cordis').name).toBe('@deepseek-ai/dsh-tool-cordis')
    expect(plugin(creator, 'tool-plugin-manager').disabled).toBeDefined()
    expect(plugin(creator, 'tool-plugin-market').disabled).toBeDefined()
    expect(plugin(creator, 'skill-filesystem').config).toHaveProperty('customSkillDirs.length', 1)
  })

  it('retains the minimal complete prompt, context suppression and persistent terminal configuration', () => {
    const minimal = role('minimal')
    const compiled = compileRole(minimal, templates.minimal)
    expect(plugin(compiled, 'persona').config).toMatchObject({ prefix: minimal.prompt, complete: true, includeRuntimeContext: false })
    expect(plugin(compiled, 'persistent-shell')).toEqual(templates.minimal.find(row => row.id === 'persistent-shell'))
    expect(plugin(compiled, 'persistent-shell').config).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'pty', name: '@deepseek-ai/dsh-terminal' }),
      expect.objectContaining({ id: 'persistent-bash', name: '@deepseek-ai/dsh-tool-bash-persistent' }),
    ]))
  })

  it('retains the PTC executor and its disabled workflow rows without changing source templates', () => {
    const original = JSON.stringify(templates)
    const compiled = compileRole(role('ptc'), templates.ptc)
    expect(plugin(compiled, 'tool-executor-ptc').name).toBe('@deepseek-ai/dsh-tool-executor-ptc')
    expect(plugin(compiled, 'delegation').config).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'workflow-ptc', disabled: true }),
      expect.objectContaining({ id: 'tool-workflow', disabled: true }),
    ]))
    expect(compiled.plugins.some(row => row.id === 'tool-plugin-manager' || row.id === 'tool-plugin-market')).toBe(false)
    for (const initial of initialRoles()) compileRole(initial, templates[initial.template])
    expect(JSON.stringify(templates)).toBe(original)
  })
})
