/** 向量设置的原生 Remote 读写、凭据写入和生命周期。 @module */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { MemoryEmbeddingConfigureRequest, MemoryEmbeddingStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryLocaleKey } from './locales.ts'

/** 页面共享状态；凭据值只在提交参数中短暂存在。 */
export interface EmbeddingView {
  status: MemoryEmbeddingStatus | null
  credentialConfigured: boolean | null
  busy: boolean
  testing: boolean
  failed: boolean
  notice: { id: number; key: MemoryLocaleKey } | null
}

/** 一个插件实例持有一份状态，迟到读取不覆盖已完成写入。 */
export class EmbeddingSettings {
  /** 通过框架注入的 hook 读取。 */
  readonly store = createSnapshotStore<EmbeddingView>({
    status: null, credentialConfigured: null, busy: false, testing: false, failed: false, notice: null,
  })
  private generation = 0
  private disposed = false
  private noticeId = 0
  constructor(private readonly remote: {
    atlasMemory: Pick<ClientRemote['atlasMemory'], 'embeddingStatus' | 'configureEmbedding' | 'testEmbedding' | 'cancelEmbedding'>
    credentials: Pick<ClientRemote['credentials'], 'describe' | 'set'>
  }) {}
  /** 读取配置和脱敏凭据状态，不访问模型端点。 @returns 读取结束。 */
  async read(): Promise<void> {
    const generation = ++this.generation
    try {
      const response = await this.remote.atlasMemory.embeddingStatus()
      if (!response.ok) throw response.error
      const ref = response.value.value.credentialRef
      const credential = ref === '' ? null : await this.remote.credentials.describe([ref])
      if (this.disposed || generation !== this.generation) return
      this.store.set({ ...this.store.getSnapshot(), status: response.value, failed: false,
        credentialConfigured: credential?.ok === true ? credential.value[ref]?.configured ?? false : null })
    } catch (_error) {
      if (!this.disposed && generation === this.generation) this.store.set({ ...this.store.getSnapshot(), failed: true })
    }
  }
  private finish(): void {
    if (!this.disposed) this.store.set({ ...this.store.getSnapshot(), busy: false, testing: false })
  }
  private notify(key: MemoryLocaleKey): void {
    if (!this.disposed) this.store.set({ ...this.store.getSnapshot(), notice: { id: ++this.noticeId, key } })
  }
  /** 保存设置；先保存独立凭据，配置失败时报告已完成的凭据写入。
   * @param request 配置及观察修订。
   * @param secret 可选的新密钥。
   * @returns 已确认配置，否则为 null。
   */
  async save(request: MemoryEmbeddingConfigureRequest, secret: string): Promise<MemoryEmbeddingStatus | null> {
    if (this.store.getSnapshot().busy || this.disposed) return null
    this.generation++
    this.store.set({ ...this.store.getSnapshot(), busy: true })
    let stored = false
    try {
      if (secret !== '') {
        const credential = await this.remote.credentials.set(request.value.credentialRef, secret)
        if (!credential.ok) throw credential.error
        stored = true
      }
      const result = await this.remote.atlasMemory.configureEmbedding(request)
      if (!result.ok) throw result.error
      this.notify('embedding.saved')
      await this.read()
      return result.value
    } catch (_error) {
      this.notify(stored ? 'embedding.partialSave' : 'embedding.saveFailed')
      await this.read()
      return null
    } finally {
      this.finish()
    }
  }
  /** 测试当前已保存连接，正文由 Host 固定；取消不报告成功或失败。 @returns 测试及状态读回结束。 */
  async test(): Promise<void> {
    if (this.store.getSnapshot().busy || this.disposed) return
    this.generation++
    this.store.set({ ...this.store.getSnapshot(), busy: true, testing: true, notice: null })
    try {
      const response = await this.remote.atlasMemory.testEmbedding()
      if (!response.ok) throw response.error
      if (response.value.error !== 'cancelled') this.notify(response.value.error === null ? 'embedding.testPassed' : 'embedding.testFailed')
    } catch (_error) { this.notify('embedding.testFailed') }
    finally {
      await this.read()
      this.finish()
    }
  }
  /** 取消 Host 的当前向量请求。 @returns 取消请求结束。 */
  async cancel(): Promise<void> {
    try {
      const result = await this.remote.atlasMemory.cancelEmbedding()
      if (!result.ok) throw result.error
    } catch (_error) { this.notify('embedding.cancelFailed') }
  }
  /** 清除当前提示。 */
  dismiss(): void { this.store.set({ ...this.store.getSnapshot(), notice: null }) }
  /** 忽略释放后的读取和写入反馈。 */
  dispose(): void { this.disposed = true; this.generation++ }
}
