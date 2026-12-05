/** 范围在持久文件与远程输入中共用同一解码器。 @module */
import { z } from 'zod'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
/** 个人、确切项目目录或确切会话。 */
export const scopeSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('personal') }),
  z.object({ kind: z.literal('project'), key: z.string().min(1).max(32000).refine(value => value.trim() !== '') }),
  z.object({ kind: z.literal('session'), key: z.string().min(1).transform(value => value as SessionId) })])
