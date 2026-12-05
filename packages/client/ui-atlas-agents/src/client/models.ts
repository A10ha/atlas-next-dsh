/**
 * 原生模型目录的 React 无关镜像。
 * @module
 */
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'

/** 模型值保持供应商/模型的精确路由。 */
export interface ModelChoices { items: { value: string; label: string }[]; default: string; partial: boolean }
/** 模型状态由注册闭包持有，异步读取不会覆盖新连接。 */
export class Models {
  private value: ModelChoices = { items: [], default: '', partial: false }
  private generation = 0
  private closed = false
  private readonly listeners = new Set<() => void>()
  /** 供框架生成模型选择 Hook 的稳定源。 */
  readonly source: HostObservable<ModelChoices> = {
    getSnapshot: () => this.value,
    subscribe: (listener) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } },
  }
  constructor(private readonly remote: ClientRemote['session']) {}
  /**
 * 读取当前模型，失败保留原目录并标记不完整。
 * @returns 本次读取结束。
 */
  async load(): Promise<void> {
    const generation = ++this.generation
    const isCurrent = () => !this.closed && generation === this.generation
    let result: Awaited<ReturnType<ClientRemote['session']['modelCatalog']>>
    try { result = await this.remote.modelCatalog() }
    catch (_error) {
      if (isCurrent()) {
        this.value = { ...this.value, partial: true }
        for (const listener of this.listeners) listener()
      }
      return
    }
    if (!isCurrent()) return
    this.value = result.ok ? { items: result.value.groups.flatMap(group => group.models.map(model => ({ value: JSON.stringify([group.id, model.id]), label: `${group.name} / ${model.name}` }))),
      default: JSON.stringify([result.value.default.provider, result.value.default.model]),
      partial: result.value.failures.length > 0 } : { ...this.value, partial: true }
    if (!this.value.items.some(item => item.value === this.value.default)) this.value = { ...this.value, default: this.value.items[0]?.value ?? '' }
    for (const listener of this.listeners) listener()
  }
  /** 释放订阅并忽略迟到结果。 */
  dispose(): void { this.closed = true; this.generation++; this.listeners.clear() }
}
