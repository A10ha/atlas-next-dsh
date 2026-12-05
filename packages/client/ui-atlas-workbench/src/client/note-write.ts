/** 两种素材编辑器用同一规则核对已提交但响应未知的写入。 @module */
import type { AtlasNote, NoteWrite } from '@deepseek-ai/dsh-atlas-workbench/types'

/** 核对版本和用户提交字段，不把其他编辑器的新版本当作本次成功。
 * @param note 权威读回的素材。
 * @param request 冻结的写入请求。
 * @returns 是否确认该请求已经提交。
 */
export function matchesSavedNote(note: AtlasNote, request: NoteWrite): boolean {
  return note.version === (request.ifVersion ?? 0) + 1 && note.title === request.title && note.text === request.text &&
    note.color === request.color && note.pinned === request.pinned &&
    note.assets.length === request.assets.length && note.assets.every((asset, index) => asset === request.assets[index])
}
