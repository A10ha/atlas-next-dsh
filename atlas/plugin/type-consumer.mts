/** 通过本文件验证已安装候选包的公开声明与 Cordis 配置组合。 */
import Workbench, { type AtlasNote } from '@atlas-next/dsh-atlas'
import { apply as applyClient, type AtlasClientRemotes } from '@atlas-next/dsh-atlas/client'
import Memory, { type MemoryEntry } from '@atlas-next/dsh-atlas/memory'
import { apply as applyMemoryPresets } from '@atlas-next/dsh-atlas/memory-presets'
import MemoryCompaction from '@atlas-next/dsh-atlas/memory-compaction'
import Decision, { type DecisionStatus } from '@atlas-next/dsh-atlas/decision'
import Approval from '@atlas-next/dsh-atlas/approval'
import { apply as applyReviewedFs, fsToolEffectsData } from '@atlas-next/dsh-atlas/reviewed-fs'
import Learning, { type LearningStatus } from '@atlas-next/dsh-atlas/learning'
import { Config as AgentsConfig, apply as applyAgents, type Role, type SkillImportPreview } from '@atlas-next/dsh-atlas/agents'
import { apply as applySkills } from '@atlas-next/dsh-atlas/skills'
import { apply as applyTools } from '@atlas-next/dsh-atlas/tools'
import { apply as applyMcpResources } from '@atlas-next/dsh-atlas/mcp-resources'
import { apply as applyRoleBinding } from '@atlas-next/dsh-atlas/role-binding'
import { apply as applyPurgeBinding } from '@atlas-next/dsh-atlas/purge-binding'
import Purge from '@atlas-next/dsh-atlas/purge'
import { apply as applyPurgeSandbox } from '@atlas-next/dsh-atlas/purge-sandbox'
import { apply as applyPurgeApproval } from '@atlas-next/dsh-atlas/purge-approval'
import Channels, { type ChannelCatalog } from '@atlas-next/dsh-atlas/channels'
import { apply as applyTakeover } from '@atlas-next/dsh-atlas/takeover-inbox'
import Costs, { type CostsCatalog } from '@atlas-next/dsh-atlas/costs'
import Balances, { type BalanceCatalog } from '@atlas-next/dsh-atlas/balances'
import Dashboard, { type DashboardSnapshot } from '@atlas-next/dsh-atlas/dashboard'
import { Config as HistoryConfig, apply as applyHistory } from '@atlas-next/dsh-atlas/history'
import { Config as BrowserConfig, apply as applyBrowser } from '@atlas-next/dsh-atlas/browser'
import Recovery, { type RecoveryStatus } from '@atlas-next/dsh-atlas/recovery'

type IsAny<T> = 0 extends 1 & T ? true : false
type Context = ConstructorParameters<typeof Workbench>[0]
declare const ctx: Context
declare const role: Role
declare const remote: AtlasClientRemotes
const config: Parameters<typeof applyAgents>[1] = AgentsConfig({ managedSkillDirectory: '/isolated/skills' })
const notes: readonly AtlasNote[] = ctx.atlasWorkbench.catalog().notes
const entries: readonly MemoryEntry[] = ctx.atlasMemory.catalog().entries
const preview: Promise<SkillImportPreview> = ctx.atlasResources.previewSkillImport('/isolated/skill')
const status: RecoveryStatus = ctx.atlasRecovery.status()
const recoveryArchive: Promise<string> = ctx.atlasRecovery.exportPluginData()
const decision: DecisionStatus = ctx.atlasDecision.status()
const learning: LearningStatus = ctx.atlasLearning.status()
const channels: ChannelCatalog = ctx.atlasChannels.catalog()
const costs: CostsCatalog = ctx.atlasCosts.catalog()
const balances: BalanceCatalog = ctx.atlasBalances.catalog()
const dashboard: DashboardSnapshot = ctx.atlasDashboard.snapshot()
const remoteMemory = await remote.atlasMemory.catalog()
const remoteArchive = await remote.atlasRecovery.exportPluginData()
const remoteHistory = await remote.atlasHistory.searchMessages({ query: 'fixture', kind: 'text', role: 'user' })
const remoteTypes: [IsAny<typeof remoteMemory>, IsAny<typeof remoteArchive>, IsAny<typeof remoteHistory>] = [false, false, false]
if (remoteMemory.ok) {
  const recalled: readonly MemoryEntry[] = remoteMemory.value.entries
  void recalled
}
if (remoteArchive.ok) {
  const document: string = remoteArchive.value
  void document
}
if (remoteHistory.ok) {
  const snippet: string | undefined = remoteHistory.value.items[0]?.snippet
  void snippet
}
const projectedTypes: [IsAny<typeof notes>, IsAny<typeof entries>, IsAny<Awaited<typeof preview>>,
  IsAny<typeof status>, IsAny<Awaited<typeof recoveryArchive>>] = [false, false, false, false, false]

ctx.plugin(Workbench, { captureEnabled: true, captureSaveDelayMs: 250 })
ctx.plugin(applyAgents, config)
ctx.plugin(applyHistory, HistoryConfig({ path: ':memory:' }))
ctx.plugin(applyBrowser, BrowserConfig({ headless: true }))
ctx.plugin(applyRoleBinding, { role })
ctx.plugin(Dashboard)

// @ts-expect-error 图文预览的路径必须是字符串。
ctx.atlasResources.previewSkillImport({ location: '/isolated/skill' })
// @ts-expect-error 文件目录配置接受绝对路径文本。
applyAgents(ctx, { ...config, managedSkillDirectory: 17 })
// @ts-expect-error 预设绑定必须使用完整 Atlas 角色。
applyRoleBinding(ctx, { role: { name: role.name } })
// @ts-expect-error 历史搜索只接受公开的消息类别。
await remote.atlasHistory.searchMessages({ query: 'fixture', kind: 'reasoning', role: 'user' })

void [applyClient, Memory, applyMemoryPresets, MemoryCompaction, Decision, Approval, applyReviewedFs, fsToolEffectsData,
  Learning, applySkills, applyTools, applyMcpResources, applyPurgeBinding, Purge, applyPurgeSandbox, applyPurgeApproval,
  Channels, applyTakeover, Costs, Balances, Recovery, projectedTypes, remoteTypes, decision, learning, channels, costs, balances, dashboard]
