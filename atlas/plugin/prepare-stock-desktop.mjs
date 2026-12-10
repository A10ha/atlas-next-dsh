import { cp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [checkout] = process.argv.slice(2)
if (!checkout) throw new Error('Usage: node atlas/plugin/prepare-stock-desktop.mjs STOCK_DSH_SOURCE')
const stock = resolve(checkout, 'apps/desktop')
const atlas = fileURLToPath(new URL('../../apps/desktop/', import.meta.url))
const stockPackages = resolve(checkout, 'packages/client')
const atlasPackages = fileURLToPath(new URL('../../packages/client/', import.meta.url))
const manifest = JSON.parse(await readFile(join(stock, 'package.json'), 'utf8'))
if (resolve(stock) === resolve(atlas) || manifest.version !== '0.2.2-rc.5') {
  throw new Error('Expected a separate stock DSH 0.2.2-rc.5 source tree')
}
const source = name => readFile(join(atlas, 'src', name), 'utf8')
const at = name => join(stock, 'src', name)
const edits = async (file, replacements) => {
  let code = await readFile(file, 'utf8')
  for (const [from, to] of replacements) {
    if (code.split(from).length !== 2) throw new Error('Unexpected stock source: ' + file + ' (' + from + ')')
    code = code.replace(from, () => to)
  }
  return writeFile(file, code)
}

// 使用集成版的浏览器窗口和专用编辑页。宿主只转发便签请求，正文由 Atlas Remote 校验。
const ipc = (await source('ipc.ts')).match(/  captureOpen:.*\n(?:  capture\w+:.*\n)*/u)?.[0]
const original = await source('main.ts')
const handlers = original.slice(original.indexOf('  ipcMain.handle(DESKTOP_IPC.captureOpen,'), original.indexOf('  let navigation:'))
  .replaceAll('assertProductSender(event)', 'assertCaptureSender(event)')
const types = await readFile(fileURLToPath(new URL('../../packages/client/ui-atlas-workbench/src/types.ts', import.meta.url)), 'utf8')
const captureImports = "from '@deepseek-ai/dsh-client-ui-atlas-workbench/types'"
const guard = [
  '  const assertCaptureSender = (event: IpcMainInvokeEvent): BrowserWindow => {',
  "    assertDesktopSender(event, ['app'])",
  '    const owner = BrowserWindow.fromWebContents(event.sender)',
  '    if (owner === null || owner.isDestroyed() || event.senderFrame !== owner.webContents.mainFrame',
  '      || (owner !== mainWindow && !captureWindow.owns(event.sender))) {',
  "      throw new Error('Rejected capture sender')",
  '    }',
  '    return owner',
  '  }',
].join('\n') + '\n'

if (!ipc || !handlers.startsWith('  ipcMain.handle(DESKTOP_IPC.captureOpen,')) throw new Error('Atlas capture wiring changed')
await Promise.all([
  ...['capture-window.ts', 'preload-capture-bridge.ts'].map(async name =>
    writeFile(at(name), (await source(name)).replace(captureImports, "from './atlas-capture-protocol.ts'"))),
  writeFile(at('atlas-capture-protocol.ts'), 'export type NoteId = string\n'
    + 'type AtlasNote = unknown\ntype NoteWrite = unknown\ntype AttachmentId = string\n'
    + 'type EncodedImageAttachment = unknown\ntype ImageAttachmentRef = unknown\n'
    + types.split('\n').filter(line => !/^(?:import type|export type \{ NoteId )/u.test(line)).join('\n')),
  edits(at('ipc.ts'), [
    ['export const DESKTOP_IPC = {\n', 'export const DESKTOP_IPC = {\n' + ipc],
    ['export interface DshDesktopProductApi {\n', 'export interface DshDesktopProductApi {\n  readonly capture: import("./atlas-capture-protocol.ts").DesktopCaptureApi\n'],
  ]),
  edits(at('preload-app.ts'), [
    ['function createProductApi(): DshDesktopProductApi {', "import { createCaptureBridge } from './preload-capture-bridge.ts'\n\nfunction createProductApi(): DshDesktopProductApi {"],
    ['    protocolVersion: 1,', '    protocolVersion: 1,\n    capture: createCaptureBridge(false),'],
  ]),
  edits(at('main.ts'), [
    ['  let navigation: {', guard + handlers + '  let navigation: {'],
    ['  let hostUrl: string | undefined', '  const captureWindow = new DesktopCaptureWindow(fileURLToPath(new URL("./preload-capture.cjs", import.meta.url)),\n'
      + '    () => locale.id === "zh-CN" ? "随手记" : "Quick note", () => quitting)\n  let hostUrl: string | undefined'],
    ["    if (url.hostname === 'app') {\n", "    if (url.hostname === 'app') {\n"
      + "      if (url.pathname.startsWith('/capture/')) return serveWebDocument(request, join(app.getAppPath(), 'lib'))\n"],
  ]).then(async () => {
    const file = at('main.ts')
    const code = await readFile(file, 'utf8')
    return writeFile(file, "import { DesktopCaptureWindow } from './capture-window.ts'\n"
      + "import type { NoteId } from './atlas-capture-protocol.ts'\n" + code)
  }),
  edits(join(stock, 'scripts/electron-builder-config.mjs'), [
    ["      'lib/preload-app.cjs',", "      'lib/preload-app.cjs',\n      'lib/preload-capture.cjs',\n      'lib/capture/**/*',"],
  ]),
  edits(resolve(checkout, 'tsconfig.client.json'), [
    ['    "apps/desktop/src/ipc.ts",', '    "apps/desktop/src/ipc.ts",\n    "apps/desktop/src/atlas-capture-protocol.ts",'],
  ]),
  cp(join(atlas, 'lib/preload-capture.cjs'), join(stock, 'lib/preload-capture.cjs')),
  cp(join(atlas, 'lib/capture'), join(stock, 'lib/capture'), { recursive: true }),
])

// 原版 rc.5 缺少首帧持有接口。启动页继续覆盖窗口，直至账号引导资格结算或超时。
const bootGate = 'web/src/boot-gate.ts'
const account = 'ui-settings-account'
const firstPaint = account + '/src/client/onboarding-first-paint.ts'
const timeout = (await readFile(join(atlasPackages, 'web/src/boot.ts'), 'utf8'))
  .match(/^const FIRST_PAINT_HOLD_TIMEOUT_MS = (\d+)$/mu)?.[1]
if (timeout === undefined) throw new Error('Atlas first-paint timeout changed')
await Promise.all([
  ...[bootGate, firstPaint].map(file => cp(join(atlasPackages, file), join(stockPackages, file))),
  edits(join(stockPackages, 'web/src/boot.ts'), [
    ["import { BootPage } from './boot-page.ts'", "import { BootPage } from './boot-page.ts'\nimport { createBootGate } from './boot-gate.ts'"],
    ['export class AppWebEntry {', 'export class AppWebEntry {\n  private readonly gate = createBootGate()'],
    ['      this.ctx = ctx\n', "      this.ctx = ctx\n      ctx.provide('bootGate', this.gate)\n"],
    ['      this.stopDragRecall = installWindowDragRecall', [
      `      const holding = await this.gate.wait(${timeout})`,
      '      if (this.ctx !== ctx) return',
      "      if (holding.length > 0) console.warn(`web boot: mounted while ${holding.join(', ')} still held the first paint`)",
      '      this.stopDragRecall = installWindowDragRecall',
    ].join('\n')],
  ]),
  edits(join(stockPackages, 'web/src/index.ts'), [
    ["export { AppWebEntry, type BootSeams } from './boot.ts'", "export { AppWebEntry, type BootSeams } from './boot.ts'\nexport type { BootGate } from './boot-gate.ts'"],
  ]),
  edits(join(stockPackages, account, 'src/client/index.ts'), [
    ["import { readOnboardingApiKeyPresence } from './onboarding-credentials.ts'",
      "import { readOnboardingApiKeyPresence } from './onboarding-credentials.ts'\nimport { holdFirstPaint } from './onboarding-first-paint.ts'"],
    ["    ctx.effect(() => () => { controller.dispose() }, 'account: desktop onboarding lifetime')",
      "    ctx.effect(() => () => { controller.dispose() }, 'account: desktop onboarding lifetime')\n    ctx.effect(() => holdFirstPaint(ctx.get('bootGate'), controller.state), 'account: desktop onboarding first paint')"],
  ]),
  edits(join(stockPackages, account, 'src/client/DesktopOnboardingEntry.tsx'), [
    ["import { OnboardingSurface } from './OnboardingSurface.tsx'\n", ''],
    ["  if (displayed === null) return state.status === 'loading'\n    ? <OnboardingSurface><div role=\"status\">{props.t('onboardingLoading')}</div></OnboardingSurface> : null",
      '  if (displayed === null) return null'],
  ]),
  edits(join(stockPackages, account, 'package.json'), [
    ['    "@deepseek-ai/dsh-client-ui-theme": "workspace:*",',
      '    "@deepseek-ai/dsh-client-ui-theme": "workspace:*",\n    "@deepseek-ai/dsh-client-web": "workspace:*",'],
  ]),
  edits(join(stockPackages, account, 'tsconfig.json'), [
    ['      "path": "../product-analytics/tsconfig.client.json"\n    }',
      '      "path": "../product-analytics/tsconfig.client.json"\n    },\n    {\n      "path": "../web"\n    }'],
  ]),
])
const lock = resolve(checkout, 'pnpm-lock.yaml')
const lockText = await readFile(lock, 'utf8')
const accountImporter = lockText.match(/^  packages\/client\/ui-settings-account:\n(?:    [^\n]*\n|\n)+/mu)?.[0]
const accountDependency = "      '@deepseek-ai/dsh-deepseek-account':"
if (accountImporter?.split(accountDependency).length !== 2) throw new Error('Unexpected stock account lockfile importer')
await edits(lock, [[accountImporter, accountImporter.replace(accountDependency,
  "      '@deepseek-ai/dsh-client-web':\n        specifier: workspace:*\n        version: link:../web\n" + accountDependency)]])

