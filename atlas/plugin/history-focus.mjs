import { findMessageNode } from '../../packages/client/ui-chat/src/client/chat/message-focus.ts'

function waitFor(read, subscribe, signal) {
  signal.throwIfAborted()
  const available = read()
  if (available !== undefined) return Promise.resolve(available)
  return new Promise((resolve, reject) => {
    const abort = () => { finish(reject, signal.reason) }
    const unsubscribe = subscribe(check)
    signal.addEventListener('abort', abort, { once: true })
    function finish(settle, value) {
      unsubscribe()
      signal.removeEventListener('abort', abort)
      settle(value)
    }
    function check() {
      try {
        signal.throwIfAborted()
        const value = read()
        if (value !== undefined) finish(resolve, value)
      } catch (error) { finish(reject, error) }
    }
    check()
  })
}

function observeTranscript(notify, root = document.body) {
  const observer = new MutationObserver(notify)
  observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'aria-selected', 'data-conversation-session'] })
  return () => { observer.disconnect() }
}

/** 在原版消息节点上定位，复用原生历史分页及折叠展开。 */
export function createHistoryFocus(ctx) {
  let clear = () => {}
  ctx.effect(() => {
    const sheet = document.createElement('style')
    sheet.dataset.atlasHistoryFocus = ''
    sheet.textContent = `[data-atlas-message-highlight] {
      border-radius: var(--dsw-radius-sm);
      outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
      outline-offset: 5px;
    }`
    document.head.append(sheet)
    return () => {
      clear()
      sheet.remove()
    }
  })
  return {
    clear: () => { clear() },
    async open(item, query, signal, canNavigate = () => true) {
      if (!canNavigate()) return
      clear()
      if (ctx.sessions.list.getSnapshot().byId[item.sessionId] === undefined) await ctx.sessions.refresh()
      signal.throwIfAborted()
      // 新版宿主需要显式保留会话投影，才能在打开界面前解析聊天节点。
      await ctx.sessions.using(item.sessionId, { source: 'workspaceOperation', facets: { conversation: true }, signal }, async ({ binding }) => {
        signal.throwIfAborted()
        if (item.messageId === undefined && typeof ctx.uiConversation.focusMessage === 'function') {
          if (!canNavigate()) return
          ctx.uiWorkspace.openSession(item.sessionId)
          ctx.uiConversation.focusMessage(item.sessionId, item.seq, query)
          return
        }

        const { session } = binding
        const idleSignal = AbortSignal.any([signal, AbortSignal.timeout(10000)])
        await waitFor(() => session.getSnapshot().loadingOlder ? undefined : true, listener => session.subscribe(listener), idleSignal)
        signal.throwIfAborted()
        // 取消本次定位会释放临时会话引用，分页本身仍由原生会话持有。
        const cancelled = Promise.withResolvers()
        const abort = () => { cancelled.reject(signal.reason) }
        signal.addEventListener('abort', abort, { once: true })
        try { await Promise.race([session.loadThrough(item.seq ?? 0), cancelled.promise]) }
        finally { signal.removeEventListener('abort', abort) }
        signal.throwIfAborted()
        let seq = item.seq
        if (item.messageId !== undefined) {
          const source = binding.eventSource.getSnapshot().entries.find(({ event }) =>
            (seq === undefined || event.seq === seq) && (
              (event.type === 'user/message' && event.data.id === item.messageId) ||
              (event.type === 'assistant/message' && event.data.message.id === item.messageId)))
          if (source === undefined) throw new Error('The saved conversation message is unavailable')
          seq = source.event.seq
        }
        if (!canNavigate()) return
        if (typeof ctx.uiConversation.focusMessage === 'function') {
          ctx.uiWorkspace.openSession(item.sessionId)
          ctx.uiConversation.focusMessage(item.sessionId, seq, query)
          return
        }
        const conversation = ctx.uiConversation.binding(binding)
        conversation.activate('chat')
        const nodes = conversation.target('chat').getSnapshot()?.nodes
        const node = nodes === undefined ? undefined : findMessageNode(nodes, seq)
        if (node === undefined) throw new Error('The native transcript did not include the search result')

        const entry = ctx.slots.entries('conversation.view').find(row => row.options.id === 'chat')
        const label = entry?.options.label
        if (!canNavigate()) return
        ctx.uiWorkspace.openSession(item.sessionId)
        const mountSignal = AbortSignal.any([signal, AbortSignal.timeout(7000)])
        const escaped = CSS.escape(item.sessionId)
        const main = await waitFor(() => document.querySelector(`[data-slot="main.conversation"]:has([data-conversation-content][data-conversation-session="${escaped}"])`) ?? undefined,
          observeTranscript, mountSignal)
        const chatLabel = typeof label === 'function' ? label() : label
        if (!main.querySelector('[data-chat-flow]')) {
          const tab = [...main.querySelectorAll('[data-conversation-tabs] [role="tab"]')].find(button => button.textContent?.trim() === chatLabel)
          if (tab?.getAttribute('aria-selected') === 'false') tab.click()
        }
        const key = CSS.escape(node.key)
        const readRow = () => {
          const current = [...main.querySelectorAll(`[data-conversation-content][data-conversation-session="${escaped}"] [data-chat-node-key="${key}"]`)]
          return current.find(element => element.dataset.chatGroupPart === 'response' || element.dataset.chatGroupPart === undefined) ?? current[0]
        }
        const observeMain = notify => observeTranscript(notify, main)
        const initial = await waitFor(readRow, observeMain, mountSignal)
        const hidden = []
        for (let element = initial; element !== main && element !== null; element = element.parentElement) {
          if (element.hasAttribute('hidden')) hidden.unshift(element)
        }
        for (const element of hidden) element.dispatchEvent(new Event('beforematch'))
        const row = await waitFor(() => {
          const target = readRow()
          return target?.isConnected && target.closest('[hidden]') === null && target.getClientRects().length > 0 ? target : undefined
        }, observeMain, mountSignal)
        signal.throwIfAborted()
        row.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
        row.setAttribute('data-atlas-message-highlight', String(seq))
        const timer = setTimeout(() => { clear() }, 2200)
        clear = () => {
          clearTimeout(timer)
          row.removeAttribute('data-atlas-message-highlight')
          clear = () => {}
        }
      })
    },
  }
}
