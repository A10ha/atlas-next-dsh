/** 通过浏览器输入事件修改富文本，等待编辑器观察 DOM 变化。 */
import { act, fireEvent } from '@testing-library/react'

export async function editRichText(element: HTMLElement, text: string): Promise<void> {
  await act(async () => {
    element.replaceChildren(document.createTextNode(text))
    fireEvent.input(element, { inputType: 'insertText', data: text })
  })
}
