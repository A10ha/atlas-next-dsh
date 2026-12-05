/** 做法正文复用只读 Markdown，原文继续由来源和编辑器呈现。 @module */
import { useMemo } from 'react'
import { MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'

/** 呈现原有步骤、强调和代码，不生成或改写做法。
 * @param props 已保存正文与当前语言。
 * @returns 可选择和复制的做法正文。
 */
export function PracticeText({ text, t }: { text: string; t: TranslateNS<'atlas.memory'> }) {
  const labels = useMemo(() => ({ code: { copyLabel: t('practice.copy'), copiedLabel: t('practice.copied'),
    toolbarLabels: { codeLabel: t('practice.code'), wrapLabel: t('practice.wrap'), unwrapLabel: t('practice.unwrap') } },
  footnotes: t('practice.footnotes') }), [t])
  return <MarkdownText text={text} labels={labels} omitHtml />
}
