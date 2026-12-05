/** 技能目录失效通知供 Host 和客户端共用，不引入 Host 服务声明。 @module */
import type {} from '@deepseek-ai/cordis'

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * 技能提供方、运行时贡献、目录或限制发生变化；消费方按自己的选项重新读取。
     * 通知不按作用域过滤，监听失败不能撤销已提交变更。
     * @mode emit
     */
    'skills/change'(): void
  }
}
