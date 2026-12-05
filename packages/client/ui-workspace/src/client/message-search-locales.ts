/** 聊天记录搜索文案由本功能统一维护。 */
export const messageSearchZh = {
  title: '搜索聊天记录', close: '关闭', placeholder: '搜索聊天内容', clear: '清空条件', findSessions: '查找会话名称',
  scope: '搜索范围', all: '全部会话', current: '当前会话', selected: '指定会话',
  kind: '消息类型', 'kind.all': '全部类型', 'kind.text': '文本', 'kind.image': '图片', 'kind.file': '文件', 'kind.link': '链接',
  role: '发送方', 'role.all': '全部发送方', 'role.user': '用户', 'role.assistant': '助手',
  period: '时间', 'period.all': '不限时间', 'period.7': '近 7 天', 'period.30': '近 30 天', 'period.custom': '自定义时间',
  from: '开始日期', to: '结束日期', empty: '没有找到相关记录', hint: '试试其他关键词或筛选条件',
  'error.query': '暂时无法搜索，请重试', 'error.stale': '聊天记录已更新，请刷新搜索结果', 'error.date': '请检查开始和结束日期',
  retry: '重试', refresh: '刷新结果', more: '加载更多', shown: '已显示 {count} 条', open: '打开消息',
  untitled: '未命名会话', image: '[图片]', file: '[文件]', bot: 'Bot', 'error.open': '无法打开消息，请重试',
}
/** 搜索文案的受控键集合。 */
export type MessageSearchKey = keyof typeof messageSearchZh
/** 英文搜索文案，其他语言可沿用默认回退。 */
export const messageSearchEn: Record<MessageSearchKey, string> = {
  title: 'Search chat history', close: 'Close', placeholder: 'Search message content', clear: 'Reset filters', findSessions: 'Find conversation names',
  scope: 'Search scope', all: 'All conversations', current: 'Current conversation', selected: 'Selected conversations',
  kind: 'Message type', 'kind.all': 'All types', 'kind.text': 'Text', 'kind.image': 'Images', 'kind.file': 'Files', 'kind.link': 'Links',
  role: 'Sender', 'role.all': 'All senders', 'role.user': 'User', 'role.assistant': 'Assistant',
  period: 'Time', 'period.all': 'Any time', 'period.7': 'Last 7 days', 'period.30': 'Last 30 days', 'period.custom': 'Custom dates',
  from: 'Start date', to: 'End date', empty: 'No matching messages', hint: 'Try another keyword or filter',
  'error.query': 'Search is unavailable. Try again', 'error.stale': 'Chat history changed. Refresh the results', 'error.date': 'Check the start and end dates',
  retry: 'Retry', refresh: 'Refresh results', more: 'Load more', shown: '{count} shown', open: 'Open message',
  untitled: 'Untitled conversation', image: '[Image]', file: '[File]', bot: 'Bot', 'error.open': 'Could not open the message. Try again',
}
