/** 通过 Atlas 组合验证多图请求、持久附件与供应商配置读回。 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { PromptContentPart, SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import { closeMockServers, mockServer, textEvents } from '../../../packages/llm/llm-pi-ai/tests/mock-server.ts'
import { launchWebScaffold, readPersistedEvents } from './scaffold.ts'

it('keeps original attachments and continues an Atlas pi-ai chat after the route image count overflows', async () => {
  const peer = await mockServer(Array.from({ length: 3 }, () => ({ events: textEvents })))
  onTestFinished(closeMockServers)
  const sc = await launchWebScaffold({ deepSeekMissingCredential: true, profile: { packages: [
    { dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true },
  ] } })
  onTestFinished(() => sc.close())
  const provider = 'image-count-fixture'
  const model = 'local-vision'
  const apiKeyEnv = credentialRef('ATLAS_IMAGE_COUNT_FIXTURE')
  await sc.ctx.credentials.set(apiKeyEnv, 'test-only')
  const route = { api: 'openai-completions', baseURL: peer.url, apiKeyEnv, maxRequestImages: 2, imageOffloadCountQuantum: 1,
    models: [{ id: model, input: ['text', 'image'] }] }
  await sc.ctx.settings.mutate('llm-pi-ai', [{ op: 'set', path: ['providers', provider], value: route }])
  expect(sc.ctx.settings.describe().find(row => row.ns === 'llm-pi-ai')?.value).toMatchObject({ providers: { [provider]: route } })
  const saved = await readFile(join(sc.harnessHome, 'profiles', 'scaffold', 'cordis.patch.yml'), 'utf8')
  expect(saved).toContain('maxRequestImages: 2')
  expect(saved).toContain('imageOffloadCountQuantum: 1')

  const id = SessionId('atlas-image-count')
  const { agent } = await sc.ctx.agents.create({ sessionId: id, meta: { cwd: sc.workspaceCwd }, agentOptions: { provider, model } })
  const signal = new AbortController().signal
  const prompt = (key: string, content: readonly PromptContentPart[]) =>
    sc.ctx.sessionController.prompt({ sessionId: id, requestId: brandString<SessionRequestId>(key), mode: 'queue', content }, signal)
  const data = await readFile(new URL('../../../snapshots/sdk/minimal-image-compaction/workspace/red.png', import.meta.url), 'base64')
  const image = (name: string): PromptContentPart => ({ type: 'image', mediaType: 'image/png', data, name })
  const first = [image('first.png'), image('second.png')]
  const disconnected = new AbortController()
  const stop = sc.ctx.on('session/event', (session, event) => {
    if (session.id === id && event.type === 'agent/inbox/spliced' && event.data.inserted.some(
      ({ source }) => source.kind === 'user' && 'rpcId' in source && source.rpcId === 'first',
    )) disconnected.abort()
  })
  try {
    const method = 'session/prompt'
    const response = sc.hostFetch('/api/session/prompt', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: disconnected.signal,
      body: JSON.stringify({ type: 'client-request', rpcId: 'first-http', method, payload: {
        args: { request: { sessionId: id, requestId: 'first', mode: 'queue', content: first } },
      } }),
    })
    await expect(response).rejects.toMatchObject({ name: 'AbortError' })
  } finally { stop() }
  await agent.whenIdle()
  await sc.ctx.sessions.flush(agent.session)
  const events = await readPersistedEvents(sc, id)
  const sent = events.find(e => e.type === 'user/message' && e.data.source.kind === 'user')
  const original = sent?.type === 'user/message' ? sent.data.content[0] : undefined
  if (original?.type !== 'image') throw new Error('第一轮缺少持久图片引用')
  const before = await sc.ctx.sessionController.attachment({ sessionId: id, attachment: original.attachment })
  await prompt('first', first)
  await prompt('next', [image('third.png')])
  await agent.whenIdle()
  await prompt('question', [{ type: 'text', text: 'Describe the retained images.' }])
  await agent.whenIdle()
  await sc.ctx.sessions.flush(agent.session)
  const final = await readPersistedEvents(sc, id)
  expect(final.filter(e => e.type === 'image/offload').map(e => e.data.targets)).toEqual([[{ seq: sent?.seq, imageIndexes: [0] }]])
  expect(final.filter(e => e.type === 'turn/end').map(e => e.data.reason.kind)).toEqual(['completed', 'completed', 'completed'])
  expect(peer.requests.map(request => JSON.stringify(request).match(/"type":"image_url"/gu)?.length ?? 0)).toEqual([2, 2, 2])
  expect(await sc.ctx.sessionController.attachment({ sessionId: id, attachment: original.attachment })).toEqual(before)
})
