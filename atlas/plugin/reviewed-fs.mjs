import { FsError } from '@deepseek-ai/dsh-fs'
import * as native from '@deepseek-ai/dsh-tool-fs'
import { applyWriteTool } from '../../packages/fs/tool-fs/src/write.ts'
import { applyEditTool } from '../../packages/fs/tool-fs/src/edit.ts'
import { FsSandboxController } from '../../packages/fs/tool-fs/src/sandbox.ts'

export { Config, inject } from '@deepseek-ai/dsh-tool-fs'
export { fsToolEffectsData } from '../../packages/fs/tool-fs/src/effects.ts'
export const name = 'atlas-reviewed-fs'

/** 使用宿主的读取和补丁工具，并为两项单文件操作绑定执行前复核。 */
export async function apply(ctx, config) {
  await ctx.plugin(native, { ...config, write: false, edit: false })
  const sandbox = new class extends FsSandboxController {
    async assertEffects(args, exec, operation, actual) {
      await super.assertEffects(args, exec, operation, actual)
      if (exec.effects === undefined) return
      exec.signal.throwIfAborted()
      const denial = ctx.tools.checkGuards(exec)
      if (denial !== undefined) throw new FsError(denial.reason, 'FS_PERMISSION_DENIED')
    }
  }(ctx)
  if (config.write) applyWriteTool(ctx, sandbox)
  if (config.edit) applyEditTool(ctx, sandbox)
}
