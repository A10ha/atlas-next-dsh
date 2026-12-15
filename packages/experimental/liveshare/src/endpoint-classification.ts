/**
 * Why each Remote endpoint may be called on a share viewer's behalf.
 *
 * LiveShare refuses by default: the `share-viewer` policy binds only the actions its roles list. This
 * table states, for every endpoint a Client build can name, which access condition puts that endpoint
 * on the list, so adding an endpoint cannot silently extend the reader’s reach. The Host derives
 * `POLICY_DECIDED_ACTIONS` from the `reader-*` entries, the Client compilation face proves the table
 * covers `RemoteEndpoint`, and the Host asserts at load that the derived set is exactly the actions its
 * roles list.
 *
 * Classes: `reader-*` entries are decided by the share-viewer policy and can never be exposed through
 * a plugin declaration; `always-allowed` bypasses every policy; `plugin-offered` is reachable only
 * through a plugin's live declaration and the owner's selection; `owner-only` is never exposed.
 * @module @deepseek-ai/dsh-experimental-liveshare/src/endpoint-classification
 */

/** Why one Remote endpoint may be called on a share viewer's behalf. */
export type ViewerEndpointClass =
  | 'reader-global-read'
  | 'reader-session-read'
  | 'reader-workspace-read'
  | 'reader-session-input'
  | 'reader-fork'
  | 'reader-child-rename'
  | 'always-allowed'
  | 'plugin-offered'
  | 'owner-only'

/** The classes the share-viewer policy decides; the Host derives its decided-action set from them. */
export type ReaderEndpointClass = Extract<ViewerEndpointClass, `reader-${string}`>

/**
 * Every Remote endpoint this Client build can name, with the access condition that reaches it.
 *
 * The Client face checks this record against `Extract<keyof TypertRemoteMap, string>`; a new generated
 * endpoint without a class fails that compilation. The Host derives `POLICY_DECIDED_ACTIONS` from the
 * `reader-*` entries, so the policy whitelist has no second handwritten copy.
 */
export const VIEWER_ENDPOINT_CLASSES = {
  'atlasCosts/usage': 'owner-only',
  'atlasCosts/configurePricing': 'owner-only',
  'atlasCosts/pricingCatalog': 'owner-only',
  'atlasCosts/syncPricing': 'owner-only',
  'atlasCosts/cancelPricing': 'owner-only',
  'atlasCosts/watchUsage': 'owner-only',
  'atlasMemory/embeddingStatus': 'owner-only',
  'atlasMemory/configureEmbedding': 'owner-only',
  'atlasMemory/testEmbedding': 'owner-only',
  'atlasMemory/cancelEmbedding': 'owner-only',
  'atlasCosts/addPrice': 'owner-only',
  'atlasCosts/catalog': 'owner-only',
  'atlasCosts/budget': 'owner-only',
  'atlasBalances/catalog': 'owner-only',
  'atlasBalances/configure': 'owner-only',
  'atlasBalances/refresh': 'owner-only',
  'atlasBalances/cancel': 'owner-only',
  'atlasCosts/reconcile': 'owner-only',
  'atlasCosts/setBudget': 'owner-only',
  'atlasDashboard/checkModel': 'owner-only',
  'atlasDashboard/snapshot': 'owner-only',
  'atlasDashboard/watch': 'owner-only',
  'atlasRecovery/status': 'owner-only',
  'atlasRecovery/configure': 'owner-only',
  'atlasRecovery/createBackup': 'owner-only',
  'atlasRecovery/download': 'owner-only',
  'atlasRecovery/exportPluginData': 'owner-only',
  'atlasRecovery/cancelRestore': 'owner-only',
  'atlasRecovery/preview': 'owner-only',
  'atlasRecovery/restore': 'owner-only',
  // Atlas 私人领域始终仅向应用所有者开放。
  'atlasRoles/catalog': 'owner-only',
  'atlasSuggestions/generate': 'owner-only',
  'atlasRoles/check': 'owner-only',
  'atlasRoles/deleteRole': 'owner-only',
  'atlasRoles/followCatalog': 'owner-only',
  'atlasRoles/generate': 'owner-only',
  'atlasRoles/makeDefault': 'owner-only',
  'atlasRoles/save': 'owner-only',
  'atlasResources/catalog': 'owner-only',
  'atlasResources/browseMcpCatalog': 'owner-only',
  'atlasResources/browseSkillMarket': 'owner-only',
  'atlasResources/importMarketSkill': 'owner-only',
  'atlasResources/previewMarketSkill': 'owner-only',
  'atlasResources/previewMcpSource': 'owner-only',
  'atlasResources/releaseMarketSkill': 'owner-only',
  'atlasResources/restoreSkill': 'owner-only',
  'atlasResources/scanMcpSources': 'owner-only',
  'atlasResources/trashedSkills': 'owner-only',
  'atlasResources/deleteServer': 'owner-only',
  'atlasResources/deleteSkill': 'owner-only',
  'atlasResources/importSkill': 'owner-only',
  'atlasResources/previewSkillImport': 'owner-only',
  'atlasResources/previewServers': 'owner-only',
  'atlasResources/readSkill': 'owner-only',
  'atlasResources/saveSecret': 'owner-only',
  'atlasResources/saveServer': 'owner-only',
  'atlasResources/saveSkill': 'owner-only',
  'atlasResources/setDirectories': 'owner-only',
  'atlasResources/setSkillEnabled': 'owner-only',
  'atlasResources/testServer': 'owner-only',
  'atlasMemory/cancelValidation': 'owner-only',
  'atlasMemory/cancelPreparation': 'owner-only',
  'atlasMemory/catalog': 'owner-only',
  'atlasMemory/learningSettings': 'owner-only',
  'atlasMemory/learningRules': 'owner-only',
  'atlasMemory/temporarySession': 'owner-only',
  'atlasMemory/reviewProposal': 'owner-only',
  'atlasMemory/watchCatalog': 'owner-only',
  'atlasDecision/status': 'owner-only',
  'atlasDecision/configure': 'owner-only',
  'atlasDecision/testConnection': 'owner-only',
  'atlasDecision/cancel': 'owner-only',
  'atlasLearning/status': 'owner-only',
  'atlasLearning/watchStatus': 'owner-only',
  'atlasLearning/retry': 'owner-only',
  'atlasLearning/cancel': 'owner-only',
  'atlasLearning/cancelPreview': 'owner-only',
  'atlasLearning/previewRules': 'owner-only',
  'atlasLearning/ruleInfo': 'owner-only',
  'atlasApproval/status': 'owner-only',
  'atlasMemory/graph': 'owner-only',
  'atlasMemory/controls': 'owner-only',
  'atlasMemory/create': 'owner-only',
  'atlasMemory/edit': 'owner-only',
  'atlasMemory/entity': 'owner-only',
  'atlasMemory/queryEntities': 'owner-only',
  'atlasMemory/entityImpact': 'owner-only',
  'atlasMemory/entityCommand': 'owner-only',
  'atlasMemory/retrievalStatus': 'owner-only',
  'atlasMemory/rebuildIndex': 'owner-only',
  'atlasMemory/startEmbeddingIndex': 'owner-only',
  'atlasMemory/embeddingIndexStatus': 'owner-only',
  'atlasMemory/cancelEmbeddingIndex': 'owner-only',
  'atlasMemory/watchEmbeddingIndex': 'owner-only',
  'atlasMemory/applyEntityTypes': 'owner-only',
  'atlasMemory/classifyEntity': 'owner-only',
  'atlasMemory/controlEntityClassification': 'owner-only',
  'atlasMemory/entityClassificationStatus': 'owner-only',
  'atlasMemory/startEntityClassification': 'owner-only',
  'atlasMemory/watchEntityClassification': 'owner-only',
  'atlasLearning/markAnswer': 'owner-only',
  'atlasMemory/methodCandidate': 'owner-only',
  'atlasMemory/prepareMethod': 'owner-only',
  'atlasMemory/relate': 'owner-only',
  'atlasMemory/knowledgeLink': 'owner-only',
  'atlasMemory/search': 'owner-only',
  'atlasMemory/validate': 'owner-only',
  'atlasWorkbench/catalog': 'owner-only',
  'atlasWorkbench/captureAnswer': 'owner-only',
  'atlasWorkbench/sourceAnswerSeq': 'owner-only',
  'atlasWorkbench/imagePreview': 'owner-only',
  'atlasWorkbench/uploadImage': 'owner-only',
  'atlasWorkbench/deleteNote': 'owner-only',
  'atlasWorkbench/saveNote': 'owner-only',
  'atlasChannels/cancel': 'owner-only',
  'atlasChannels/cancelAuthorization': 'owner-only',
  'atlasChannels/catalog': 'owner-only',
  'atlasChannels/clearHistory': 'owner-only',
  'atlasChannels/control': 'owner-only',
  'atlasChannels/credentialStatus': 'owner-only',
  'atlasChannels/deleteNode': 'owner-only',
  'atlasChannels/deleteRoute': 'owner-only',
  'atlasChannels/followCatalog': 'owner-only',
  'atlasChannels/imagePreview': 'owner-only',
  'atlasChannels/putCredentials': 'owner-only',
  'atlasChannels/putNode': 'owner-only',
  'atlasChannels/putRoute': 'owner-only',
  'atlasChannels/startAuthorization': 'owner-only',
  'atlasChannels/submitAuthorizationCode': 'owner-only',
  'atlasChannels/takeover': 'owner-only',
  'atlasChannels/testConnection': 'owner-only',
  // ── reader-global-read ─────────────────────────────────────────────────────────────
  'llm/listConfigurableProviders': 'reader-global-read', // the page reads the configurable provider catalog
  'llm/listProviders': 'reader-global-read', // the page lists providers
  'session/canOpenWorkspacePath': 'reader-global-read', // the page asks whether a path can be opened
  'session/modelCatalog': 'reader-global-read', // the page reads the model catalog

  // ── reader-session-read ─────────────────────────────────────────────────────────────
  'commands/list': 'reader-session-read', // the page lists slash commands for a visible Session (also granted globally)
  'fileUploads/upload': 'reader-session-read', // the reader attaches a file to a Session it can see; visibility alone decides
  'session/control': 'reader-session-read', // the page follows a visible Session control stream (also granted globally)
  'session/list': 'reader-session-read', // the page lists Sessions (also granted globally)
  'goals/get': 'reader-session-read', // the page reads the goal of a visible Session
  'session/attachment': 'reader-session-read', // the page reads an attachment of a visible Session
  'session/follow': 'reader-session-read', // the page follows a visible Session
  'session/page': 'reader-session-read', // the page reads a visible Session page
  'session/projections': 'reader-session-read', // the page reads visible Session projections
  'skills/list': 'reader-session-read', // the page lists the skills of a visible Session
  'session/events': 'reader-session-read', // the page reads the event history of a visible Session
  'session/observeEvent': 'reader-session-read', // the page follows one visible Session's events
  'session/observeProjections': 'reader-session-read', // the page follows visible Session projections
  'session/observeState': 'reader-session-read', // the page follows a visible Session's passive state
  'session/state': 'reader-session-read', // the page reads a visible Session's passive state
  'session/wait': 'reader-session-read', // the page waits on a visible Session's passive state
  'toolResults/watch': 'reader-session-read', // the page inspects retained tool results of a visible Session

  // ── reader-workspace-read ─────────────────────────────────────────────────────────────
  'workspace/follow': 'reader-workspace-read', // the page follows a Workspace holding a visible Session (also granted globally)

  // ── reader-session-input ─────────────────────────────────────────────────────────────
  'session/prompt': 'reader-session-input', // the reader prompts the confined source (either tier) or its own child under its ceiling
  'session/cancel': 'reader-session-input', // the reader stops its own child; a concrete source cancel is performed by the share host

  // ── reader-fork ─────────────────────────────────────────────────────────────
  'session/fork': 'reader-fork', // the owner allowsFork switch decides the source and the reader’s own forks

  // ── reader-child-rename ─────────────────────────────────────────────────────────────
  'session/rename': 'reader-child-rename', // the reader renames only its own visible child, never the source

  // ── always-allowed ───────────────────────────────────────────────────────────
  'remoteAccess/follow': 'always-allowed', // every Peer reads its own access snapshot before any policy

  // ── owner-only ───────────────────────────────────────────────────────────────
  // No reader role names these and no plugin offers them today, so the conservative class is
  // owner-only. A plugin that intends to expose one reclassifies it as 'plugin-offered', which still
  // only makes it eligible for the declaration path; the owner's per-share selection is the grant.
  'account/ackBonusNotified': 'owner-only', // owner account and sign-in; the served page never reads it
  'account/cancelSignIn': 'owner-only', // owner account and sign-in; the served page never reads it
  'account/getBalance': 'owner-only', // owner account and sign-in; the served page never reads it
  'account/getProfile': 'owner-only', // owner account and sign-in; the served page never reads it
  'account/getState': 'owner-only', // owner account and sign-in; the served page never reads it
  'account/getUnnotifiedBonuses': 'owner-only', // owner account and sign-in; the served page never reads it
  'account/hasRunningAccountTasks': 'owner-only', // owner account and sign-in; the served page never reads it
  'account/signOut': 'owner-only', // owner account and sign-in; the served page never reads it
  'account/startSignIn': 'owner-only', // owner account and sign-in; the served page never reads it
  'account/watch': 'owner-only', // owner account and sign-in; the served page never reads it
  'account/watchExpiry': 'owner-only', // owner account and sign-in; the served page never reads it
  'job/follow': 'owner-only', // owner background jobs
  'job/kill': 'owner-only', // owner background jobs
  'job/list': 'owner-only', // owner background jobs
  'fileReferences/list': 'owner-only', // owner composer reference search
  'session/create': 'owner-only', // owner creates a Session
  'session/initializeDefaultModel': 'owner-only', // owner initializes a Session default model
  'session/openWorkspacePath': 'owner-only', // owner opens a Workspace path
  'session/search': 'owner-only', // owner searches across Sessions
  'session/searchMessages': 'owner-only', // 聊天记录搜索跨越会话
  'session/selectModel': 'owner-only', // owner selects a Session model
  'session/updateQueue': 'owner-only', // owner edits queued input
  'session/workspacePathApplications': 'owner-only', // owner applies a Workspace path
  'credentials/describe': 'owner-only', // owner credentials; secrets never reach a reader
  'credentials/set': 'owner-only', // owner credentials; secrets never reach a reader
  'credentials/unset': 'owner-only', // owner credentials; secrets never reach a reader
  'settings/describe': 'owner-only', // owner settings
  'settings/mutate': 'owner-only', // owner settings
  'settings/openSettingsDocument': 'owner-only', // owner settings
  'settings/replace': 'owner-only', // owner settings
  'settings/update': 'owner-only', // owner settings
  'terminal/attach': 'owner-only', // owner terminals
  'terminal/close': 'owner-only', // owner terminals
  'terminal/create': 'owner-only', // owner terminals
  'terminal/environment': 'owner-only', // owner terminals
  'terminal/list': 'owner-only', // owner terminals
  'terminal/rename': 'owner-only', // owner terminals
  'terminal/retain': 'owner-only', // owner terminals
  'terminal/shells': 'owner-only', // owner terminals
  'directoryPicker/createDirectory': 'owner-only', // owner filesystem picker
  'directoryPicker/list': 'owner-only', // owner filesystem picker
  'directoryPicker/pick': 'owner-only', // owner filesystem picker
  'workspace/archiveSession': 'owner-only', // owner archives a Session
  'workspace/create': 'owner-only', // owner creates a Workspace
  'workspace/delete': 'owner-only', // owner deletes a Workspace
  'workspace/initializeDefault': 'owner-only', // owner initializes the default Workspace
  'workspace/insertBefore': 'owner-only', // owner reorders Workspaces
  'workspace/insertSessionBefore': 'owner-only', // owner reorders Sessions
  'workspace/pinSession': 'owner-only', // owner pins a Session
  'workspace/rename': 'owner-only', // owner renames a Workspace
  'workspace/unarchiveSession': 'owner-only', // owner unarchives a Session
  'workspace/unpinSession': 'owner-only', // owner unpins a Session
  'workspaceFiles/changes': 'owner-only', // owner Workspace file access
  'workspaceFiles/list': 'owner-only', // owner Workspace file access
  'workspaceFiles/read': 'owner-only', // owner Workspace file access
  'workspaceFiles/readBytes': 'owner-only', // owner Workspace file access
  'workspaceFiles/stat': 'owner-only', // owner Workspace file access
  'pluginManager/cancelInstall': 'owner-only', // owner plugin management
  'pluginManager/inspect': 'owner-only', // owner plugin management
  'pluginManager/installBundle': 'owner-only', // owner plugin management
  'pluginManager/listBundles': 'owner-only', // owner plugin management
  'pluginManager/listPlugins': 'owner-only', // owner plugin management
  'pluginManager/listVersionExemptions': 'owner-only', // owner plugin management
  'pluginManager/listVersions': 'owner-only', // owner plugin management
  'pluginManager/readBundleDetail': 'owner-only', // owner plugin management
  'pluginManager/registries': 'owner-only', // owner plugin management
  'pluginManager/removeBundle': 'owner-only', // owner plugin management
  'pluginManager/setBundleEnabled': 'owner-only', // owner plugin management
  'pluginManager/setPluginEnabled': 'owner-only', // owner plugin management
  'pluginManager/setVersionExemption': 'owner-only', // owner plugin management
  'pluginManager/updateBundle': 'owner-only', // owner plugin management
  'pluginManager/waitForInstall': 'owner-only', // owner plugin management
  'pluginMarket/listIndexes': 'owner-only', // owner plugin market
  'pluginMarket/readEntryDetail': 'owner-only', // owner plugin market
  'pluginMarket/search': 'owner-only', // owner plugin market
  'pluginMarket/setIndexes': 'owner-only', // owner plugin market
  'productAnalytics/enabled': 'owner-only', // owner product analytics
  'productAnalytics/report': 'owner-only', // owner product analytics
  'productAnalytics/watchPolicy': 'owner-only', // owner product analytics
  'pluginRegistryProbe/fastest': 'owner-only', // owner plugin registry probe
  'sessionReferenceResolver/candidates': 'owner-only', // owner composer reference resolution
  'officeToPdf/generation': 'owner-only', // owner document export
  'officeToPdf/render': 'owner-only', // owner document export
  'speech/cancelPreparation': 'owner-only', // owner voice input
  'speech/catalog': 'owner-only', // owner voice input
  'speech/configure': 'owner-only', // owner voice input
  'speech/follow': 'owner-only', // owner voice input
  'speech/prepare': 'owner-only', // owner voice input
  'speech/transcribe': 'owner-only', // owner voice input
  'claudeCodeMods/pressBand': 'owner-only', // owner Claude Code mods UI
  'claudeCodeMods/watchBand': 'owner-only', // owner Claude Code mods UI
  'cotTranslation/limits': 'owner-only', // owner chain-of-thought translation UI
  'cotTranslation/translate': 'owner-only', // owner chain-of-thought translation UI
  'cuaAccess/applicationIcons': 'owner-only', // owner computer-use permissions
  'cuaAccess/applications': 'owner-only', // owner computer-use permissions
  'cuaAccess/enablePersistentPtc': 'owner-only', // owner computer-use permissions
  'cuaAccess/openSettings': 'owner-only', // owner computer-use permissions
  'cuaAccess/ptcConfiguration': 'owner-only', // owner computer-use permissions
  'cuaAccess/requestPermission': 'owner-only', // owner computer-use permissions
  'cuaAccess/retryApproval': 'owner-only', // owner computer-use permissions
  'cuaAccess/revoke': 'owner-only', // owner computer-use permissions
  'cuaAccess/systemStatus': 'owner-only', // owner computer-use permissions
  'dynamicCordisRunner/getClientCode': 'owner-only', // owner dynamic plugin runner
  'dynamicCordisRunner/inventory': 'owner-only', // owner dynamic plugin runner
  'dynamicCordisRunner/invoke': 'owner-only', // owner dynamic plugin runner
  'dynamicCordisRunner/reportClientGuardFailure': 'owner-only', // owner dynamic plugin runner
  'dynamicCordisRunner/reportRenderFailure': 'owner-only', // owner dynamic plugin runner
  'dynamicCordisRunner/resolveInspectQuery': 'owner-only', // owner dynamic plugin runner
  'dynamicCordisRunner/resolveRequestRun': 'owner-only', // owner dynamic plugin runner
  'dynamicCordisRunner/runHostHalf': 'owner-only', // owner dynamic plugin runner
  'dynamicCordisRunner/settleUserRun': 'owner-only', // owner dynamic plugin runner
  'dynamicCordisRunner/stopFromPanel': 'owner-only', // owner dynamic plugin runner
  'dynamicCordisRunner/syncInspectManifest': 'owner-only', // owner dynamic plugin runner
  'dynamicCordisRunner/undefineFromPanel': 'owner-only', // owner dynamic plugin runner
  'sessionFeedback/record': 'owner-only', // owner command feedback
  'messageFeedback/delete': 'owner-only', // owner message feedback
  'messageFeedback/list': 'owner-only', // owner message feedback
  'messageFeedback/put': 'owner-only', // owner message feedback
  'goals/clear': 'owner-only', // owner clears the goal
  'goals/complete': 'owner-only', // owner completes the goal
  'goals/create': 'owner-only', // owner creates a goal
  'goals/edit': 'owner-only', // owner edits a goal
  'goals/pause': 'owner-only', // owner pauses a goal
  'goals/resume': 'owner-only', // owner resumes a goal
  'pluginInventory/list': 'owner-only', // owner plugin inventory
  'commands/execute': 'owner-only', // owner executes a slash command
  'permissionPresets/catalog': 'owner-only', // owner permission presets
  'userQuestions/answer': 'owner-only', // owner answers a pending question
  'userQuestions/attachWait': 'owner-only', // owner answers a pending question
  'llm/discoverModels': 'owner-only', // owner discovers models
  'agentPresets/list': 'owner-only', // owner agent presets
  'agentPresets/read': 'owner-only', // owner agent presets
  'agentPresets/select': 'owner-only', // owner agent presets
  'schedule/catalog': 'owner-only', // owner schedules
  'schedule/create': 'owner-only', // owner schedules
  'schedule/deliveryLimits': 'owner-only', // owner schedules
  'schedule/deleteInactive': 'owner-only', // owner schedules
  'schedule/edit': 'owner-only', // owner schedules
  'schedule/history': 'owner-only', // owner schedules
  'schedule/list': 'owner-only', // owner schedules
  'schedule/run': 'owner-only', // owner schedules
  'schedule/view': 'owner-only', // owner schedules
  'subagents/interruptByParent': 'owner-only', // owner subagents
  'subagents/prompt': 'owner-only', // owner subagents

  // Owner share management stays on the owner's own page; a `share-viewer` Peer is refused first.
  'liveshareShares/audit': 'owner-only',
  'liveshareShares/capabilities': 'owner-only',
  'liveshareShares/create': 'owner-only',
  'liveshareShares/identity': 'owner-only',
  'liveshareShares/list': 'owner-only',
  'liveshareShares/relay': 'owner-only',
  'liveshareShares/setCapabilities': 'owner-only',
  'liveshareShares/setRelay': 'owner-only',
  'liveshareShares/stop': 'owner-only',
  'liveshareShares/testPublish': 'owner-only',
  'liveshareShares/testRelay': 'owner-only',
  'liveshareShares/updatePermissions': 'owner-only',
} as const satisfies Readonly<Record<string, ViewerEndpointClass>>

/**
 * Session notifications the share policy forwards to a served reader.
 *
 * Events are not Remote endpoints, so they are not keys of `VIEWER_ENDPOINT_CLASSES`; the policy roles
 * list them directly and the Host adds this set to `POLICY_DECIDED_ACTIONS` so a plugin declaration
 * cannot name one either.
 */
export const VIEWER_FORWARDED_EVENTS = [
  'event:api-session/activity',
  'event:api-session/added',
  'event:api-session/error',
  'event:api-session/removed',
  'event:api-session/status',
] as const

/** Whether a class is decided by the share-viewer policy. */
function isReaderClass(value: ViewerEndpointClass): value is ReaderEndpointClass {
  return value.startsWith('reader-')
}

/**
 * Endpoints the share-viewer policy decides, in table order.
 * @param classes - Classification table to read.
 * @returns The keys whose class starts with `reader-`.
 */
export function readerPolicyEndpoints<K extends string>(
  classes: Readonly<Record<K, ViewerEndpointClass>>,
): K[] {
  return (Object.keys(classes) as K[]).filter(key => isReaderClass(classes[key]))
}

/**
 * Assert two action sets name exactly the same keys, reporting both directions.
 *
 * The Host runs this when it derives `POLICY_DECIDED_ACTIONS`, so a classification table that drifts
 * from the policy roles fails at load instead of silently granting less or more.
 * @param actual - Keys the caller has.
 * @param expected - Keys the caller must have.
 * @param label - Set name for the failure message.
 * @throws {TypeError} When the sets differ; the message lists missing and unexpected keys.
 */
export function assertSameViewerActions(
  actual: Iterable<string>,
  expected: Iterable<string>,
  label: string,
): void {
  const actualSet = new Set(actual)
  const expectedSet = new Set(expected)
  const missing = [...expectedSet].filter(action => !actualSet.has(action)).sort()
  const unexpected = [...actualSet].filter(action => !expectedSet.has(action)).sort()
  if (missing.length === 0 && unexpected.length === 0) return
  throw new TypeError(
    `liveshare: ${label} must name exactly the same actions; missing ${JSON.stringify(missing)}; `
    + `unexpected ${JSON.stringify(unexpected)}`,
  )
}
