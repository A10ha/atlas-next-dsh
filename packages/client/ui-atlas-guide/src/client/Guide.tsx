/** 使用指引复用应用导航与设置壳，不执行配置或就绪探测。 @module */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { topics, type GuideTarget } from './topics.ts'
import css from './Guide.module.css'

/** 只导航到明确的产品页面。 */
export interface GuideInjected {
  /** 前往主题对应的页面。
   * @param target 已注册的设置或主页面。
   */
  open(this: void, target: GuideTarget): void
  stockHost?: boolean
}
type Copy = PropsLocale<'atlas.guide'>
type Actions = InjectFace<GuideInjected>

/** 设置中的指引在前往主功能页面时释放模态层。
 * @param props 框架页面属性、本地化与只读导航操作。
 * @returns 基础步骤、按功能配置要求及验证方法。
 */
export function GuidePage(props: PropsRuntime<'settings.section'> & Copy & Actions) {
  const { t } = props
  const navigate = (target: GuideTarget): void => {
    if (target.kind === 'panel') props.close()
    props.open(target)
  }
  return <section className={css.settings} aria-label={t('title')}>
    <div className={css.content}>
      <header className={css.header}><h2>{t('title')}</h2><p>{t('description')}</p></header>
      <section aria-label={t('quickStart')} className={css.start}>
        <h3>{t('quickStart')}</h3>
        <ol>{(['model', 'workspace', 'memory'] as const).map(step => <li key={step}>
          <h4>{t(`step.${step}`)}</h4><p>{t(`step.${step}.body`)}</p>
        </li>)}</ol>
      </section>
      <section aria-label={t('requirements')} className={css.requirements}>
        <h3>{t('requirements')}</h3><p className={css.hint}>{t('intro')}</p>
        {topics.map((topic) => {
          const topicId = props.stockHost && 'stockCopy' in topic ? topic.stockCopy : topic.id
          return <details key={topic.id} className={css.topic} open={topic.id === 'chat'}>
            <summary><span className={css.summary}><span>{t(`${topicId}.title`)}</span><span className={css.badge}>{t(`level.${topic.level}`)}</span></span>
              <span className={css.path}>{t(`${topicId}.path`)}</span></summary>
            <div className={css.body}><p>{t(`${topicId}.body`)}</p>
              <div className={css.verification}><h4>{t('verify')}</h4><p>{t(`${topicId}.verify`)}</p></div>
              {(!props.stockHost || topic.target.kind === 'panel') && <Button size="sm" variant="outline" aria-label={t('openTopic', { topic: t(`${topicId}.title`) })}
                onClick={() => { navigate(topic.target) }}>{t('open')}</Button>}
            </div>
          </details>
        })}
      </section>
      <section className={css.privacy}><h3>{t('privacy')}</h3><p>{t('privacyBody')}</p></section>
    </div>
  </section>
}
