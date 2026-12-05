import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

/** 从已安装的原版 Host 写入图证据及已采纳做法，返回冷读断言。 */
export async function createMemoryEvidence(host, call, defaultPreset = 'standard') {
  const scope = { kind: 'personal' }
  const { presets } = await call(host, 'agentPresets/list')
  assert.equal(presets.find(preset => preset.isDefault)?.id, defaultPreset)
  for (const id of ['atlas-standard', 'atlas-ptc', 'atlas-minimal', 'atlas-cordis']) {
    const preset = presets.find(row => row.id === id)
    assert.ok(preset, `Missing installed Atlas preset: ${id}`)
    assert.equal(preset.broken, undefined, JSON.stringify(preset))
  }

  const callMemory = async (method, request) => {
    const result = await call(host, `atlasMemory/${method}`, { request })
    assert.equal(result.ok, true, JSON.stringify(result))
    return result.value
  }
  const entity = await callMemory('entity', { scope, type: 'project', name: 'Fixture observatory', aliases: [] })
  const validFrom = Date.UTC(2024, 0, 1)
  const validUntil = Date.UTC(2025, 0, 1)
  const factText = 'Fixture observatory operated from the north pier.'
  const fact = await callMemory('create', { kind: 'fact', scope, title: 'Observatory location', text: factText,
    source: { text: factText, label: 'Synthetic time evidence' }, entities: [entity.id], candidate: false, validFrom, validUntil })
  const methodText = 'When checking a fixture, record its ID and compare the returned version before saving.'
  const method = await callMemory('create', { kind: 'method', scope, title: 'Fixture verification method', text: methodText,
    source: { text: methodText, label: 'Synthetic owner instruction' }, candidate: false })
  assert.equal(method.methodAdoption?.origin, 'teaching')
  const validated = await callMemory('validate', { id: method.id, ifVersion: method.version,
    provider: 'atlas-phase-probe', model: 'test', prompt: 'Check the fixture record.', expected: 'Acknowledged' })
  const validationId = validated.validations.at(-1).id
  const deadline = Date.now() + 15000
  let validation
  while (Date.now() < deadline) {
    const catalog = await call(host, 'atlasMemory/catalog')
    validation = catalog.entries.find(row => row.id === method.id)?.validations.find(row => row.id === validationId)
    if (validation?.status !== 'running') break
    await delay(100)
  }
  assert.equal(validation?.status, 'passed', JSON.stringify(validation))

  return async current => {
    const graphRequest = { scope, includeCandidates: false, entityId: entity.id }
    const historical = await call(current, 'atlasMemory/graph', { request: { ...graphRequest, asOf: Date.UTC(2024, 6, 1) } })
    assert.equal(historical.ok, true, JSON.stringify(historical))
    assert.ok(historical.value.entities.some(row => row.id === entity.id))
    assert.ok(historical.value.entries.some(row => row.id === fact.id && row.validUntil === validUntil))
    const currentGraph = await call(current, 'atlasMemory/graph', { request: { ...graphRequest, asOf: validUntil } })
    assert.equal(currentGraph.ok, true)
    assert.ok(currentGraph.value.entries.every(row => row.id !== fact.id))
    const catalog = await call(current, 'atlasMemory/catalog')
    const saved = catalog.entries.find(row => row.id === method.id)
    assert.equal(saved?.methodAdoption?.origin, 'teaching')
    assert.equal(saved?.text, methodText)
    assert.deepEqual(saved?.validations.find(row => row.id === validationId), validation)
  }
}
