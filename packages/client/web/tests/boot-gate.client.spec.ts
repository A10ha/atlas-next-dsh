import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBootGate } from '../src/boot-gate.ts'

afterEach(() => { vi.useRealTimers() })

describe('BootGate', () => {
  it('settles immediately when nothing holds the first paint', async () => {
    const gate = createBootGate()
    await expect(gate.wait(1000)).resolves.toEqual([])
  })

  it('keeps the first paint waiting until every hold releases', async () => {
    const gate = createBootGate()
    const releasePage = gate.hold('account: page')
    const releaseState = gate.hold('account: state')
    let settled = false
    const waiting = gate.wait(1000).then((remaining) => { settled = true; return remaining })
    releasePage()
    await Promise.resolve()
    expect(settled).toBe(false)
    releaseState()
    await expect(waiting).resolves.toEqual([])
  })

  it('honors startup holds taken after an earlier hold releases before the wait', async () => {
    const gate = createBootGate()
    gate.hold('first plugin')()
    const release = gate.hold('second plugin')
    const waiting = gate.wait(1000)
    expect(await Promise.race([waiting, Promise.resolve('pending')])).toBe('pending')
    release()
    await expect(waiting).resolves.toEqual([])
  })

  it('shares one wait and ignores holds taken after the first paint settled', async () => {
    const gate = createBootGate()
    const release = gate.hold('account: state')
    const first = gate.wait(1000)
    expect(gate.wait(1000)).toBe(first)
    release()
    await expect(first).resolves.toEqual([])
    gate.hold('late: hold')()
    await expect(gate.wait(1000)).resolves.toEqual([])
  })

  it('releases by timeout and reports the reasons still holding', async () => {
    vi.useFakeTimers()
    const gate = createBootGate()
    const release = gate.hold('account: desktop onboarding eligibility')
    const waiting = gate.wait(4000)
    await vi.advanceTimersByTimeAsync(3999)
    expect(await Promise.race([waiting, Promise.resolve('pending')])).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    await expect(waiting).resolves.toEqual(['account: desktop onboarding eligibility'])
    release()
  })

  it('treats a repeated release as one release', async () => {
    const gate = createBootGate()
    const release = gate.hold('account: state')
    const other = gate.hold('account: page')
    release()
    release()
    let settled = false
    const waiting = gate.wait(1000).then((remaining) => { settled = true; return remaining })
    await Promise.resolve()
    expect(settled).toBe(false)
    other()
    await expect(waiting).resolves.toEqual([])
  })
})
