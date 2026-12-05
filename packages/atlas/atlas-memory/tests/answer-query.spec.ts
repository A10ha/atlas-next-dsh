/** 检验同主题换问法与无依据属性，包括中英文词界及跨子句的位置。 */
import { describe, expect, it } from 'vitest'
import { answerQuerySupport } from '../src/answer-query.ts'
import { reviewedAnswerPoints } from '../src/answer-learning.ts'

describe('automatic answer evidence', () => {
  it.each([
    ['fact', '绿檐馆固定每周六清洁。', '绿檐馆哪天清洁？', '绿檐馆清洁多久？'],
    ['fact', '纸盏库的协议留存三年。', '纸盏库的协议留存多久？', '纸盏库的协议在哪留存？'],
    ['profile', '我以后希望会议邀请附上座位号。', '会议邀请要附上什么？', '会议邀请要附上谁的座位号？'],
    ['profile', '今后我想看带页码的讲义。', '我的讲义要带什么？', '讲义要带什么颜色的页码？'],
    ['profile', '我偏好使用空方框标注边注。', '我的边注用什么标注？', '我的边注用什么字体标注？'],
    ['profile', '我一直习惯用公升记录水量。', '我用什么记录水量？', '我记录的水量是多少？'],
    ['fact', '栗库须留存订单三年。', '栗库的订单得保存多久？', '栗库留存多少张订单？'],
    ['fact', '苇桥库的凭据保留七年。', '我上次说苇桥库凭据要保留多久来着？', '我上次说谁签发苇桥库的凭据？'],
    ['fact', 'Elm Shed keeps slips for two months.', 'How long does Elm Shed keep slips?', 'Who keeps slips for Elm Shed?'],
    ['fact', 'The cleaning day at Elm Shed is Monday.', 'Which day is the cleaning at Elm Shed?', 'Where is the cleaning at Elm Shed?'],
    ['profile', '我喜欢把页码放在左侧。', '我把页码放在哪里？', '谁给我的页码排版？'],
    ['profile', 'I prefer labels below each drawing.', 'Where do I prefer labels?', 'Who places my labels?'],
  ] as const)('answers a supported question and abstains on the adjacent attribute: %s %s', (kind, text, yes, no) => {
    expect(answerQuerySupport(yes)({ kind, text })).toBe(true)
    expect(answerQuerySupport(no)({ kind, text })).toBe(false)
  })
  it('withholds a preference misclassified as a fact by both passes', () => {
    const point = { text: 'The curator prefers gray tabs.', kind: 'fact' }
    expect(reviewedAnswerPoints('{"approved":[{"index":0,"kind":"fact"}]}', [point]).size).toBe(0)
  })
})
