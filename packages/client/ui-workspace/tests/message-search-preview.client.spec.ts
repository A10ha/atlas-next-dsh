/** 摘要保留可读内容与关键词，技术明细留在原始会话。 */
import { expect, it } from 'vitest'
import { messageSearchPreviewText } from '../src/client/message-search-preview.ts'

it('链接、图片、强调和列表只保留可读内容', () => {
  expect(messageSearchPreviewText('## 回复\n\n**原图**已发回，查看[设计文件](notes/design.md)。\n- ![野猪图片](image.png)\n> `已完成`', '原图'))
    .toBe('回复 原图已发回，查看设计文件。 野猪图片 已完成')
})

it('隐藏真实回复中的长路径、完整及缩写哈希，保留文件名', () => {
  const text = '原图已发回。路径：`/Users/fixture/Documents/workspace/wild-boars.jpg` SHA-256 `390537776d124aea921fd0584bb3be66d5350ce5db61bf365292c82f97d70ed1`，与附件 `39053777…70ed1234` 一致。'
  const preview = messageSearchPreviewText(text, '原图')
  expect(preview).toContain('原图已发回')
  expect(preview).toContain('wild-boars.jpg')
  expect(preview).not.toMatch(/Users|Documents|workspace|39053777|SHA-256|`/u)
  expect(messageSearchPreviewText('原图 SHA-256 `39053777…70ed1` 已核对', '原图')).toBe('原图 … 已核对')
})

it('Windows、UNC、file URI 和相对路径缩成文件名', () => {
  expect(messageSearchPreviewText('文件：C:\\Users\\bob\\Desktop\\设计.pdf，\\\\server\\share\\图片.png；file:///Users/fixture/note.md 和 notes/archive/原图.jpg', '原图'))
    .toBe('文件：设计.pdf，图片.png；note.md 和 原图.jpg')
})

it('折叠后的 Markdown 和截断链接不暴露标记或目标', () => {
  const preview = messageSearchPreviewText('关于原图 ## 拍摄信息 - **主体**：野猪 ![原图](/Users/fixture/attachments/a-very-long-destination', '原图')
  expect(preview).not.toMatch(/\*|##|!\[|\]\(|\/Users|attachments/u)
  expect(preview).toContain('原图')
})

it('长内容围绕中文关键词截取，并保持 Unicode 字符完整', () => {
  const preview = messageSearchPreviewText('前文'.repeat(70) + '🌲原图已发送' + '后文'.repeat(70), '原图')
  expect(preview).toContain('🌲原图已发送')
  expect(preview.startsWith('…')).toBe(true)
  expect(preview.endsWith('…')).toBe(true)
  expect(Array.from(preview)).toHaveLength(82)
  expect(preview).not.toContain('\ufffd')
})

it('保留普通数字与短文件名，纯技术内容可由消息类型兜底', () => {
  expect(messageSearchPreviewText('1706 × 1279，706 KB，2026-11-03，design_v2.md', ''))
    .toBe('1706 × 1279，706 KB，2026-11-03，design_v2.md')
  expect(messageSearchPreviewText('`/tmp/390537776d124aea921fd0584bb3be66d.jpg`', '')).toBe('')
  expect(messageSearchPreviewText('参考 https://example.invalid/path/to/document?long=value', '参考'))
    .toBe('参考 example.invalid')
})
