/** 原生文件写入效果协议，以及真实工具执行前的相同绑定复核。 @module */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type { ToolEffects, ToolExecution } from '@deepseek-ai/dsh-tools'
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import type { JsonSchemaNode } from '@deepseek-ai/dsh-tools'
import { sessionResolveOptions } from './session-cwd.ts'

/** 只承诺 workspace-write 内、无任何扩权参数的单文件原生修改。 */
export type FsToolEffectsData = {
  version: 1
  operation: 'write' | 'edit'
  path: string
  cwd: string
  policy: { mode: 'workspace-write'; workspaceRoot: string; additionalWritableRoots: string[] }
}
const schema: JsonSchemaNode = { type: 'object', additionalProperties: false,
  properties: { version: { const: 1 }, operation: { type: 'string', enum: ['write', 'edit'] },
    path: { type: 'string' }, cwd: { type: 'string' },
    policy: { type: 'object', additionalProperties: false, properties: { mode: { const: 'workspace-write' },
      workspaceRoot: { type: 'string' }, additionalWritableRoots: { type: 'array', items: { type: 'string' } } },
    required: ['mode', 'workspaceRoot', 'additionalWritableRoots'] } },
  required: ['version', 'operation', 'path', 'cwd', 'policy'] }
/**
 * 解析通用 Host 效果中的原生文件协议，拒绝未知附加字段。
 * @param effects pipeline 捕获并冻结的声明。
 * @returns 完整文件绑定，或未覆盖/无效时为空。
 */
export function fsToolEffectsData(effects: { readonly kind: string; readonly data: unknown } | undefined): FsToolEffectsData | undefined {
  if (effects?.kind !== 'native-fs' || Object.keys(effects).some(key => key !== 'kind' && key !== 'data') ||
    validateJsonSchemaValue(schema, effects.data, '').length > 0) return undefined
  const data = effects.data as FsToolEffectsData
  return data.path.trim() === '' || data.cwd.trim() === '' || data.policy.workspaceRoot.trim() === '' ? undefined : data
}
/**
 * 解析实际 provider、目录、当前原生策略与文件目标，不做任何扩权或文件修改。
 * @param ctx 原生文件和策略能力。
 * @param args 实际已验证的单文件参数。
 * @param exec 本次调用身份与取消信号。
 * @param operation 实际工具的修改操作。
 * @returns 可约束的效果；目录外、非限制后端、扩权或缺少所属 Agent 时为空。
 */
export async function captureFsToolEffects(ctx: Context,
  args: { file_path: string; sandbox_permissions?: string; justification?: string }, exec: ToolExecution,
  operation: 'write' | 'edit'): Promise<ToolEffects | undefined> {
  if (args.file_path.trim() === '' || exec.agent === undefined || exec.parent !== undefined || ctx.fs.sandboxMode === undefined ||
    args.sandbox_permissions !== undefined || args.justification !== undefined) return undefined
  const policy = ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session })
  if (policy?.mode !== 'workspace-write') return undefined
  const options = await sessionResolveOptions(ctx, exec)
  if (options.cwd === undefined) return undefined
  const target = await ctx.fs.resolve(args.file_path, options)
  const root = await ctx.fs.resolve(policy.workspaceRoot, { signal: exec.signal })
  if (!ctx.fs.contains(root, target)) return undefined
  return { kind: 'native-fs', data: { version: 1, operation, path: ctx.fs.processPath(target), cwd: options.cwd,
    policy: { mode: 'workspace-write', workspaceRoot: policy.workspaceRoot,
      additionalWritableRoots: [...policy.additionalWritableRoots ?? []] } } }
}
