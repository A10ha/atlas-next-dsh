import { expect, it, vi } from 'vitest'
import type { BootGate } from '@deepseek-ai/dsh-client-web'
import type { DesktopOnboardingState } from '../src/client/onboarding-contract.ts'
import { holdFirstPaint } from '../src/client/onboarding-first-paint.ts'

/** @param status 资格读取状态。 @returns 完整的首启引导状态。 */
function snapshot(status: DesktopOnboardingState['status']): DesktopOnboardingState {
  return {
    creditFunded: false, visible: false, status, error: null,
    progress: { version: 1, step: 'welcome', purpose: null, process: null, completion: null, usage: 'compact', developerTools: false },
  }
}

/** 模拟首帧持有者读取和订阅的状态源。 */
function observable(initial: DesktopOnboardingState) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next: DesktopOnboardingState) {
      value = next
      for (const listener of [...listeners]) listener()
    },
    get listenerCount() { return listeners.size },
  }
}

/** 记录首帧持有及一次性释放。 */
function gate() {
  const reasons: string[] = []
  const released = vi.fn()
  const instance: BootGate = {
    hold(reason) {
      reasons.push(reason)
      let live = true
      return () => {
        if (!live) return
        live = false
        released()
      }
    },
    wait: async () => [],
  }
  return { instance, reasons, released }
}

it('skips compositions without the boot kernel', () => {
  const state = observable(snapshot('loading'))
  const release = holdFirstPaint(undefined, state)
  expect(state.listenerCount).toBe(0)
  release()
})

it.each([['ready'], ['error']] as const)('releases the first paint once eligibility leaves loading (%s)', (status) => {
  const state = observable(snapshot('loading'))
  const { instance, reasons, released } = gate()
  holdFirstPaint(instance, state)
  expect(reasons).toEqual(['account: desktop onboarding eligibility'])
  expect(released).not.toHaveBeenCalled()
  state.set(snapshot(status))
  expect(released).toHaveBeenCalledOnce()
  expect(state.listenerCount).toBe(1)
})

it('releases immediately when eligibility is already settled', () => {
  const { instance, released } = gate()
  holdFirstPaint(instance, observable(snapshot('ready')))
  expect(released).toHaveBeenCalledOnce()
})

it('releases when the entry unmounts before eligibility settles', () => {
  const state = observable(snapshot('loading'))
  const { instance, released } = gate()
  const dispose = holdFirstPaint(instance, state)
  dispose()
  expect(released).toHaveBeenCalledOnce()
  expect(state.listenerCount).toBe(0)
  dispose()
  expect(released).toHaveBeenCalledOnce()
})
