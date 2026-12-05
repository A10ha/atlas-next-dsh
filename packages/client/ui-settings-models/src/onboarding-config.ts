/** Public page-bootstrap options shared by the Host and Client halves. */

import z from '@deepseek-ai/schemastery'

/** Onboarding options after schema defaults are applied. */
export interface Config {
  /** Offer the browser API-key step when no native shell owns credential onboarding. */
  credentialOnboarding: boolean
  /** 是否显示上游产品欢迎须知。 */
  welcomeNotice: boolean
  /** 供应商的展示排序与首次设置行为；默认保留上游体验。 */
  providerPresentation: 'default' | 'neutral'
}

/** Validate Host configuration and its public page-bootstrap payload. */
export const Config: z<Partial<Config>, Config> = z.object({
  credentialOnboarding: z.boolean().default(true),
  welcomeNotice: z.boolean().default(true),
  providerPresentation: z.union(['default', 'neutral']).default('default'),
})

/** Page-global key carrying only the public onboarding options. */
export const ONBOARDING_CONFIG_GLOBAL = '__DSH_MODELS_ONBOARDING__'
