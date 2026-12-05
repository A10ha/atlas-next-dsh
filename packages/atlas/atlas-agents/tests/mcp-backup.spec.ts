/** MCP 归档的配置保留、凭据字段与目标恢复规则。 */
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it } from 'vitest'
import { parseMcpBackup, portableMcpServer } from '../src/mcp-backup.ts'
import type { McpId, McpServer } from '../src/types.ts'

const stdio: McpServer = {
  id: brandString<McpId>('stdio'), revision: 2, name: 'Stdio fixture', namespace: 'fixture_stdio', enabled: true,
  transport: 'stdio', command: 'node', args: ['fixture.mjs', '--mode', 'read'], cwd: '', url: 'https://example.invalid',
  env: { MODE: 'ordinary', ACCESS_TOKEN: 'synthetic-plain-token' }, envRefs: { AUTH_TOKEN: 'FIXTURE_SECRET' },
  headers: { Authorization: 'synthetic-inactive' }, headerRefs: {},
}

const archive = (servers: readonly McpServer[]) => JSON.stringify({ version: 1, servers })

it('retains the selected transport and credential references in a disabled definition', () => {
  const projected = portableMcpServer(stdio)
  expect(projected).toEqual({ ...stdio, enabled: false, url: '', env: { MODE: 'ordinary' }, headers: {} })
  expect(parseMcpBackup(archive([projected]))).toEqual([projected])
  expect(stdio.env.ACCESS_TOKEN).toBe('synthetic-plain-token')
})

it('removes URL usernames, passwords and authentication query keys and preserves the remaining endpoint', () => {
  const server: McpServer = { ...stdio, transport: 'streamable-http',
    url: 'https://fixture:synthetic@server.invalid/mcp?scope=local&ACCESS_TOKEN=literal&sig=signed#synthetic-fragment',
    headerRefs: { Authorization: 'FIXTURE_AUTH' }, headers: { 'X-Mode': 'ordinary', Cookie: 'synthetic-session' } }
  const projected = portableMcpServer(server)
  expect(projected).toEqual({ ...server, enabled: false, command: '', args: [], cwd: '',
    url: 'https://server.invalid/mcp?scope=local', env: {}, envRefs: {}, headers: { 'X-Mode': 'ordinary' } })
  expect(parseMcpBackup(archive([projected]))).toEqual([projected])
})

it('rejects archives with executable connections, ambiguous identities or invalid references', () => {
  const disabled = portableMcpServer(stdio)
  expect(() => { parseMcpBackup(archive([{ ...disabled, enabled: true }])) }).toThrow('Invalid backup MCP configuration')
  expect(() => { parseMcpBackup(archive([{ ...disabled, env: { API_KEY: 'literal' } }])) }).toThrow('Invalid backup MCP configuration')
  expect(() => { parseMcpBackup(archive([{ ...disabled, envRefs: { AUTH_TOKEN: 'not a reference' } }])) }).toThrow('credential ref')
  expect(() => { parseMcpBackup(archive([disabled, { ...disabled, id: brandString<McpId>('other') }])) }).toThrow('Duplicate backup MCP identity')
  expect(() => { parseMcpBackup(archive([disabled, { ...disabled, namespace: 'other' }])) }).toThrow('Duplicate backup MCP identity')
})
