/** 仅解析官方账户接口格式，不执行用户脚本。 @module */
import { z } from 'zod'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { BalanceQuery, BalanceValue } from './types.ts'

const decimal = z.string().max(80).regex(/^-?\d+(?:\.\d+)?$/)
const money = z.object({ currency: z.string().regex(/^[A-Z]{3}$/), total_balance: decimal,
  granted_balance: decimal, topped_up_balance: decimal })
const deepseek = z.object({ is_available: z.boolean(), balance_infos: z.array(money).min(1) })
const openrouter = z.object({ data: z.object({ total_credits: z.number(), total_usage: z.number() }) })
const query = z.object({ adapter: z.enum(['deepseek', 'openrouter']), endpoint: z.url(), credentialRef: z.string() }).strict()

/** 校验持久或远程配置，禁止含秘密的 URL 与跨地址重定向。
 * @param value 配置输入。
 * @returns 可发送的显式查询。
 */
export function parseBalanceQuery(value: unknown): BalanceQuery {
  const parsed = query.parse(value)
  credentialRef(parsed.credentialRef)
  const url = new URL(parsed.endpoint)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') throw new Error('Invalid balance endpoint')
  const suffix = parsed.adapter === 'deepseek' ? '/user/balance' : '/credits'
  if (!url.pathname.replace(/\/$/, '').endsWith(suffix)) throw new Error('Unexpected balance endpoint path')
  return parsed
}

/** 将远端值转换为展示值，OpenRouter 只减其远端累计用量。
 * @param adapter 官方格式。
 * @param value 解析后的响应。
 * @returns 按币种独立的金额。
 */
export function parseBalanceValues(adapter: BalanceQuery['adapter'], value: unknown): BalanceValue[] {
  switch (adapter) {
    case 'deepseek': {
      const result = deepseek.parse(value)
      return result.balance_infos.map(row => ({ currency: row.currency, remaining: row.total_balance,
        granted: row.granted_balance, toppedUp: row.topped_up_balance, available: result.is_available }))
    }
    case 'openrouter': {
      const { data } = openrouter.parse(value)
      const remaining = data.total_credits - data.total_usage
      if (!Number.isFinite(remaining)) throw new Error('Invalid balance amount')
      return [{ currency: 'USD', remaining: remaining.toFixed(6), purchased: String(data.total_credits), used: String(data.total_usage) }]
    }
    default: return assertNever(adapter)
  }
}
