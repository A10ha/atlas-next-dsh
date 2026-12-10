/**
 * 让决定首屏的客户端插件在读取启动状态期间保留启动页。
 * @module @deepseek-ai/dsh-client-web/src/boot-gate
 */
import type {} from '@deepseek-ai/cordis'

/** 客户端插件可持有启动页，内核等待所有持有释放或达到挂载时限。 */
export interface BootGate {
  /**
   * 持有启动页。首帧等待结算后，后续持有不会延迟挂载。
   * @param reason 等待超时时报告的启动任务名称。
   * @returns 可重复调用的释放函数。
   */
  hold(reason: string): () => void
  /**
   * 等待当前持有全部释放或达到时限。无持有时立即结算。
   * @param timeoutMs 应用挂载前的最长等待时间。
   * @returns 超时时仍在持有的任务名称。全部释放时返回空列表。
   */
  wait(timeoutMs: number): Promise<readonly string[]>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 启动内核在客户端插件激活前提供的首帧持有接口。 */
    bootGate: BootGate
  }
}

/**
 * 为一次应用挂载创建首帧持有接口。
 * @returns 可供客户端插件持有、供启动内核等待的接口。
 */
export function createBootGate(): BootGate {
  const holds = new Map<symbol, string>()
  let settled = false
  let waiting: Promise<readonly string[]> | undefined
  let resolveWait: ((remaining: readonly string[]) => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const settle = (remaining: readonly string[]): void => {
    if (settled) return
    settled = true
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    const resolve = resolveWait
    resolveWait = undefined
    resolve?.(remaining)
  }

  return {
    hold(reason) {
      if (settled) return () => {}
      const token = Symbol(reason)
      holds.set(token, reason)
      return () => {
        if (!holds.delete(token) || settled) return
        if (holds.size === 0 && waiting !== undefined) settle([])
      }
    },
    wait(timeoutMs) {
      if (settled || holds.size === 0) {
        settle([])
        return Promise.resolve([])
      }
      if (waiting !== undefined) return waiting
      waiting = new Promise<readonly string[]>((resolve) => { resolveWait = resolve })
      timer = setTimeout(() => { settle([...holds.values()]) }, timeoutMs)
      return waiting
    },
  }
}
