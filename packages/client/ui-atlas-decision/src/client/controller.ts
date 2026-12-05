/** 共享连接与会话审核的权威读回；不提交原生权限切换。 @module */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { DecisionId, DecisionSettings, DecisionStatus, DecisionSettingsField } from '@deepseek-ai/dsh-atlas-decision/types'
import type { ApprovalSelection, ApprovalStatus } from '@deepseek-ai/dsh-atlas-approval/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** 临时操作反馈由全局插槽呈现。 */
export interface DecisionNotice { id: number; key: 'saved' | 'saveFailed' | 'testPassed' | 'testFailed' | 'cancelFailed'; success: boolean }
/** 读失败保留已观察状态与草稿，不把未读状态视为关闭。 */
export interface ConnectionView {
  status: DecisionStatus | null
  draft: DecisionSettings | null
  revision: number | null
  validation: DecisionSettingsField | null
  reading: boolean
  busy: boolean
  testing: DecisionId | null
  failed: boolean
  notice: DecisionNotice | null
}
/** 连接设置不保存或读取密钥值。 */
export class DecisionController {
  /** 插件持有的稳定状态源。 */
  readonly store = createSnapshotStore<ConnectionView>({ status: null, draft: null, revision: null,
    validation: null, reading: false, busy: false, testing: null, failed: false, notice: null })
  private generation = 0
  private disposed = false
  private closed(): boolean { return this.disposed }
  private noticeId = 0
  constructor(private readonly remote: Pick<ClientRemote['atlasDecision'], 'status' | 'configure' | 'testConnection' | 'cancel'>) {}
  private set(value: Partial<ConnectionView>): void { if (!this.disposed) this.store.set({ ...this.store.getSnapshot(), ...value }) }
  private notice(key: DecisionNotice['key'], success: boolean): void { this.set({ notice: { id: ++this.noticeId, key, success } }) }
  /** 读取状态时保留待保存草稿。 @returns 读取结束。 */
  async read(): Promise<void> {
    if (this.disposed || this.store.getSnapshot().busy) return
    const generation = ++this.generation
    this.set({ reading: true })
    try {
      const result = await this.remote.status()
      if (generation !== this.generation || this.closed()) return
      const view = this.store.getSnapshot()
      this.set(result.ok ? { status: result.value, reading: false, failed: false,
        ...(view.draft === null ? { draft: result.value.value, revision: result.value.revision } : {}) } : { reading: false, failed: true })
    } catch (_error) { if (generation === this.generation) this.set({ reading: false, failed: true }) }
  }
  /** 更新本地草稿，不产生网络调用。
   * @param draft 完整连接草稿。
   */
  change(draft: DecisionSettings): void { if (!this.store.getSnapshot().busy) this.set({ draft, validation: null }) }
  /** 用户明确丢弃草稿并采用最新已读值。 */
  reload(): void {
    const status = this.store.getSnapshot().status
    if (status !== null) this.set({ draft: status.value, revision: status.revision, validation: null })
  }
  /** 以已观察修订保存；结果不明时只读回，不自动重试。 @returns 保存处理结束。 */
  async save(): Promise<void> {
    const { status, draft, revision, busy } = this.store.getSnapshot()
    if (this.disposed || busy || status === null || draft === null || revision === null ||
      !status.writable || revision !== status.revision) return
    ++this.generation; this.set({ busy: true, reading: false })
    let saved: DecisionStatus | null = null
    let validation: DecisionSettingsField | null = null
    try {
      const result = await this.remote.configure({ value: draft, revision })
      if (result.ok) saved = result.value
      else if (result.error.code === 'atlas-decision/settings-invalid') validation = result.error.details.field
    }
    catch (_error) { /* 响应丢失后保留草稿并尝试权威读回。 */ }
    if (this.closed()) return
    if (saved === null) {
      try { const result = await this.remote.status(); if (result.ok) saved = result.value }
      catch (_error) { /* 未知结果保留错误，用户可再次读取。 */ }
    }
    if (this.closed()) return
    const confirmed = saved !== null && JSON.stringify(saved.value) === JSON.stringify(draft)
    this.set({ busy: false, validation, ...(saved === null ? { failed: true } : { status: saved, failed: false }),
      ...(saved !== null && confirmed ? { draft: saved.value, revision: saved.revision } : {}) })
    if (validation === null) this.notice(confirmed ? 'saved' : 'saveFailed', confirmed)
    else this.set({ notice: null })
  }
  /** 仅向保存的连接发送固定样例，不发送用户知识或命令。 @returns 测试结束。 */
  async test(): Promise<void> {
    const view = this.store.getSnapshot()
    if (this.disposed || view.busy || view.failed || view.status === null ||
      JSON.stringify(view.draft) !== JSON.stringify(view.status.value)) return
    const id = randomUUID() as DecisionId
    ++this.generation; this.set({ busy: true, testing: id, reading: false, notice: null })
    let success = false
    try {
      const result = await this.remote.testConnection({ id })
      if (this.closed()) return
      if (result.ok && result.value.error === 'cancelled') {
        this.set({ busy: false, testing: null })
        await this.read()
        return
      }
      if (result.ok) { this.set({ status: result.value }); success = result.value.error === null && result.value.checkedAt !== null }
    } catch (_error) { /* 不推断远端测试结果，保留已知状态。 */ }
    if (this.closed()) return
    this.set({ busy: false, testing: null }); this.notice(success ? 'testPassed' : 'testFailed', success)
  }
  /** 只取消本界面发起的连接测试。 @returns 取消请求结束。 */
  async cancel(): Promise<void> {
    const id = this.store.getSnapshot().testing
    if (id === null) return
    try {
      const result = await this.remote.cancel({ id })
      if (this.store.getSnapshot().testing === id && (!result.ok || !result.value)) this.notice('cancelFailed', false)
    } catch (_error) {
      if (this.store.getSnapshot().testing === id) this.notice('cancelFailed', false)
    }
  }
  /** 清除已展示的临时消息。 */
  dismiss(): void { this.set({ notice: null }) }
  /** 卸载后不发布迟到结果，并取消本界面测试。 */
  dispose(): void {
    const id = this.store.getSnapshot().testing
    this.disposed = true; this.generation++
    if (id !== null) void this.remote.cancel({ id }).catch((_error: unknown) => { /* 生命周期结束，无视图接收取消结果。 */ })
  }
}

/** 会话审核设置始终绑定打开时的确切会话。 */
export interface ApprovalView {
  sessionId: SessionId | null
  status: ApprovalStatus | null
  busy: boolean
  failed: boolean
  notice: DecisionNotice | null
}
/** 审核只写 /atlas-review；命令匹配后仍核对实际状态。 */
export class ApprovalController {
  /** 菜单关闭后，操作反馈仍由全局插槽持有。 */
  readonly store = createSnapshotStore<ApprovalView>({ sessionId: null, status: null,
    busy: false, failed: false, notice: null })
  private generation = 0
  private disposed = false
  private closed(): boolean { return this.disposed }
  private noticeId = 0
  constructor(private readonly remote: Pick<ClientRemote['atlasApproval'], 'status'>,
    private readonly command: (sessionId: SessionId, line: string) => Promise<boolean>) {}
  private set(value: Partial<ApprovalView>): void { if (!this.disposed) this.store.set({ ...this.store.getSnapshot(), ...value }) }
  /** 打开指定会话并读取实际模式，不默认授予工具。
   * @param sessionId 原生会话身份。
   * @returns 读取结束。
   */
  async open(sessionId: SessionId): Promise<void> {
    if (this.disposed || this.store.getSnapshot().busy) return
    this.set({ sessionId, status: null, failed: false }); await this.read()
  }
  /** 读取当前会话实际生效的选择。 @returns 状态读取结束。 */
  async read(): Promise<void> {
    const sessionId = this.store.getSnapshot().sessionId
    if (this.disposed || sessionId === null || this.store.getSnapshot().busy) return
    const generation = ++this.generation
    this.set({ busy: true })
    try {
      const result = await this.remote.status({ sessionId })
      if (this.closed() || generation !== this.generation) return
      this.set(result.ok ? { status: result.value, busy: false, failed: false } : { busy: false, failed: true })
    } catch (_error) { if (generation === this.generation) this.set({ busy: false, failed: true }) }
  }
  /** 提交一次选择并读回确认；失败不自动重发。
   * @param sessionId 用户操作所属的确切会话。
   * @param selection 本次勾选后的模式与工具。
   * @returns 保存处理结束。
   */
  async save(sessionId: SessionId, selection: ApprovalSelection): Promise<void> {
    const view = this.store.getSnapshot()
    if (this.disposed || sessionId !== view.sessionId || view.status === null || view.busy || view.failed) return
    ++this.generation; this.set({ busy: true })
    let matched = false
    let status: ApprovalStatus | null = null
    try { matched = await this.command(sessionId, `/atlas-review ${JSON.stringify(selection)}`) }
    catch (_error) { /* 命令结果不明时必须读回，不重放授权。 */ }
    try { const result = await this.remote.status({ sessionId }); if (result.ok) status = result.value }
    catch (_error) { /* 未读状态不能确认为已启用。 */ }
    if (this.closed()) return
    const confirmed = matched && status !== null && status.mode === selection.mode &&
      status.tools.length === selection.tools.length && selection.tools.every(tool => status.tools.includes(tool))
    this.set({ busy: false, ...(status === null ? { failed: true } : { status, failed: false }),
      notice: { id: ++this.noticeId, key: confirmed ? 'saved' : 'saveFailed', success: confirmed } })
  }
  /** 清除临时操作结果。 */
  dismiss(): void { this.set({ notice: null }) }
  /** 取消生命周期内读回；不更改用户已保存的审核模式。 */
  dispose(): void { this.disposed = true; this.generation++ }
}
