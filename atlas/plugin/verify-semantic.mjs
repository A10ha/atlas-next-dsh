import assert from 'node:assert/strict'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'
const sample = 'Atlas embedding connection test'
const personal = { kind: 'personal' }
const paraphraseFact = '接口返回HTTP 429时，应等待后再重试，避免立即连续请求。'
const paraphraseQuestion = '请求被限速后应该怎样恢复？'
const lexicalFact = 'Atlas synthetic personal fact: Cobalt Observatory uses an east entrance.'

/** 在原版验证语义准备的显式授权、向量缓存和浏览器操作。 */
export async function verifySemantic({ browser, start, stop, cli, request, call, runDirectory, tarball, redact, acknowledgePreview }) {
  const batches = []
  const peerErrors = []
  const releaseProbe = Promise.withResolvers()
  let probes = 0
  let held
  let interruptions = 0
  let foreground = null
  const queries = []
  const peer = createServer(async (incoming, response) => {
    try {
      const chunks = []
      for await (const chunk of incoming) chunks.push(chunk)
      const { model, input } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      assert.equal(incoming.url, '/v1/embeddings')
      assert.equal(model, 'synthetic-vector-v1')
      assert.ok(Array.isArray(input) && input.every(value => typeof value === 'string'))
      if (input.length === 1 && input[0] === sample) {
        if (++probes === 1) await releaseProbe.promise
        if (response.destroyed) return
      } else if (foreground !== null) {
        assert.equal(input.length, 1)
        queries.push(input[0])
        if (!foreground) { response.writeHead(503).end(); return }
      } else {
        batches.push(input)
        if (batches.length === 2) {
          held = response
          response.once('close', () => { if (!response.writableEnded) interruptions++ })
          return
        }
      }
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ data: input.map((value, index) => ({ index,
        embedding: foreground === true || value.includes(paraphraseFact) ? [1, 0] : [0, 1],
      })) }))
    } catch (error) {
      peerErrors.push(String(error))
      response.writeHead(500).end()
    }
  })
  peer.listen(0, '127.0.0.1')
  await once(peer, 'listening')
  const endpoint = `http://127.0.0.1:${peer.address().port}/v1/embeddings`
  const install = () => cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  let host
  const memory = (method, args = {}) => call(host, `atlasMemory/${method}`, args)
  try {
    await start()
    await stop()
    install()
    host = await start()
    const initial = await memory('embeddingStatus')
    assert.equal(initial.writable, true)
    assert.equal(initial.value.enabled, false)
    assert.equal((await request(host, 'atlasMemory/embeddingStatus', {}, false)).status, 401)
    const seed = async (text, scope = personal, candidate = false) => {
      const created = await memory('create', { request: { kind: 'fact', title: text, text, scope, candidate,
        source: { label: 'Synthetic user', text } } })
      assert.equal(created.ok, true)
      return created.value
    }
    const paraphrase = await seed(paraphraseFact)
    const lexical = await seed(lexicalFact)
    for (let index = 0; index < 8; index++) await seed(`Atlas synthetic personal fact ${index}`)
    await seed('Atlas synthetic external-scope fact', { kind: 'project', key: join(runDirectory, 'workspace') })
    await seed('Atlas synthetic unconfirmed fact', personal, true)
    assert.deepEqual(batches, [])
    assert.equal(probes, 0)

    await acknowledgePreview(host)
    const pageErrors = []
    const createPage = async () => {
      const page = await browser.newPage({ locale: 'en-US' })
      page.on('pageerror', error => pageErrors.push(redact(error.message)))
      page.on('console', message => { if (message.type() === 'error') pageErrors.push(redact(message.text())) })
      return page
    }
    const openSettings = async page => {
      await page.goto(host.launchUrl)
      // 原版首次登录弹窗可能晚于主界面挂载，等待它结束再打开设置。
      const onboarding = page.getByRole('dialog', { name: 'Get started', exact: true })
      await onboarding.waitFor()
      await onboarding.getByRole('button', { name: 'Close', exact: true }).click()
      await onboarding.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: 'Account menu', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
      return page.getByRole('dialog', { name: 'Settings', exact: true })
    }
    const openPreparation = async settings => {
      await settings.getByRole('button', { name: 'Memory preferences', exact: true }).click()
      await settings.getByText('Search maintenance and semantic preparation', { exact: true }).click()
      return settings.getByRole('region', { name: 'Prepare semantic search', exact: true })
    }
    let page = await createPage()
    try {
      const settings = await openSettings(page)
      await settings.getByRole('button', { name: 'Models', exact: true }).click()
      const embeddings = settings.getByRole('region', { name: 'Memory embeddings', exact: true })
      await embeddings.getByRole('button', { name: 'Lexical', exact: true }).waitFor()
      await embeddings.getByRole('button', { name: 'Configure', exact: true }).click()
      await embeddings.getByRole('textbox', { name: 'Embedding endpoint', exact: true }).fill(endpoint)
      await embeddings.getByRole('textbox', { name: 'Embedding model ID', exact: true }).fill('synthetic-vector-v1')
      await embeddings.getByRole('switch', { name: 'Enable semantic recall', exact: true }).click()
      await embeddings.getByRole('button', { name: 'Save', exact: true }).click()
      await embeddings.getByText('Request in progress', { exact: true }).waitFor()
      releaseProbe.resolve()
      await embeddings.getByText('Last embedding request succeeded', { exact: true }).waitFor()
      assert.ok(probes > 0)
      assert.deepEqual(batches, [])
      const configured = await memory('embeddingStatus')
      assert.equal(configured.value.endpoint, endpoint)
      assert.equal(configured.value.enabled, true)
      assert.equal(configured.cachedEntries, 0)

      const controls = await openPreparation(settings)
      await controls.getByRole('button', { name: 'Prepare this scope', exact: true }).click()
      await controls.getByText('This task: 8/10 prepared · 2 remaining · 0 failed', { exact: true }).waitFor()
      await controls.getByRole('button', { name: 'Stop preparation', exact: true }).click()
      await controls.getByText('Preparation stopped', { exact: true }).waitFor()
      assert.equal((await memory('embeddingStatus')).cachedEntries, 8)
      await page.close()
      await stop()
      host = await start()
      await acknowledgePreview(host)
      assert.equal((await memory('embeddingStatus')).cachedEntries, 8)
      assert.equal(await memory('embeddingIndexStatus'), null)
      assert.equal(batches.length, 2)
      page = await createPage()
      const restartedControls = await openPreparation(await openSettings(page))
      const prepare = restartedControls.getByRole('button', { name: 'Prepare this scope', exact: true })
      await prepare.waitFor()
      assert.equal(batches.length, 2)
      await prepare.click()
      await restartedControls.getByText('This preparation is complete', { exact: true }).waitFor()
      assert.deepEqual(batches.map(batch => batch.length), [8, 2, 2])
      assert.deepEqual(batches[1], batches[2])
      assert.equal(interruptions, 1)
      assert.ok(batches.flat().every(value => value.includes('Atlas synthetic personal fact') || value.includes(paraphraseFact)))
      assert.deepEqual(pageErrors, [])
    } catch (error) {
      const rendered = page.isClosed() ? '' : await page.locator('body').ariaSnapshot()
      throw new Error(redact(`${JSON.stringify({ pageErrors, peerErrors, probes, batches: batches.map(batch => batch.length) })}\n${rendered}\n${host.diagnostics()}`), { cause: error })
    } finally { await page.close() }

    assert.deepEqual(peerErrors, [])
    assert.equal((await memory('embeddingStatus')).cachedEntries, 10)
    await stop()
    host = await start()
    const cold = await memory('embeddingStatus')
    assert.equal(cold.value.endpoint, endpoint)
    assert.equal(cold.cachedEntries, 10)
    assert.equal(await memory('embeddingIndexStatus'), null)
    assert.equal(batches.length, 3)
    await stop()
    const patch = join(runDirectory, 'semantic-probe.yml')
    await writeFile(patch, JSON.stringify([{ insert: [{ id: 'atlas-semantic-probe',
      name: fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/semantic-probe.mjs', import.meta.url)) }] }]), { flag: 'wx' })
    host = await start(patch)
    const retrieve = text => call(host, 'atlasSemanticProbe/retrieve', { text })
    foreground = false
    assert.ok(!(await retrieve(paraphraseQuestion)).includes(paraphrase.id))
    foreground = true
    assert.ok((await retrieve(paraphraseQuestion)).includes(paraphrase.id))
    foreground = false
    assert.ok((await retrieve('Where is the Cobalt Observatory entrance?')).includes(lexical.id))
    assert.equal(queries.length, 3)
    assert.deepEqual(peerErrors, [])
    await stop()
    host = await start()
    const removal = await call(host, 'pluginManager/removeBundle', { name: bundle })
    assert.equal(removal.application, 'applied')
    assert.equal((await request(host, 'atlasMemory/embeddingStatus')).result?.error?.code, 'gateway/definition-unavailable')
    assert.equal(batches.length, 3)
    console.log(JSON.stringify({ stockSettings: true, syntheticProbe: true, scopedPreparation: true,
      requestAborted: true, partialVectorsReadBack: true, missingVectorsOnly: true, durableVectors: true, noAutomaticResume: true,
      paraphraseRecalled: true, lexicalFallback: true, hotRemoval: removal.application }, null, 2))
  } finally {
    releaseProbe.resolve()
    held?.destroy()
    peer.closeAllConnections()
    await new Promise(resolve => peer.close(resolve))
  }
}
