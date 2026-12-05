import { describe, expect, it } from 'vitest'
import { findMessageNode, messageEventSeq } from '../src/client/chat/message-focus.ts'
import { ChatSnapshotBuilder } from '../src/client/conversation-nodes/chat-snapshot-builder.ts'
import { chatSnapshotFixture } from './chat-snapshot-fixture.client.ts'
import type { ChatNode } from '../src/client/contract/chat-nodes.ts'

describe('persistent message identity', () => {
  it('finds the final assistant event when its streaming anchor has a different sequence', () => {
    const fixture = chatSnapshotFixture({ nodes: [{
      kind: 'assistant', seq: 22, time: 1, turn: 1, step: 1, blocks: [{ kind: 'text', text: 'answer' }],
    }] })
    const builder = new ChatSnapshotBuilder()
    const snapshot = builder.replace({
      timeline: fixture.timeline,
      nodes: fixture.nodes.values().map(node => ({ ...node, anchorSeq: 8 })),
    })
    const found = findMessageNode(snapshot.nodes, 22)
    expect(found?.anchorSeq).toBe(8)
    expect(found?.kind).toBe('assistant-step')
    expect(found === undefined ? undefined : messageEventSeq(found)).toBe(22)
    expect(findMessageNode(snapshot.nodes, 21)).toBeUndefined()
    for (const node of fixture.nodes.values()) {
      if (node.kind !== 'assistant-step') expect(messageEventSeq(node as ChatNode)).toBeUndefined()
    }
  })
})
