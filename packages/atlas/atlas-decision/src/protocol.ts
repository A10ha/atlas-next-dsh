/** 官方 System One JSON 协议；只实现首批消费者需要的 Choice。 @module */
import { z } from 'zod'
import type { DecisionAnswers, DecisionFailureCode, DecisionQuestions, DecisionSettings } from './types.ts'

/** 有界传输参数，由插件配置提供。 */
export interface DecisionLimits {
  /** 远端判断和单次审计等待的毫秒上限。 */
  timeoutMs: number
  /** 同一插件实例允许的在途请求数；满额拒绝，不暗中排队。 */
  maxConcurrent: number
  /** UTF-8 JSON 请求上限，不截断状态或问题。 */
  maxRequestBytes: number
  /** 单个 JSON 响应的最大读取字节数。 */
  maxResponseBytes: number
  /** 单次请求的独立问题数上限。 */
  maxQuestions: number
  /** 每问选项数上限；受官方 255 项协议上限约束。 */
  maxChoices: number
}
/** 仅供诊断的失败类别，绝不携带供应商正文或凭据。 */
export class DecisionFailure extends Error {
  constructor(readonly code: DecisionFailureCode, readonly httpStatus: number | null = null) { super(code) }
}
/** 默认不选择远端供应商或启用任一用途。 */
export const emptyDecisionSettings: DecisionSettings = {
  enabled: false, endpoint: '', model: '', credentialRef: '', purposes: { knowledge: false, tool: false },
}
/** 本机 System One 服务可使用无凭据连接。
 * @param endpoint 用户配置的完整服务地址。
 * @returns 地址是否指向本机回环主机。
 */
export function isLocalDecisionEndpoint(endpoint: string): boolean {
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(endpoint).hostname) }
  catch (_error) { return false /* 未完成的地址不属于本机服务。 */ }
}
/**
 * 校验持久设置；只允许 TLS 或本机受控协议测试，官方模型必须是固定版本，本机允许明确的 Tev1 规格标签。
 * @param value 配置文件或远程输入。
 * @returns 已验证的非秘密配置。
 */
export function parseDecisionSettings(value: unknown): DecisionSettings {
  return z.object({
    enabled: z.boolean(),
    endpoint: z.string().max(2048).refine((endpoint) => {
      if (endpoint === '') return true
      try {
        const url = new URL(endpoint)
        return !url.username && !url.password && !url.search && !url.hash && url.pathname === '/v1/systemone' &&
          (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
      } catch (_error) { return false }
    }),
    model: z.string().max(200),
    credentialRef: z.string().regex(/^(?:[A-Za-z_][A-Za-z0-9_]*)?$/u),
    purposes: z.object({ knowledge: z.boolean(), tool: z.boolean() }).strict(),
  }).strict().refine(input => /^(?:jev-\d+\.\d+\.\d+)?$/u.test(input.model)
    || (isLocalDecisionEndpoint(input.endpoint) && /^tev1:\d+(?:\.\d+)?b$/u.test(input.model)), { path: ['model'] })
    .refine(input => !input.enabled || input.endpoint !== '', { path: ['endpoint'] })
    .refine(input => !input.enabled || input.model !== '', { path: ['model'] })
    .refine(input => !input.enabled || input.credentialRef !== '' || isLocalDecisionEndpoint(input.endpoint),
      { path: ['credentialRef'] }).parse(value)
}
/**
 * 验证问题并生成未压缩的官方请求；超过限制直接拒绝，不截断依据。
 * @param model 固定模型 ID。
 * @param state 完整必要状态。
 * @param questions 同一状态上的独立 Choice 问题。
 * @param limits 部署上限。
 * @returns 可审计且可直接发送的 JSON。
 */
export function decisionBody(model: string, state: string, questions: DecisionQuestions, limits: DecisionLimits): string {
  if (typeof state !== 'string' || state.trim() === '') throw new DecisionFailure('invalid-request')
  const entries = Object.entries(questions)
  if (entries.length < 1 || entries.length > limits.maxQuestions) throw new DecisionFailure('invalid-request')
  const body = Object.fromEntries(entries.map(([key, question]) => {
    const labels = Object.keys(question.criteria)
    if (key === '' || ['__proto__', 'constructor', 'prototype'].includes(key) || question.instructions.trim() === '' ||
      labels.length < 2 || labels.length > limits.maxChoices || typeof question.criteria['abstain'] !== 'string' ||
      question.criteria['abstain'].trim() === '' || labels.some(label => label === '' || ['__proto__', 'constructor', 'prototype'].includes(label)) ||
      Object.values(question.criteria).some(value => value !== null && typeof value !== 'string')) throw new DecisionFailure('invalid-request')
    return [key, { type: 'choice', instructions: question.instructions, criteria: question.criteria }]
  }))
  const document = JSON.stringify({ model, state, questions: body })
  if (Buffer.byteLength(document, 'utf8') > limits.maxRequestBytes) throw new DecisionFailure('input-too-large')
  return document
}
const probability = z.number().min(0).max(1)
const answerSchema = z.object({ type: z.literal('choice'), choice: z.string(), probabilities: z.record(z.string(), probability),
  confidence: probability }).strict()
const responseSchema = z.object({ model: z.string(), answers: z.record(z.string(), answerSchema),
  usage: z.object({ input_tokens: z.number().int().nonnegative().nullable(),
    output_tokens: z.number().int().nonnegative().nullable() }).strict(),
}).strict()
async function jsonBody(response: Response, maximum: number): Promise<unknown> {
  const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  if (type !== 'application/json') {
    await response.body?.cancel(); throw new DecisionFailure('invalid-response')
  }
  const reader = response.body?.getReader()
  if (reader === undefined) throw new DecisionFailure('invalid-response')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > maximum) { await reader.cancel(); throw new DecisionFailure('invalid-response') }
      chunks.push(chunk.value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch (_error) { throw new DecisionFailure('invalid-response') }
}
/** 已验证的远端事实，不附带业务授权。 */
export interface JevResponse<Q extends DecisionQuestions> {
  model: string
  answers: DecisionAnswers<Q>
  usage: { inputTokens: number | null; outputTokens: number | null }
}
/**
 * 调用官方 POST /v1/systemone；禁用重定向和自动重试。
 * @param settings 本次请求冻结的正式端点与模型。
 * @param body 已核验并审计的 JSON。
 * @param questions 返回键、选项与概率的校验依据。
 * @param key 本次解析的密钥，只用于 Authorization；无凭据本机服务为空。
 * @param limit 响应字节上限。
 * @param signal 取消与总超时信号。
 * @returns 已核验的模型、Choice 分布与可得用量。
 */
export async function callJev<Q extends DecisionQuestions>(settings: DecisionSettings, body: string, questions: Q,
  key: string | undefined, limit: number, signal: AbortSignal): Promise<JevResponse<Q>> {
  if (key === undefined && !isLocalDecisionEndpoint(settings.endpoint)) throw new DecisionFailure('missing-credential')
  const response = await fetch(settings.endpoint, { method: 'POST', redirect: 'manual', signal,
    headers: { ...key === undefined ? {} : { authorization: `Bearer ${key}` }, 'content-type': 'application/json', accept: 'application/json' }, body })
  if (response.status !== 200) {
    await response.body?.cancel()
    throw new DecisionFailure('http', response.status)
  }
  return parseJevResponse(await jsonBody(response, limit), settings.model, questions)
}
/**
 * 校验网络或持久审计中的完整 Jev 结果。
 * @param input 外部或持久结果。
 * @param model 请求绑定的固定模型。
 * @param questions 请求绑定的问题及选项。
 * @returns 严格匹配请求的概率事实。
 */
export function parseJevResponse<Q extends DecisionQuestions>(input: unknown, model: string, questions: Q): JevResponse<Q> {
  let parsed: z.infer<typeof responseSchema>
  try { parsed = responseSchema.parse(input) }
  catch (_error) { throw new DecisionFailure('invalid-response') }
  if (parsed.model !== model || Object.keys(parsed.answers).length !== Object.keys(questions).length)
    throw new DecisionFailure('invalid-response')
  for (const [name, question] of Object.entries(questions)) {
    const answer = parsed.answers[name]
    const labels = Object.keys(question.criteria)
    if (answer === undefined || !Object.hasOwn(question.criteria, answer.choice) ||
      Object.keys(answer.probabilities).length !== labels.length ||
      labels.some(label => !Object.hasOwn(answer.probabilities, label))) throw new DecisionFailure('invalid-response')
    const values = Object.values(answer.probabilities)
    const selected = answer.probabilities[answer.choice]
    const maximum = Math.max(...values)
    const confidence = (maximum - 1 / labels.length) / (1 - 1 / labels.length)
    if (selected === undefined || selected !== maximum || Math.abs(values.reduce((sum, value) => sum + value, 0) - 1) > 1e-6 ||
      Math.abs(confidence - answer.confidence) > 1e-6) throw new DecisionFailure('invalid-response')
  }
  // 响应键、有限选项与概率已逐项匹配原请求，保留调用者的字面量选项类型。
  const answers = parsed.answers as DecisionAnswers<Q>
  return { model: parsed.model, answers, usage: { inputTokens: parsed.usage.input_tokens, outputTokens: parsed.usage.output_tokens } }
}
