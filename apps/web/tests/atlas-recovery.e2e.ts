/** 真实 Atlas 组合中的当前实例备份、自动轮换、预览与冷恢复。 @module */
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { boot, createRuntimeResolution, loadProfileDirectory, PluginPackages, readProfilePatches } from '@deepseek-ai/dsh-app-boot'
import { provideCmdline } from '@deepseek-ai/dsh-cmdline'
import { prepareRecovery } from '@deepseek-ai/dsh-atlas-recovery'
import type { RoleId } from '@deepseek-ai/dsh-atlas-agents/types'
import type {} from '@deepseek-ai/dsh-atlas-agents'
import type {} from '@deepseek-ai/dsh-atlas-workbench'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { MockAdapter } from '../../../packages/core/agent-loop/tests/mock-adapter.ts'
import { compareOrRefreshGolden, launchWebScaffold, watchConsole } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

it('backs up the current app, rotates only automatic copies, and restores real stored data after restart', async () => {
  const home = await mkdtemp(join(tmpdir(), 'atlas-recovery-web-'))
  onTestFinished(() => rm(home, { recursive: true, force: true }))
  const evidence = process.env.ATLAS_RECOVERY_EVIDENCE
  if (evidence !== undefined) await mkdir(evidence, { recursive: true })
  const scaffold = await launchWebScaffold({ harnessHome: home, homeDataLayout: true, deepSeekMissingCredential: true,
    extraOverlayPath: fileURLToPath(new URL('./atlas-recovery.overlay.yml', import.meta.url)),
    profile: { packages: [{ dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true }] } })
  let restarted: Context | undefined
  let transaction: Awaited<ReturnType<typeof prepareRecovery>> = undefined
  try {
    const ctx = scaffold.ctx
    expect(ctx.get('atlasRecovery')).toBeDefined()
    const credential = credentialRef('RECOVERY_FIXTURE_KEY')
    await ctx.credentials.set(credential, 'SECRET_STAYS_LOCAL')
    const note = await ctx.atlasWorkbench.saveNote({ ifVersion: null, title: 'Current application note', text: 'State at the saved point', color: 'neutral', pinned: false, assets: [] })
    const role = await ctx.atlasRoles.save({ ifRevision: null, role: {
      id: brandString<RoleId>('backup-researcher'), revision: 0, name: 'Current research role', description: 'Stored role', prompt: 'Use saved evidence.',
      template: 'standard', capabilities: ['read'], skills: { mode: 'none', names: [] }, mcp: { mode: 'none', names: [] }, delegates: [], enabled: true, advanced: false,
    } })
    const skill = join(home, 'managed-skills', 'backup-skill'); await mkdir(skill, { recursive: true })
    await writeFile(join(skill, 'SKILL.md'), '---\nname: backup-skill\ndescription: Use saved evidence\n---\nRead the evidence.\n')
    const adapter = new MockAdapter(['hang'])
    ctx.effect(() => ctx.llm.registerAdapter(['backup-fixture'], adapter))
    await ctx.agentDefaultModel.saveSelection({ provider: 'backup-fixture', model: 'backup-only' })
    const { agent } = await ctx.agents.create({
      sessionId: SessionId(`recovery-${randomUUID()}`),
      meta: { cwd: scaffold.workspaceCwd }, agentOptions: { provider: 'backup-fixture', model: 'backup-only' },
    })
    await ctx.sessions.flush(agent.session)
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      page.setDefaultTimeout(15000)
      const errors = watchConsole(page)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto(scaffold.authenticatedUrl)
      await page.locator('[data-composer-input]').first().waitFor()
      const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
      try {
        await page.locator('[data-atlas-dashboard] [data-feature="backup"]').click()
        await page.getByRole('dialog', { name: 'Backup and restore', exact: true }).locator('footer button').last().click()
      } catch (error) {
        throw new Error(JSON.stringify(errors) + '\n' + await page.locator('body').ariaSnapshot(), { cause: error })
      }
      const panel = settings.getByRole('region', { name: 'Backup and restore', exact: true })
      await panel.getByRole('textbox', { name: 'Backup directory', exact: true }).waitFor()
      const fileAction = settings.getByRole('button', { name: 'Open configuration file', exact: true })
      await fileAction.waitFor()
      const headingBox = await panel.getByRole('heading', { name: 'Backup and restore', exact: true }).boundingBox()
      const fileActionBox = await fileAction.boundingBox()
      const closeBox = await settings.getByRole('button', { name: 'Close', exact: true }).boundingBox()
      expect(headingBox).not.toBeNull()
      expect(fileActionBox).not.toBeNull()
      expect(closeBox).not.toBeNull()
      expect(fileActionBox!.y).toBeGreaterThan(headingBox!.y + headingBox!.height)
      expect(closeBox!.x + closeBox!.width).toBeLessThan(headingBox!.x)
      const initial = (await panel.ariaSnapshot()).replaceAll(home, '<application-home>')
      await compareOrRefreshGolden(fileURLToPath(new URL('../../../packages/client/ui-atlas-recovery/tests/expected/page.expected.md', import.meta.url)), initial, scaffold.mode)
      const [archiveDownload] = await Promise.all([
        page.waitForEvent('download', { timeout: 15000 }),
        panel.getByRole('button', { name: 'Export plugin data', exact: true }).click(),
      ])
      expect(archiveDownload.suggestedFilename()).toMatch(/^atlas-next-plugin-\d{4}-\d{2}-\d{2}\.json$/u)
      const portable = await readFile(await archiveDownload.path(), 'utf8')
      expect(portable).not.toContain('SECRET_STAYS_LOCAL')
      expect(JSON.parse(portable)).toMatchObject({ format: 'atlas-next-plugin-snapshot', version: 1, settings: [], secretsOmitted: [] })
      expect(ctx.atlasRecovery.status().records).toHaveLength(0)
      if (evidence !== undefined) {
        const emptyPage = await browser.newPage({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai', viewport: { width: 846, height: 959 } })
        emptyPage.setDefaultTimeout(15000)
        await emptyPage.goto(scaffold.authenticatedUrl)
        await emptyPage.locator('[data-composer-input]').first().waitFor()
        await emptyPage.getByRole('button', { name: '设置', exact: true }).click()
        await emptyPage.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '备份与恢复', exact: true }).click()
        await emptyPage.getByRole('textbox', { name: '备份目录', exact: true }).waitFor()
        await emptyPage.screenshot({ path: join(evidence, 'backup-empty-zh-846.png'), animations: 'disabled' })
        await emptyPage.getByRole('switch', { name: '自动备份', exact: true }).click()
        await emptyPage.getByRole('combobox', { name: '备份频率', exact: true }).waitFor()
        expect(ctx.atlasRecovery.status().preferences.automatic).toBe(false)
        await emptyPage.screenshot({ path: join(evidence, 'backup-expanded-zh-846.png'), animations: 'disabled' })
        await emptyPage.close()
      }
      await panel.getByRole('textbox', { name: 'Backup directory', exact: true }).fill(join(home, 'chosen-backups'))
      await panel.getByRole('button', { name: 'Save settings', exact: true }).click()
      await expect.poll(() => ctx.atlasRecovery.status().preferences.directory.endsWith('chosen-backups')).toBe(true)
      expect(ctx.atlasRecovery.status().preferences.directory).toBe(await realpath(join(home, 'chosen-backups')))
      await panel.getByRole('button', { name: 'Back up now', exact: true }).click()
      await expect.poll(() => ctx.atlasRecovery.status().records.length).toBe(1)
      await expect.poll(() => panel.getAttribute('aria-busy')).toBe('false')
      const record = ctx.atlasRecovery.status().records[0]!
      const preview = ctx.atlasRecovery.preview({ id: record.id })
      expect(preview.sessions).toBeGreaterThanOrEqual(1)
      expect(preview.categories.find(row => row.name === 'managed-skills')?.files).toBeGreaterThanOrEqual(1)
      const downloaded = ctx.atlasRecovery.download(record.id)
      expect(downloaded).not.toContain('SECRET_STAYS_LOCAL')
      const beforeInvalid = ctx.atlasRecovery.status()
      await expect(ctx.atlasRecovery.configure({ preferences: { ...beforeInvalid.preferences, directory: join(home, 'storages') },
        revision: beforeInvalid.revision })).rejects.toMatchObject({ details: { code: 'directory' } })
      await expect(ctx.atlasRecovery.configure({ preferences: beforeInvalid.preferences, revision: 'stale' }))
        .rejects.toMatchObject({ details: { code: 'conflict' } })
      await expect(ctx.atlasRecovery.restore({ id: record.id, expectedDigest: 'changed-after-preview' }))
        .rejects.toMatchObject({ details: { code: 'invalid-backup' } })
      expect(ctx.atlasRecovery.status().pendingRestore).toBe(false)
      await ctx.atlasWorkbench.saveNote({ id: note.id, ifVersion: note.version, title: note.title, text: 'Later state to replace', color: 'neutral', pinned: false, assets: [] })
      await ctx.atlasRoles.save({ ifRevision: role.revision, role: { ...role, prompt: 'Later instructions' } })
      await writeFile(join(skill, 'SKILL.md'), 'later file')
      await ctx.credentials.set(credential, 'SECRET_AFTER_BACKUP')
      let status = ctx.atlasRecovery.status()
      await ctx.atlasRecovery.configure({ preferences: { ...status.preferences, automatic: true, intervalHours: 1, keepCount: 1 },
        revision: status.revision })
      for (let index = 0; index < 2; index++) {
        status = ctx.atlasRecovery.status()
        const now = status.nextBackupAt! + 1
        if (index === 0) {
          agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Wait for cancellation during the backup test.' }],
            source: { kind: 'user' } }))
          await expect.poll(() => adapter.requests.length).toBe(1)
        }
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
        try {
          if (index === 0) {
            await expect.poll(() => ctx.atlasRecovery.status().automaticState).toBe('waiting')
            await expect(ctx.atlasRecovery.createBackup()).rejects.toMatchObject({ details: { code: 'busy' } })
            agent.cancel({ kind: 'user' })
            await expect.poll(() => agent.status).toBe('idle')
          }
          await expect.poll(() => ctx.atlasRecovery.status().lastBackupAt, { timeout: 10000 }).toBe(now)
          await expect.poll(() => ctx.atlasRecovery.status().nextBackupAt).toBeGreaterThan(now)
        }
        finally { clock.mockRestore() }
      }
      status = ctx.atlasRecovery.status()
      expect(status.records.filter(row => row.kind === 'automatic')).toHaveLength(1)
      expect(status.records.some(row => row.id === record.id)).toBe(true)
      await expect.poll(async () => {
        try {
          await ctx.atlasRecovery.configure({ preferences: { ...status.preferences, automatic: false }, revision: status.revision })
          return true
        } catch (error) {
          if (error instanceof Error && 'details' in error && error.details !== null && typeof error.details === 'object'
            && 'code' in error.details && error.details.code === 'busy') return false
          throw error
        }
      }).toBe(true)
      await panel.getByRole('button', { name: 'Refresh', exact: true }).click()
      await panel.getByRole('button', { name: 'Reload settings', exact: true }).click()
      if (evidence !== undefined) {
        const chinese = await browser.newPage({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai' })
        await chinese.emulateMedia({ colorScheme: 'light' })
        await chinese.goto(scaffold.authenticatedUrl)
        await chinese.locator('[data-composer-input]').first().waitFor()
        await chinese.getByRole('button', { name: '设置', exact: true }).click()
        await chinese.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '备份与恢复', exact: true }).click()
        await chinese.getByRole('textbox', { name: '备份目录', exact: true }).waitFor()
        for (const width of [1280, 1024, 846, 758, 390]) {
          await chinese.setViewportSize({ width, height: 900 })
          expect(await chinese.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
          await chinese.screenshot({ path: join(evidence, `backup-zh-${width}.png`), animations: 'disabled' })
        }
        await chinese.emulateMedia({ colorScheme: 'dark' })
        await expect.poll(() => chinese.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(true)
        await chinese.screenshot({ path: join(evidence, 'backup-zh-dark.png'), animations: 'disabled' })
        await chinese.setViewportSize({ width: 1280, height: 900 })
        await chinese.getByLabel('备份文件', { exact: true }).setInputFiles({
          name: record.name, mimeType: 'application/json', buffer: Buffer.from(downloaded),
        })
        await chinese.getByRole('dialog', { name: '恢复当前应用', exact: true }).waitFor()
        await chinese.screenshot({ path: join(evidence, 'restore-preview-zh.png'), animations: 'disabled' })
        await chinese.close()
      }
      const upload = panel.getByLabel('Backup file', { exact: true })
      await upload.setInputFiles({ name: record.name, mimeType: 'application/json', buffer: Buffer.from(downloaded) })
      const dialog = page.getByRole('dialog', { name: 'Restore this application', exact: true })
      await dialog.waitFor()
      expect(await dialog.getByRole('button', { name: 'Restore on next start', exact: true }).isDisabled()).toBe(true)
      if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'restore-preview.png'), animations: 'disabled' })
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).last().click()
      for (const width of [1280, 1024, 758, 390]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        if (evidence !== undefined) await page.screenshot({ path: join(evidence, `backup-${width}.png`), animations: 'disabled' })
      }
      await page.emulateMedia({ colorScheme: 'dark' })
      if (evidence !== undefined) await page.screenshot({ path: join(evidence, 'backup-dark.png'), animations: 'disabled' })
      await page.setViewportSize({ width: 1280, height: 900 })
      await upload.setInputFiles({ name: record.name, mimeType: 'application/json', buffer: Buffer.from(downloaded) })
      await dialog.getByRole('checkbox').check()
      await dialog.getByRole('button', { name: 'Restore on next start', exact: true }).click()
      await expect.poll(() => ctx.atlasRecovery.status().pendingRestore).toBe(true)
      expect(ctx.atlasWorkbench.catalog().notes[0]?.text).toBe('Later state to replace')
      expect(ctx.atlasRecovery.status().records.some(row => row.kind === 'safety')).toBe(true)
      await panel.getByRole('button', { name: 'Cancel pending restore', exact: true }).click()
      await expect.poll(() => ctx.atlasRecovery.status().pendingRestore).toBe(false)
      expect(await readdir(join(home, 'recovery', 'restores'))).toHaveLength(0)
      expect(ctx.atlasRecovery.status().records.some(row => row.kind === 'safety')).toBe(true)
      await upload.setInputFiles({ name: record.name, mimeType: 'application/json', buffer: Buffer.from(downloaded) })
      await dialog.getByRole('checkbox').check()
      await dialog.getByRole('button', { name: 'Restore on next start', exact: true }).click()
      await expect.poll(() => ctx.atlasRecovery.status().pendingRestore).toBe(true)
      expect(errors.pageErrors).toEqual([])
    } finally { await browser.close() }
    const profile = ctx.profileContext
    await ctx.fiber.dispose()
    transaction = await prepareRecovery({ home, profileDir: profile.dir, profileName: profile.name })
    expect(transaction).toBeDefined()
    const loaded = loadProfileDirectory('recovery test', profile.dir, profile.installAnchor)
    const resolution = await createRuntimeResolution({ home, profile: loaded, installAnchor: profile.installAnchor })
    restarted = await boot('recovery test', join(profile.dir, 'cordis.yml'), readProfilePatches('recovery test', profile), async (root) => {
      root.provide('profileContext', profile)
      provideCmdline(root, { args: [], exit: (code) => { throw new Error(`Unexpected exit ${code}`) }, ready: { onReady: (callback) => { callback(); return () => {} } } })
      await root.plugin(PluginPackages, { resolution })
    })
    expect(restarted.atlasWorkbench.catalog().notes[0]?.text).toBe('State at the saved point')
    expect((await restarted.atlasRoles.catalog()).roles.find(row => row.id === role.id)?.prompt).toBe('Use saved evidence.')
    expect(await readFile(join(skill, 'SKILL.md'), 'utf8')).toContain('Read the evidence.')
    expect((await restarted.sessionPersistence.stat(agent.id))?.header.id).toBe(agent.id)
    expect((await restarted.credentials.resolve(credential))?.value).toBe('SECRET_AFTER_BACKUP')
    await transaction!.commit(); transaction = undefined
    expect(restarted.atlasRecovery.status().pendingRestore).toBe(false)
  } finally {
    vi.restoreAllMocks()
    await restarted?.fiber.dispose()
    await transaction?.rollback()
    await scaffold.close()
  }
}, 120000)
