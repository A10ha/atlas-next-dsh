/** 原生便签的原文确认复用主窗口已经挂载的记忆表单。 @module */
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'

/** 主窗口持有的原文确认请求。 */
export interface NativeRememberInjected {
  hooks: { source: HostObservable<{ text: string; label: string } | null> }
  close(this: void): void
}

/** @param props 原文、关闭操作和已有记忆表单。 @returns 范围确认弹窗。 */
export function NativeRemember({ useSource, close, renderFactorySlot, t }:
  InjectFace<NativeRememberInjected> & PropsRenderFactories & PropsLocale<'atlas.workbench'>) {
  const source = useSource(value => value)
  return <Modal open={source !== null} headless title={t('rememberExcerpt')} onClose={close}>
    {source !== null && renderFactorySlot('atlas.memory.remember', { source, onClose: close })}
  </Modal>
}
