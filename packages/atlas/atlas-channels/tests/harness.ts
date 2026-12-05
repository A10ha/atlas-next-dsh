import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import SessionStore from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import * as NativeTools from '@deepseek-ai/dsh-tool-executor-native'
import Agents from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import Storage from '@deepseek-ai/dsh-storage'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import Subprocess from '@deepseek-ai/dsh-subprocess-local'
import Bash from '@deepseek-ai/dsh-bash-sandbox'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import Approval from '@deepseek-ai/dsh-user-approval'
import UserQuestions from '@deepseek-ai/dsh-user-questions'
import Permission from '@deepseek-ai/dsh-permission-presets'
import Presets from '@deepseek-ai/dsh-agent-preset-registry'
import Titles from '@deepseek-ai/dsh-session-title'
import Workspace from '@deepseek-ai/dsh-workspace'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import * as Present from '@deepseek-ai/dsh-tool-present'
import AtlasChannels from '../src/index.ts'
import type { Config } from '../src/index.ts'
import type { ChannelNode, ChannelNodeId } from '../src/types.ts'
import { MockAdapter } from '../../../core/agent-loop/tests/mock-adapter.ts'
/** 所有领域、存储和执行服务使用真实插件；仅模型由脚本控制。 */
export async function openHarness(adapter: MockAdapter, existingRoot?: string, configPatch: Partial<Config> = {}, withPresent = false) {
  const root = existingRoot ?? await mkdtemp(join(tmpdir(), 'atlas-channels-'))
  const ctx = new Context()
  ctx.baseUrl = pathToFileURL(root).href + '/'
  const modules = new Map<string, unknown>([
    ['sessions', SessionStore], ['projections', SessionProjections], ['llm', LlmRuntime], ['prompt', SystemPrompt], ['tools', Tools], ['native-tools', NativeTools], ['agents', Agents], ['loop', AgentLoop], ['jsonl', Jsonl],
    ['storage', Storage], ['json', JsonStorage], ['domain', Domain], ['credentials', Credentials], ['web', WebServer], ['fs', FsLocal], ['working-directory', WorkingDirectory], ['subprocess', Subprocess], ['bash', Bash], ['sandbox', Sandbox], ['sandbox-policy', SandboxPolicy], ['approval', Approval], ['permissions', Permission], ['presets', Presets], ['titles', Titles], ['workspace', Workspace], ['channels', AtlasChannels],
    ['attachments', Attachments], ['present', Present], ['questions', UserQuestions],
    ['fixture-model', {
      inject: ['llm', 'agentPresets'], async apply(child: Context) { child.effect(() => child.llm.registerAdapter(['fixture'], adapter)); const dispose = await child.agentPresets.register({
        id: 'standard', plugins: [],
      }); child.effect(() => dispose) },
    }],
  ])
  const rows = [
    {
      name: 'sessions',
    }, { name: 'attachments', config: { dshHome: root } }, ...(withPresent ? [{ name: 'present' }] : []), {
      name: 'projections',
    }, {
      name: 'llm',
    }, {
      name: 'prompt', config: {},
    }, {
      name: 'tools',
    }, {
      name: 'native-tools',
    }, {
      name: 'agents',
    },
    {
      name: 'jsonl', config: {
        root: join(root, 'sessions'), compression: 'none',
      },
    }, {
      name: 'storage',
    }, {
      name: 'json', config: {
        root: join(root, 'storage'),
      },
    }, {
      name: 'domain', config: {
        backend: 'json',
      },
    },
    {
      name: 'credentials', config: {
        path: join(root, '.credentials.yaml'), dshHome: root, watch: false,
      },
    }, {
      name: 'web', config: {
        host: '127.0.0.1', port: 0,
      },
    },
    {
      name: 'fs',
    }, {
      name: 'working-directory',
    }, {
      name: 'subprocess',
    }, {
      name: 'sandbox', config: {},
    }, {
      name: 'sandbox-policy', config: {
        mode: 'workspace-write', workspaceRoot: root,
      },
    }, {
      name: 'bash', config: {},
    }, {
      name: 'approval', config: {
        policy: 'ask',
      },
    }, {
      name: 'questions',
    }, {
      name: 'permissions', config: {
        defaultPreset: 'workspace-write',
        presets: {
          'read-only': { sandbox: 'read-only', approval: 'ask' },
          'workspace-write': { sandbox: 'workspace-write', approval: 'ask' },
          'danger-full-access': { sandbox: 'danger-full-access', approval: 'never' },
        },
      },
    },
    {
      name: 'presets', config: {
        default: 'standard',
      },
    }, {
      name: 'fixture-model',
    }, {
      name: 'titles', config: {
        fallbackMaxWords: 8, fallbackMaxBytes: 100, maxTitleBytes: 200,
      },
    }, {
      name: 'workspace',
    },
    {
      name: 'loop', config: {
        agents: [],
      },
    }, {
      name: 'channels', config: {
        pathPrefix: '/atlas/channels', maxBodyBytes: 1048576, replayWindowMs: 300000, requestTimeoutMs: 3000, retryMinMs: 20, retryMaxMs: 100, heartbeatMs: 500, maxHistory: 30,
        authorizationTimeoutMs: 180000, authorizationPollIntervalMs: 20, approvalTimeoutMs: 30000,
        mediaCdnOrigin: 'https://novac2c.cdn.weixin.qq.com', mediaMaxBytes: 8388608, ...configPatch,
      },
    },
  ]
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, JSON.stringify(rows))
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const internal = ctx.loader.internal
  if (!internal)
    throw new Error('loader-internal-missing')
  ctx.loader.internal = {
    ...internal, async import(specifier: string) { if (!modules.has(specifier))
      throw new Error('unexpected-module:' + specifier); return modules.get(specifier) },
  }
  try {
    await ctx.loader.create({
      name: 'cordis:include', config: {
        path: pathToFileURL(configPath).href,
      },
    })
    await ctx.loader.await()
    if (ctx.get('atlasChannels') === undefined)
      throw new Error('channels-loader-not-active:' + JSON.stringify([...ctx.loader.entries()].map(entry => ({
        name: entry.options.name, state: entry.fiber?.state,
      }))))
  }
  catch (error: unknown) {
    await ctx.fiber.dispose()
    throw error
  }
  return {
    ctx, root, url: `http://127.0.0.1:${ctx.webServer.port}`, async close(remove = true) { await ctx.fiber.dispose(); if (remove)
      await rm(root, {
        recursive: true, force: true,
      }) },
  }
}
/** 合成账号，来源和执行配置全部隔离。 */
export function nodeFixture(root: string, id: string, origin: string, patch: Partial<ChannelNode> = {}): ChannelNode {
  return {
    id: id as ChannelNodeId, name: id, platform: 'qq_official_webhook', enabled: true, autostart: false, desired: 'stopped', transport: 'native', cwd: root, agentPreset: 'standard', permissionPreset: 'workspace-write', provider: 'fixture', model: 'controlled', persona: '', toolAllow: [], apiOrigin: origin, tokenOrigin: origin, appId: 'synthetic-app', publicKey: '', receiveId: 'synthetic-corp', maxInflight: 4, revision: 0, ...patch,
  }
}
