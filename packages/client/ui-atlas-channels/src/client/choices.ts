/**
 * Bot 使用原生模型、智能体及权限目录，不维护第二套配置。
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'

/** 可读目录项及其是否可选。 */
export interface BotChoice {
  readonly value: string
  readonly label: string
  readonly name?: string
  readonly disabled?: boolean
}
/** 表单使用的原生目录快照。 */
export interface BotChoices {
  readonly status: 'loading' | 'ready' | 'error'
  readonly models: readonly { readonly provider: string; readonly model: string; readonly label: string }[]
  readonly presets: readonly BotChoice[]
  readonly permissions: readonly BotChoice[]
}
/** 读取目录并阻止换 Host 后的迟到响应写入。 */
export class BotChoiceSource {
  private value: BotChoices = { status: 'loading', models: [], presets: [], permissions: [] }
  private readonly listeners = new Set<() => void>()
  private generation = 0
  private disposed = false
  /** 由框架生成的选择器消费。 */
  readonly source: HostObservable<BotChoices> = {
    getSnapshot: () => this.value,
    subscribe: (listener) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } },
  }
  constructor(private readonly remote: Pick<ClientRemote, 'session' | 'agentPresets' | 'permissionPresets'>) {}
  private set(value: BotChoices): void {
    if (this.disposed) return
    this.value = value
    for (const listener of this.listeners) listener()
  }
  /**
   * 重新读取全部目录；失败保留既有可读值。
   * @returns 目录读取结算。
   */
  async load(): Promise<void> {
    if (this.disposed) return
    const generation = ++this.generation
    this.set({ ...this.value, status: 'loading' })
    try {
      const [models, presets, permissions] = await Promise.all([
        this.remote.session.modelCatalog(), this.remote.agentPresets.list(), this.remote.permissionPresets.catalog(),
      ])
      if (generation !== this.generation) return
      if (!models.ok || !presets.ok || !permissions.ok) { this.set({ ...this.value, status: 'error' }); return }
      this.set({ status: models.value.failures.length > 0 ? 'error' : 'ready',
        models: models.value.groups.flatMap(group => group.models.map(model => ({
          provider: group.id, model: model.id, label: `${group.name} / ${model.name}`,
        }))),
        presets: presets.value.presets.map(preset => ({
          value: preset.id, label: preset.name ?? preset.id, disabled: preset.broken !== undefined,
          ...preset.name === undefined ? {} : { name: preset.name },
        })),
        permissions: permissions.value.options.map(option => ({ value: option.value, label: option.name, name: option.name })),
      })
    } catch (_error) {
      if (generation === this.generation) this.set({ ...this.value, status: 'error' })
    }
  }
  /** 清理旧 Host 的选择，重新加载。 */
  reset(): void { this.generation++; this.set({ status: 'loading', models: [], presets: [], permissions: [] }); void this.load() }
  /** 停止接收迟到目录并释放监听。 */
  dispose(): void { this.disposed = true; this.generation++; this.listeners.clear() }
}
