/** 在读取桌面引导资格时保留启动页。 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { BootGate } from '@deepseek-ai/dsh-client-web'
import type { DesktopOnboardingState } from './onboarding-contract.ts'

/**
 * 初次读取账号与引导状态时保留启动页。读取成功或失败后均释放。
 * @param gate 启动内核提供的首帧持有接口。其他宿主可省略。
 * @param state 首次引导资格状态源。
 * @returns 清理订阅并释放持有的函数。
 */
export function holdFirstPaint(
  gate: BootGate | undefined,
  state: HostObservable<DesktopOnboardingState>,
): () => void {
  if (gate === undefined) return () => {}
  const release = gate.hold('account: desktop onboarding eligibility')
  const settle = (): void => { if (state.getSnapshot().status !== 'loading') release() }
  const unsubscribe = state.subscribe(settle)
  settle()
  return () => { unsubscribe(); release() }
}
