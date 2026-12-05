import { AtlasRecovery, capturePluginData } from './recovery-domain.js'
import { TYPERT } from './recovery.typert.js'

/** 使用 Atlas 领域自身的导出接口，避免读取其他插件的本地数据。 */
export default class StandaloneRecovery extends AtlasRecovery {
  static inject = [...AtlasRecovery.inject, 'typert', 'atlasMemory', 'atlasRoles', 'atlasResources', 'atlasWorkbench', 'atlasCosts', 'attachments']

  constructor(ctx, config) {
    const mcp = {
      exportBackup: () => ctx.atlasResources.exportMcpBackup(),
      validateBackup: (document, forRestore) => ctx.atlasResources.validateMcpBackup(document, forRestore),
      restoreBackup: document => ctx.atlasResources.restoreMcpBackup(document),
    }
    const domains = [
      ['memory', () => ctx.atlasMemory], ['mcp', () => mcp, true], ['roles', () => ctx.atlasRoles, true], ['workbench', () => ctx.atlasWorkbench],
      ['channels', () => ctx.atlasChannels], ['costs', () => ctx.atlasCosts],
    ]
    const skillManifestPath = 'storages/skills.json'
    function documents(snapshot) {
      const files = new Map(snapshot.files.map(file => [file.path, file]))
      const sections = domains.flatMap(([name, service, optional]) => {
        const file = files.get(`storages/${name}.json`)
        if (file === undefined && optional) return []
        if (file === undefined) throw new Error(`Missing Atlas backup document ${name}`)
        return [{ name, service: service(), document: Buffer.from(file.data, 'base64').toString('utf8') }]
      })
      const skillManifest = files.get(skillManifestPath)
      const skills = skillManifest === undefined ? undefined : {
        document: Buffer.from(skillManifest.data, 'base64').toString('utf8'),
        files: snapshot.files.filter(file => file.path.startsWith('managed-skills/'))
          .map(file => ({ path: file.path, data: Buffer.from(file.data, 'base64') })),
      }
      return { files, sections, skills }
    }
    function images(files, sections) {
      const workbench = sections.find(section => section.name === 'workbench')
      const references = new Map()
      for (const note of JSON.parse(workbench.document).notes) for (const ref of note.images ?? []) {
        const digest = ref.attachmentId.slice('sha256:'.length)
        const path = `attachments/${digest}`
        const file = files.get(path)
        if (!/^sha256:[a-f0-9]{64}$/u.test(ref.attachmentId) || file?.digest !== digest) {
          throw new Error('Missing or invalid backup attachment')
        }
        const previous = references.get(path)
        if (previous !== undefined && ['mediaType', 'bytes', 'width', 'height'].some(key => previous.ref[key] !== ref[key])) {
          throw new Error('Conflicting backup attachment references')
        }
        references.set(path, { ref, input: { data: Buffer.from(file.data, 'base64'), mediaType: ref.mediaType, name: ref.name } })
      }
      return references
    }
    super(ctx, config, {
      capture: () => capturePluginData(ctx, config.maxBackupBytes),
      validate(snapshot) {
        if (snapshot.settings.length > 0 || snapshot.secretsOmitted.length > 0) throw new Error('Unexpected backup settings')
        const { files, sections, skills } = documents(snapshot)
        for (const { service, document } of sections) service.validateBackup(document)
        if (skills !== undefined) ctx.atlasResources.validateSkillBackup(skills.document, skills.files)
        const skillCount = skills === undefined ? 0 : 1 + skills.files.length
        if (sections.length + images(files, sections).size + skillCount !== files.size) throw new Error('Unexpected Atlas backup files')
      },
      async checkTargets(snapshot) {
        const { sections, skills } = documents(snapshot)
        for (const { service, document } of sections) await service.validateBackup(document, true)
        if (skills !== undefined) await ctx.atlasResources.checkSkillBackupTarget(skills.document, skills.files)
      },
      async validateAssets(snapshot) {
        const { files, sections, skills } = documents(snapshot)
        for (const { input, ref } of images(files, sections).values()) {
          if (input.data.byteLength !== ref.bytes) throw new Error('Backup image size differs from its reference')
          await ctx.attachments.validateImage(input)
        }
        if (skills !== undefined) await ctx.atlasResources.verifySkillBackup(skills.document, skills.files)
      },
      async importArchive(snapshot) {
        const { files, sections, skills } = documents(snapshot)
        if (skills !== undefined) await ctx.atlasResources.restoreSkillBackup(skills.document, skills.files)
        for (const { input, ref } of images(files, sections).values()) {
          const saved = await ctx.attachments.saveImage(input)
          if (['attachmentId', 'mediaType', 'bytes', 'width', 'height'].some(key => saved[key] !== ref[key])) {
            throw new Error('Destination image policy did not preserve the backup reference')
          }
        }
        for (const { service, document } of sections) await service.restoreBackup(document)
      },
    })
    ctx.effect(() => ctx.typert.register(TYPERT), 'atlas-recovery: remote')
  }
}
