import { defineTool as defineNativeTool } from '@deepseek-ai/dsh-tools'

export const fileReviewEffects = Symbol('atlas.fileReviewEffects')

/** 将本包的效果捕获留在注册定义内，模型只看到原版工具 schema。 */
export function defineTool(options) {
  const tool = defineNativeTool(options)
  return { ...tool, [fileReviewEffects]: options.effects }
}
