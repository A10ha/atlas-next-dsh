/**
 * 官方平台标识保留原始图片与配色。
 * @module
 */
import type { ChannelPlatform } from '@deepseek-ai/dsh-atlas-channels/types'
import weixin from './assets/wechat.png'
import qq from './assets/qq.png'
import wecom from './assets/wecom.png'
import css from './Panel.module.css'

/**
 * 显示平台原图；相邻名称提供可访问文字。
 * @param props 平台身份。
 * @returns 装饰性品牌标识。
 */
export function PlatformLogo({ platform }: { readonly platform: ChannelPlatform }) {
  return <span className={css.brandTile}><img src={platform === 'weixin_oc' ? weixin : platform === 'wecom_ai_bot' ? wecom : qq} alt="" width="24" height="24" /></span>
}
