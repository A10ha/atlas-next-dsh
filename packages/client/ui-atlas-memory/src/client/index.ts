/** Atlas 记忆工作台的可释放客户端装配。 @module */
import { IconBrainOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-atlas-memory/remote'
import type {} from '@deepseek-ai/dsh-atlas-learning/remote'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { MemoryEntry, MemoryEmbeddingBuildStatus, EntityClassificationStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { registerRecallFrames } from './recall-frames.ts'
import { TurnMemoryReferences } from './TurnMemoryReferences.tsx'
import { AnswerFeedbackActions } from './AnswerFeedbackActions.tsx'
import type { AnswerFeedbackRequest, MemoryCreateRequest, MemoryEditRequest } from '@deepseek-ai/dsh-atlas-memory/types'
import { MemoryPreferences } from './Preferences.tsx'
import type { LearningRuleActions } from './LearningRules.tsx'
import { SessionMemoryControl } from './SessionMemoryControl.tsx'
import { MemoryToolView } from './MemoryToolView.tsx'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { MemoryController } from './controller.ts'
import { LearningController, type LearningView } from './learning-controller.ts'
import { ClassificationController } from './classification-controller.ts'
import { MemoryPage, MemoryIcon, MemoryNotice } from './MemoryPage.tsx'
import type { MemoryInjected, ClassificationInjected } from './MemoryPage.tsx'
import type { MemorySourceAddress } from './MemorySourceLinks.tsx'
import { en, zh } from './locales.ts'
import { upgradeLocales } from './upgrade-locales.ts'
import { semanticLocales } from './semantic-locales.ts'
import type {} from './slot-contract.ts'
import { ScopeField } from './ScopeField.tsx'
import { RememberExcerpt } from './RememberExcerpt.tsx'
import { MemoryModels } from './model-choices.ts'
import { EmbeddingSettings } from './embedding-settings.ts'
import { MemoryEmbeddingCard, EmbeddingNotice, type EmbeddingInjected } from './EmbeddingSettings.tsx'
import { EmbeddingIndexController } from './embedding-index.ts'
import type { EmbeddingIndexInjected } from './EmbeddingIndex.tsx'
import { EmbeddingActivityNotice, type EmbeddingActivityInjected } from './EmbeddingActivity.tsx'
export type { MemoryMaterialsOwnerProps } from './slot-contract.ts'

/** 工作台装配所需服务。 */
export const inject = ['slots', 'locale', 'layout', 'remote', 'remote.atlasMemory', 'remote.session', 'remote.credentials']
/** 在 Atlas 设置壳中注册工作台。 @param ctx 客户端能力。 */
export function apply(ctx: Context): void { assemble(ctx, false) }

/**
 * 在兼容的原版 DSH 注册记忆库及通用回答操作。
 * @param ctx 客户端能力。
 * @param options 独立插件集提供的消息定位。
 */
export function applyForStockHost(ctx: Context, options?: {
  focusSource: (source: MemorySourceAddress, signal: AbortSignal) => Promise<void>
}): void {
  assemble(ctx, true, options?.focusSource)
}

function assemble(ctx: Context, stockHost: boolean,
  focusSource?: (source: MemorySourceAddress, signal: AbortSignal) => Promise<void>): void {
  ctx.effect(() => ctx.locale.register('atlas.memory', { en, zh,
    de: { ...en, ...upgradeLocales.de, ...semanticLocales.de }, es: { ...en, ...upgradeLocales.es, ...semanticLocales.es },
    fr: { ...en, ...upgradeLocales.fr, ...semanticLocales.fr }, ja: { ...en, ...upgradeLocales.ja, ...semanticLocales.ja },
    pt: { ...en, ...upgradeLocales.pt, ...semanticLocales.pt }, ru: { ...en, ...upgradeLocales.ru, ...semanticLocales.ru },
  }), 'atlas-memory.locale')
  ctx.inject(['uiConversation'], (child) => { registerRecallFrames(child) })
  const controller = new MemoryController(ctx.remote.atlasMemory)
  let sourceNavigation: AbortController | undefined
  ctx.effect(() => () => { sourceNavigation?.abort() }, 'atlas-memory: source navigation')
  const openModels = stockHost ? undefined : () => { ctx.emit('settings/open', 'models') }
  const openPreferences = stockHost ? undefined : () => { ctx.emit('settings/open', 'atlas-memory') }
  const edit = (request: MemoryEditRequest) => controller.run(() => ctx.remote.atlasMemory.edit(request))
  const learningView = createSnapshotStore<LearningView | null>(null)
  let learning: LearningController | undefined
  let answerRemote: Context['remote']['atlasLearning'] | undefined
  const mark = async (request: AnswerFeedbackRequest): Promise<boolean> => {
    const remote = answerRemote
    if (remote === undefined) return false
    const result = await remote.markAnswer(request)
    await controller.refresh()
    return result.ok && result.value.ok
  }
  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({ name: 'conversation.chat.turnTail',
    id: 'atlas-turn-memory', locale: 'atlas.memory', inject: () => ({ hooks: { memory: controller }, mark, edit }) }, TurnMemoryReferences))
  const classification = new ClassificationController(ctx.remote.atlasMemory)
  ctx.effect(() => {
    const stream = ctx.remote.$stream<EntityClassificationStatus | null>({ name: 'Atlas entity classification',
      open: signal => ctx.remote.atlasMemory.watchEntityClassification(signal), ended: () => new Error('Atlas classification stream ended'),
      carrierFailed: () => { classification.unavailable() },
    })
    const task = (async () => {
      try { for await (const frame of stream) { classification.receive(frame.value); frame.accept() } }
      catch (_error) { classification.unavailable() }
    })()
    return async () => {
      classification.dispose()
      try { await stream.dispose() } finally { await task }
    }
  }, 'atlas-memory.classification-stream')
  ctx.on('connection/reset', () => { void classification.read() })
  void classification.read()
  const models = new MemoryModels(ctx.remote.session)
  const embeddings = new EmbeddingSettings(ctx.remote)
  const embeddingIndex = new EmbeddingIndexController(ctx.remote.atlasMemory)
  ctx.effect(() => () => { embeddings.dispose() }, 'atlas-memory.embeddings')
  const embeddingActions: EmbeddingInjected = {
    hooks: { embedding: embeddings.store }, readEmbedding: () => embeddings.read(),
    saveEmbedding: (request, secret) => embeddings.save(request, secret), testEmbedding: () => embeddings.test(),
    cancelEmbedding: () => embeddings.cancel(), dismissEmbeddingNotice: () => { embeddings.dismiss() },
  }
  const indexActions: EmbeddingIndexInjected = {
    hooks: { embeddingIndex: embeddingIndex.store },
    selectEmbeddingIndexScope: (scope) => { embeddingIndex.selectScope(scope); void embeddingIndex.read() },
    readEmbeddingIndex: () => embeddingIndex.read(true), startEmbeddingIndex: () => embeddingIndex.start(),
    cancelEmbeddingIndex: id => embeddingIndex.cancel(id),
  }
  const activityActions: EmbeddingActivityInjected = {
    hooks: { embeddingActivity: embeddingIndex.activity },
    dismissEmbeddingActivityNotice: (id) => { embeddingIndex.dismissNotice(id) },
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'atlas-memory-preparation-notice',
    locale: 'atlas.memory', inject: () => activityActions }, EmbeddingActivityNotice))
  ctx.effect(() => {
    const sync = (): void => {
      if (embeddingIndex.setSettingsRevision(embeddings.store.getSnapshot().status?.revision ?? null)) void embeddingIndex.read()
    }
    sync()
    return embeddings.store.subscribe(sync)
  }, 'atlas-memory.embedding-index-settings')
  ctx.slots.inject('settings.models.footer', () => ctx.slots.register({ name: 'settings.models.footer', id: 'atlas-memory-embeddings',
    order: 10, locale: 'atlas.memory', inject: () => embeddingActions }, MemoryEmbeddingCard))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'atlas-memory-embedding-notice',
    locale: 'atlas.memory', inject: () => embeddingActions }, EmbeddingNotice))
  ctx.on('connection/reset', () => { void embeddings.read() })
  void embeddings.read()
  ctx.effect(() => {
    const stream = ctx.remote.$stream<number>({ name: 'Atlas memory',
      open: signal => ctx.remote.atlasMemory.watchCatalog(signal), ended: () => new Error('Atlas memory stream ended'),
      carrierFailed: () => { controller.unavailable() },
    })
    const task = (async () => {
      try {
        for await (const frame of stream) {
          await controller.invalidate(); frame.accept()
        }
      } catch (_error) { controller.unavailable() }
    })()
    return async () => {
      controller.dispose()
      try { await stream.dispose() } finally { await task }
    }
  }, 'atlas-memory.catalog-stream')
  ctx.inject(['remote.atlasLearning'], (child) => {
    const remote = child.remote.atlasLearning
    const runtime = new LearningController(remote)
    learning = runtime
    answerRemote = remote
    const feedback = { locale: 'atlas.memory' as const, inject: () => ({ hooks: { memory: controller }, openModels,
      create: (request: MemoryCreateRequest) => controller.run(() => child.remote.atlasMemory.create(request)), edit, mark }) }
    if (stockHost) {
      child.slots.inject('conversation.chat.assistant-actions', () => child.slots.register({ ...feedback,
        name: 'conversation.chat.assistant-actions', id: 'atlas-answer-learning' }, AnswerFeedbackActions))
    } else {
      child.slots.inject('conversation.chat.answer-feedback', () => child.slots.register({ ...feedback,
        name: 'conversation.chat.answer-feedback', registrant: 'atlas-answer-learning' }, AnswerFeedbackActions))
    }
    child.effect(() => {
      const publish = () => { learningView.set(runtime.store.getSnapshot()) }
      publish()
      const unsubscribe = runtime.store.subscribe(publish)
      const stream = child.remote.$stream<number>({ name: 'Atlas learning',
        open: signal => remote.watchStatus(signal), ended: () => new Error('Atlas learning stream ended'),
        carrierFailed: () => { runtime.unavailable() },
      })
      const task = (async () => {
        try {
          for await (const frame of stream) {
            await runtime.read(); frame.accept()
          }
        } catch (_error) { runtime.unavailable() }
      })()
      return async () => {
        unsubscribe()
        runtime.dispose()
        learning = undefined
        answerRemote = undefined
        learningView.set(null)
        try { await stream.dispose() } finally { await task }
      }
    }, 'atlas-memory.learning-stream')
    child.on('connection/reset', () => { void runtime.read() })
    void runtime.read()
  })
  ctx.effect(() => () => { models.dispose() }, 'atlas-memory.models')
  ctx.effect(() => ctx.remote.$on('llm/adapters-updated', () => { void models.load() }), 'atlas-memory.model-routes')
  ctx.effect(() => ctx.remote.$on('settings/document-updated', (ns) => {
    if (ns === 'agent-default-model') void models.load()
  }), 'atlas-memory.default-model')
  ctx.effect(() => {
    const stream = ctx.remote.$stream<MemoryEmbeddingBuildStatus | null>({ name: 'Atlas semantic preparation',
      open: signal => ctx.remote.atlasMemory.watchEmbeddingIndex(signal), ended: () => new Error('Atlas semantic preparation stream ended'),
      carrierFailed: () => { embeddingIndex.unavailable() },
    })
    const task = (async () => {
      try {
        for await (const frame of stream) {
          embeddingIndex.receive(frame.value)
          if (frame.value === null || embeddings.store.getSnapshot().status?.state === 'loading') await embeddings.read()
          frame.accept()
        }
      } catch (_error) { embeddingIndex.unavailable() }
    })()
    return async () => {
      embeddingIndex.dispose()
      try { await stream.dispose() } finally { await task }
    }
  }, 'atlas-memory.embedding-index-stream')
  ctx.effect(() => ctx.slots.registerFactory({ name: 'atlas.memory.scope', scope: 'root', locale: 'atlas.memory' }, ScopeField), 'atlas-memory.scope')
  ctx.on('connection/reset', () => { void controller.refresh(); void models.load(); void embeddingIndex.read() })
  void controller.refresh()
  void models.load()
  const actions: MemoryInjected & ClassificationInjected = {
    hooks: { memory: controller, models: models.store, learning: learningView, classification: classification.store },
    onRefresh: () => controller.refresh(),
    onLoadModels: () => models.load(),
    onGraph: query => controller.loadGraph(query),
    onCandidate: async (request, checkOnly) => {
      if (!checkOnly) {
        if (await controller.run(() => ctx.remote.atlasMemory.create({ ...request, kind: 'fact', candidate:  request.candidate }))) return 'saved'
        if (controller.getSnapshot().error !== 'error.generic') return 'failed'
      }
      await controller.refresh()
      const state = controller.getSnapshot()
      if (state.loading || state.error !== null) return 'unknown'
      const found = state.catalog?.entries.some(entry => entry.kind === 'fact' && entry.enabled && entry.status === (!request.candidate ? 'confirmed' : 'candidate') &&
        entry.text === request.text && entry.title === request.title && entry.source.text === request.source.text &&
        entry.source.label === request.source.label && JSON.stringify(entry.scope) === JSON.stringify(request.scope)) === true
      if (found) controller.confirmReadback()
      return found ? 'saved' : 'unknown'
    },
    onCreate: request => controller.run(() => ctx.remote.atlasMemory.create(request)),
    onEdit: edit,
    onOpenSource: focusSource === undefined ? undefined : (source) => {
      sourceNavigation?.abort()
      const navigation = new AbortController()
      sourceNavigation = navigation
      void focusSource(source, navigation.signal).catch((error: unknown) => {
        if (!navigation.signal.aborted) {
          ctx.logger.debug('atlas-memory: could not open source message', error)
          controller.reportSourceUnavailable()
        }
      }).finally(() => { if (sourceNavigation === navigation) sourceNavigation = undefined })
    },
    onControls: request => controller.run(() => ctx.remote.atlasMemory.controls(request)),
    onLearning: request => controller.run(() => ctx.remote.atlasMemory.learningSettings(request)),
    onTemporary: request => controller.run(() => ctx.remote.atlasMemory.temporarySession(request)),
    onReview: request => controller.run(() => ctx.remote.atlasMemory.reviewProposal(request)),
    onReviewWorkspace: (value) => { controller.setReviewWorkspace(value) },
    onReadLearning: async () => { await learning?.read(true) },
    onCancelLearning: async () => { await learning?.cancel() },
    onRetryLearning: async (id) => { await learning?.retry(id) },
    onEntity: request => controller.run(() => ctx.remote.atlasMemory.entity(request)),
    onEntityCommand: request => controller.run(() => ctx.remote.atlasMemory.entityCommand(request)),
    onStartClassification: request => classification.start(request),
    onControlClassification: request => classification.control(request),
    onReadClassification: () => classification.read(true),
    onQueryEntities: request => controller.loadEntities(request),
    onRetrievalStatus: () => controller.readRetrieval(),
    onRebuildIndex: () => controller.readRetrieval(true),
    onRelate: request => controller.run(() => ctx.remote.atlasMemory.relate(request)),
    onKnowledgeLink: request => controller.run(() => ctx.remote.atlasMemory.knowledgeLink(request)),
    onMethodWorkspace: (value) => { controller.setMethodWorkspace(value) },
    onMaterialEditing: (value) => { controller.setMaterialEditing(value) },
    onPrepare: async (request) => {
      const prepared: { entry: MemoryEntry | null } = { entry: null }
      controller.setMethodPreparation({ id: request.id, preparationId: request.preparationId })
      try {
        await controller.run(async () => {
          const result = await ctx.remote.atlasMemory.prepareMethod(request)
          if (result.ok && result.value.ok) prepared.entry = result.value.value
          return result
        })
        if (prepared.entry === null && controller.getSnapshot().error === 'error.generic') {
          await controller.refresh()
          const current = controller.getSnapshot().catalog?.entries.find(value => value.id === request.id)
          if (current?.methodPlan?.preparationId === request.preparationId && current.methodPlan.instruction === request.instruction) {
            prepared.entry = current
            controller.confirmReadback()
          } else controller.reportUnconfirmed()
        }
        return prepared.entry
      } finally {
        if (controller.getSnapshot().methodPreparation?.preparationId === request.preparationId) controller.setMethodPreparation(undefined)
      }
    },
    onCancelPreparation: async (preparationId) => {
      const result = await ctx.remote.atlasMemory.cancelPreparation({ preparationId })
      return result.ok && result.value
    },
    onValidate: request => controller.run(() => ctx.remote.atlasMemory.validate(request)),
    onCancelValidation: async (id) =>
    { await controller.run(async () =>
    { const result = await ctx.remote.atlasMemory.cancelValidation({ id })
      return result.ok ? { ok: true,
        value: { ok: true,
          value: result.value } } : result }) },

  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'atlas-memory-feedback', locale: 'atlas.memory',
    inject: () => ({ hooks: actions.hooks, dismiss: () => { controller.dismissSaved() } }) }, MemoryNotice))
  const preferencesIcon = { name: 'settings.section.icon', key: 'atlas-memory', id: 'atlas-memory' } as const
  const learningRuleActions: LearningRuleActions = {
    onRuleInfo: async () => {
      const result = await answerRemote?.ruleInfo()
      return result?.ok ? result.value : null
    },
    onLearningRules: request => controller.run(() => ctx.remote.atlasMemory.learningRules(request)),
    onPreviewRules: async (request) => {
      const result = await answerRemote?.previewRules(request)
      return result?.ok ? result.value : { ok: false, code: 'closed' }
    },
    onCancelPreview: async () => { await answerRemote?.cancelPreview() },
  }
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register(preferencesIcon, IconBrainOutlineMedium))
  ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'atlas-memory', order: 45,
    label: () => ctx.locale.bind('atlas.memory')('preferences'), locale: 'atlas.memory',
    inject: () => ({ ...indexActions, hooks: { ...actions.hooks, ...embeddingActions.hooks, ...indexActions.hooks },
      openModels, learningRuleActions,
      onControls: actions.onControls, onLearning: actions.onLearning,
      onRefresh: actions.onRefresh, onLoadModels: actions.onLoadModels, onReadLearning: actions.onReadLearning,
      onCancelLearning: actions.onCancelLearning, onRetryLearning: actions.onRetryLearning,
      onRetrievalStatus: actions.onRetrievalStatus, onRebuildIndex: actions.onRebuildIndex }) }, MemoryPreferences))
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities', id: 'atlas-memory-temporary', order: 15, locale: 'atlas.memory',
    inject: () => ({ hooks: actions.hooks, onTemporary: actions.onTemporary }),
  }, SessionMemoryControl))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview', key: 'atlas_memory', locale: 'atlas.memory',
    inject: () => ({ hooks: actions.hooks, onEdit: actions.onEdit }),
  }, MemoryToolView))
  const panel = 'atlas-memory' as MainPanelId
  ctx.on('atlas-memory/open-classification', () => { controller.openClassification(); ctx.layout.selectPanel(panel) })
  ctx.effect(() => ctx.slots.registerFactory({ name: 'atlas.memory.remember', scope: 'root', locale: 'atlas.memory',
    inject: () => ({ onCandidate: actions.onCandidate }) }, RememberExcerpt), 'atlas-memory.remember')
  ctx.slots.inject('main',
    () =>
      ctx.slots.register({ name: 'main',
        key: panel,
        locale: 'atlas.memory',
        children: { 'atlas.memory.materials': { kind: 'single', scope: 'root' } },
        inject: () => ({ ...actions, openPreferences }) },
      MemoryPage))
  ctx.slots.inject('sidebar.panellist',
    () =>
      ctx.slots.register({ name: 'sidebar.panellist',
        id: panel,
        order: 5,
        locale: 'atlas.memory',
        label: () =>
          ctx.locale.bind('atlas.memory')('title') },
      MemoryIcon))
}
