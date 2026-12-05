/** 场景只模拟用户治理操作；请求、循环和持久化使用真实实现。 */
import { createServer } from 'node:http'
import { once } from 'node:events'
export const inject = ['atlasMemory', 'agents', 'llm', 'settings', 'credentials']
/** @param {import('@deepseek-ai/cordis').Context} ctx - 隔离 SDK profile。 */
export async function apply(ctx) {
  const original = Date.now
  ctx.effect(() => {
    Date.now = () => 1793538000000
    return () => { Date.now = original }
  }, 'atlas-memory snapshot clock')
  let phase = 'ordinary'
  let vectorRequests = 0
  const server = createServer((request, response) => {
    void (async () => {
      request.setEncoding('utf8')
      let text = ''
      for await (const chunk of request) text += String(chunk)
      const body = JSON.parse(text)
      vectorRequests++
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ data: body.input.map((input, index) => ({ index,
        embedding: input.includes('SYNTHETIC_TRAIL_ROUTE') || input.includes('route by meaning') ? [1, 0] : [0, 1],
      })) }))
    })().catch(error => { response.destroy(error instanceof Error ? error : new Error('Controlled embedding fixture failed')) })
  })
  ctx.effect(() => async () => {
    ctx.atlasMemory.cancelEmbedding()
    server.closeAllConnections()
    if (server.listening) await new Promise((resolve, reject) => { server.close(error => { if (error) reject(error); else resolve() }) })
  }, 'atlas-memory snapshot embeddings')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Controlled embeddings did not acquire an address')
  const endpoint = `http://127.0.0.1:${address.port}/embeddings`
  ctx.on('agent/created', async () => {
    if (ctx.atlasMemory.catalog().entries.length > 0) return
    await ctx.atlasMemory.restoreBackup(JSON.stringify({ format: 'atlas-memory', version: 1, state: {
      revision: 1, entries: [{
        id: 'atlas-synthetic-memory', kind: 'fact', scope: { kind: 'personal' }, title: 'Synthetic preference',
        text: 'Synthetic memory preference: choose black. SYNTHETIC_BLACK',
        source: { text: 'Synthetic memory preference: choose black. SYNTHETIC_BLACK', label: 'Synthetic user evidence' },
        revision: 1, version: 'atlas-synthetic-version', status: 'confirmed', enabled: true,
        history: [], entities: [], validations: [], reusedSessions: [], createdAt: 1793538000000, updatedAt: 1793538000000,
      }, ...[
        ['atlas-synthetic-noise', 'SYNTHETIC_ACCOUNT_NOISE'],
        ['atlas-synthetic-semantic', 'SYNTHETIC_TRAIL_ROUTE'],
      ].map(([id, text]) => ({
        id, kind: 'fact', scope: { kind: 'personal' }, title: 'Synthetic semantic fixture',
        text, source: { text, label: 'Synthetic semantic evidence' }, revision: 1, version: `${id}-version`,
        status: 'confirmed', enabled: false, history: [], entities: [], validations: [], reusedSessions: [],
        createdAt: 1793538000000, updatedAt: 1793538000000,
      })), ...[
        ['atlas-entity-project', '星河项目负责人是陈敏。ENTITY_PROJECT_EVIDENCE'],
        ['atlas-entity-availability', '陈敏周四下午有空。ENTITY_AVAILABILITY_EVIDENCE'],
      ].map(([id, text]) => ({ id, kind: 'fact', scope: { kind: 'personal' }, title: '陈敏的合成知识', text,
        source: { text, label: 'Synthetic entity evidence' }, revision: 1, version: `${id}-version`, status: 'confirmed',
        enabled: true, history: [], entities: ['atlas-entity-person'], validations: [], reusedSessions: [],
        createdAt: 1793538000000, updatedAt: 1793538000000 }))],
      entities: [{ id: 'atlas-entity-person', name: '陈敏', type: 'person', aliases: ['陈老师'],
        description: '合成项目负责人', revision: 1, scope: { kind: 'personal' } }],
      relations: [], controls: { recall: true, capture: true, sessions: {} },
    } }))
  })
  ctx.on('agent/pre-step', async ({ messages }, next) => {
    const text = JSON.stringify(messages.filter(message => message.source.kind === 'user'))
    const entry = ctx.atlasMemory.catalog().entries[0]
    let result
    if (text.includes('Correct synthetic memory')) result = await ctx.atlasMemory.edit({
      id: entry.id, ifVersion: entry.version, action: 'revise', text: 'Synthetic memory preference: choose green. SYNTHETIC_GREEN',
      source: { text: 'Synthetic memory preference: choose green. SYNTHETIC_GREEN', label: 'Synthetic correction' },
    })
    if (text.includes('Withdraw synthetic memory')) result = await ctx.atlasMemory.edit({
      id: entry.id, ifVersion: entry.version, action: 'withdraw',
    })
    if (text.includes('Find an earlier route by meaning')) {
      for (const id of ['atlas-synthetic-semantic', 'atlas-synthetic-noise']) {
        const current = ctx.atlasMemory.catalog().entries.find(value => value.id === id)
        const enabled = await ctx.atlasMemory.edit({ id, ifVersion: current.version, action: 'enable' })
        if (!enabled.ok) throw new Error('Synthetic semantic memory could not be enabled')
      }
      const status = ctx.atlasMemory.embeddingStatus()
      await ctx.atlasMemory.configureEmbedding({ ifRevision: status.revision, value: {
        enabled: true, endpoint, model: 'atlas-controlled-embedding', credentialRef: '', minSimilarity: 0.5,
      } })
      const started = ctx.atlasMemory.startEmbeddingIndex({ scope: { kind: 'personal' },
        ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision })
      if (!started.ok) throw new Error('Synthetic semantic preparation was rejected: ' + started.code)
      const controller = new AbortController()
      try {
        for await (const progress of ctx.atlasMemory.watchEmbeddingIndex(controller.signal)) {
          if (progress?.id !== started.value.id || progress.state === 'running') continue
          if (progress.state !== 'completed') throw new Error('Synthetic semantic preparation did not complete')
          break
        }
      } finally { controller.abort() }
      phase = 'semantic'
    }
    if (text.includes('Withdraw semantic memory')) {
      const current = ctx.atlasMemory.catalog().entries.find(value => value.id === 'atlas-synthetic-semantic')
      result = await ctx.atlasMemory.edit({ id: current.id, ifVersion: current.version, action: 'withdraw' })
      phase = 'withdrawn'
    }
    if (text.includes('查看陈敏实体')) {
      const status = ctx.atlasMemory.embeddingStatus()
      await ctx.atlasMemory.configureEmbedding({ ifRevision: status.revision, value: { ...status.value, enabled: false } })
      phase = 'entity'
    }
    if (text.includes('忘掉陈敏的关联知识')) phase = 'entity-forget'
    if (result !== undefined && !result.ok) throw new Error('Synthetic memory edit was rejected: ' + result.code)
    return next()
  })
  ctx.on('llm/stream', async function* (request, next) {
    const memory = ctx.atlasMemory.catalog().entries[0]
    const text = JSON.stringify(request.messages)
    const expected = memory.status === 'confirmed' ? memory.text : undefined
    if (expected !== undefined && !text.includes(expected)) throw new Error('Current memory is absent from the actual model request')
    if ((!expected?.includes('SYNTHETIC_BLACK') && text.includes('SYNTHETIC_BLACK'))
      || (!expected?.includes('SYNTHETIC_GREEN') && text.includes('SYNTHETIC_GREEN'))) {
      throw new Error('An obsolete memory source survived in the actual model request')
    }
    if (phase === 'semantic' && (!text.includes('SYNTHETIC_TRAIL_ROUTE') || text.includes('SYNTHETIC_ACCOUNT_NOISE') || vectorRequests < 1)) {
      throw new Error('Actual model request did not prefer the semantic match over the recent unrelated memory')
    }
    if (phase === 'withdrawn' && (text.includes('SYNTHETIC_TRAIL_ROUTE') || text.includes('SYNTHETIC_ACCOUNT_NOISE'))) {
      throw new Error('Withdrawn or unrelated semantic memory survived the next request')
    }
    const toolText = JSON.stringify(request.messages.filter(message => message.role === 'tool'))
    if (toolText.includes('ENTITY_PROJECT_EVIDENCE') || toolText.includes('ENTITY_AVAILABILITY_EVIDENCE') || toolText.includes('合成项目负责人')) {
      throw new Error('Mutable entity content leaked into an immutable tool result')
    }
    if (phase === 'entity' && request.messages.some(message => message.role === 'tool') && !text.includes('合成项目负责人')) {
      throw new Error('Typed entity inspection did not expose its current metadata')
    }
    if (phase === 'entity-forget' && ctx.atlasMemory.catalog().entries.find(entry => entry.id === 'atlas-entity-project')?.status === 'forgotten'
      && (text.includes('ENTITY_PROJECT_EVIDENCE') || text.includes('ENTITY_AVAILABILITY_EVIDENCE'))) {
      throw new Error('Forgotten entity evidence survived in the next actual model request')
    }
    if (text.includes(endpoint) || text.includes('atlas-controlled-embedding')) throw new Error('Embedding connection leaked into the model request')
    yield* next()
  })
}
