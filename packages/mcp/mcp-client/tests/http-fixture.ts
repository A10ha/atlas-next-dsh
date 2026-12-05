/** 通过本地 HTTP 传输验证 MCP 会话和工具执行次数。 */

import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createMcpHandler, McpServer, type CallToolResult } from '@modelcontextprotocol/server'
import { toNodeHandler, type NodeIncomingMessageLike } from '@modelcontextprotocol/node'

/** Running HTTP fixture and the request headers it observed. */
export interface HttpMcpFixture {
  url: string
  calls: string[]
  authorization: Array<string | undefined>
  expireSessions: () => void
  requests: string[]
  close: () => Promise<void>
}

/**
 * 启动仅提供 ping 工具的本地 MCP 服务。
 * @param options 会话过期、响应丢失和工具行为的测试设置。
 * @returns 请求记录、已执行的调用和关闭服务的方法。
 */
export async function startHttpMcpFixture(options: {
  sessions?: boolean
  beforeReply?: () => Promise<void>
  toolDescription?: () => string
  refuseToolCalls?: boolean
  staleStatus?: number
  staleMessage?: string
  loseFirstReply?: boolean
} = {}): Promise<HttpMcpFixture> {
  const calls: string[] = []
  const requests: string[] = []
  const sessions = new Set<string>()
  let loseReply = options.loseFirstReply ?? false
  const authorization: Array<string | undefined> = []
  const handler = createMcpHandler(() => {
    const mcp = new McpServer(
      { name: 'http-fixture', version: '1.0.0' },
      { capabilities: { tools: {} } },
    )
    mcp.registerTool('ping', { description: options.toolDescription?.() ?? 'Replies pong.', inputSchema: z.object({}) }, async (): Promise<CallToolResult> => {
      calls.push('ping')
      await options.beforeReply?.()
      return { content: [{ type: 'text', text: 'pong' }] }
    })
    return mcp
  })

  const handleRequest = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    authorization.push(request.headers.authorization)
    // The adapter excludes explicit undefined on Node's optional HTTP fields.
    const handle = toNodeHandler({
      async fetch(req, context) {
        if (!options.sessions) return handler.fetch(req, context)
        const body: unknown = req.method === 'POST' ? await req.clone().json() : undefined
        const method = body && typeof body === 'object' && 'method' in body ? body.method : undefined
        if (typeof method === 'string') requests.push(method)
        if (method === 'initialize') {
          const reply = await handler.fetch(req, context)
          const id = randomUUID()
          sessions.add(id)
          const headers = new Headers(reply.headers)
          headers.set('mcp-session-id', id)
          return new Response(reply.body, { status: reply.status, headers })
        }
        if (!sessions.has(req.headers.get('mcp-session-id') ?? '') || method === 'tools/call' && options.refuseToolCalls) {
          return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: options.staleMessage ?? 'Session not found' } },
            { status: req.headers.has('mcp-session-id') ? options.staleStatus ?? 404 : 404 })
        }
        const reply = await handler.fetch(req, context)
        if (method === 'tools/call' && loseReply) {
          loseReply = false
          await reply.arrayBuffer()
          response.destroy()
          return new Response(null, { status: 204 })
        }
        return reply
      },
    })
    await handle(request as NodeIncomingMessageLike, response)
  }
  const server = createServer((request, response) => {
    handleRequest(request, response).catch((error: unknown) => {
      response.writeHead(500).end(String(error))
    })
  })
  const listening: PromiseWithResolvers<void> = Promise.withResolvers()
  server.listen(0, '127.0.0.1', listening.resolve)
  await listening.promise
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('HTTP MCP fixture has no TCP address')
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    requests,
    expireSessions: () => { sessions.clear() },
    authorization,
    calls,
    close: async () => {
      await handler.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => { if (error === undefined) resolve(); else reject(error) })
      })
    },
  }
}
