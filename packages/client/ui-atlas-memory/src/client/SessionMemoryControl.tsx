/** 当前会话的临时模式同时关闭长期记忆读取与学习。 @module */
import { Button, Tooltip, IconBrainOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { MemoryInjected } from './MemoryPage.tsx'
import type { MemoryGovernance } from '@deepseek-ai/dsh-atlas-memory/types'

/** 仅根据权威会话模式显示，不把原生日志描述为已删除。 @param props 当前会话与领域操作。 @returns 临时模式按钮。 */
export function SessionMemoryControl({ sessionId, useMemory, onTemporary, t }:
  PropsRuntime<'conversation.session.header.utilities'> & PropsLocale<'atlas.memory'> &
  InjectFace<Pick<MemoryInjected, 'hooks' | 'onTemporary'>>) {
  const view = useMemory(value => value)
  const governance = view.catalog?.governance
  const temporary = governance?.temporarySessions.includes(sessionId) ?? false
  return <Tooltip label={t(temporary ? 'temporary.activeHint' : 'temporary.hint')} portal>
    <Button variant={temporary ? 'outline' : 'ghost'} size="sm" aria-label={t('temporary.title')} aria-pressed={temporary}
      disabled={view.busy || governance === undefined} onClick={() => {
        void onTemporary({ sessionId, temporary: !temporary,
          ifPolicyRevision: (governance as MemoryGovernance).policyRevision })
      }}><IconBrainOutlineRegular size={16} />{temporary && t('temporary.title')}</Button>
  </Tooltip>
}
