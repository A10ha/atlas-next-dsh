import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const bundle = '@atlas-next/dsh-atlas'
const quoted = value => "'" + value.replaceAll("'", "'\\''") + "'"
const missing = path => assert.rejects(readFile(path), { code: 'ENOENT' })

/** 在官方宿主验证临时权限、持久权限和实际文件写入。 */
export async function verifyPurge({ start, stop, cli, call, request, runDirectory, tarball }) {
  await start()
  await stop()
  cli('plugin', '--profile', 'web', 'add', tarball, '--registry=https://registry.npmjs.org')
  const patch = join(runDirectory, 'purge.overlay.yml')
  const fixture = fileURLToPath(new URL('../evidence/dsh-plugin-phase1-2026-12-04/purge-probe.mjs', import.meta.url))
  await writeFile(patch, JSON.stringify([{ insert: [{ id: 'atlas-purge-probe', name: fixture }] }]), { flag: 'wx' })
  let host = await start(patch)
  const probe = (method, args) => call(host, 'atlasPurgeProbe/' + method, args)
  const open = (preset, id = null) => probe('open', { preset, id })
  const command = (session, action) => probe('command', { ...session, action })
  const report = async (session, active) => {
    const result = await command(session, 'status')
    assert.equal(result?.kind, 'success', JSON.stringify(result))
    assert.match(result.text, active ? /Purge 已开启/u : /Purge 已关闭/u)
  }
  const path = name => join(runDirectory, `${name}.txt`)
  const write = (session, name, viewer = false) => probe('send', { ...session, tool: 'write', args: { file_path: path(name), content: name }, viewer })
  const checkDenied = async (session, name, viewer = false) => {
    const outcome = await write(session, name, viewer)
    assert.equal(outcome.result?.isError, true, JSON.stringify(outcome))
    await missing(path(name))
    return outcome
  }
  const events = session => call(host, 'session/events', { request: { address: { kind: 'session', ...session }, maxMessages: 150 } })
  const catalog = await call(host, 'atlasRoles/catalog')
  assert.ok(catalog.builtInRoleIds.includes('purge'), JSON.stringify(catalog))
  assert.equal(catalog.defaultId, 'standard')
  assert.equal((await request(host, 'atlasPurgeProbe/open', { preset: 'purge', id: null }, false)).status, 401)

  const normal = await open('standard')
  await report(normal, false)
  const baseline = await probe('policy', normal)
  assert.notEqual(baseline, 'danger-full-access')
  await checkDenied(normal, 'regular-session')
  const opted = await open('purge')
  await report(opted, true)
  assert.equal(await probe('policy', opted), baseline)
  const viewer = await checkDenied(opted, 'shared-viewer', true)
  assert.equal(viewer.policy?.sandbox, baseline)
  const owner = await write(opted, 'owner-foreground')
  assert.equal(owner.result?.isError, false, JSON.stringify(owner))
  assert.equal(owner.guidance, true)
  assert.deepEqual(owner.policy, { sandbox: 'danger-full-access', approval: 'never' })
  assert.equal(await readFile(path('owner-foreground'), 'utf8'), 'owner-foreground')
  assert.equal((await command(opted, 'off')).kind, 'success')
  await report(opted, false)
  assert.equal((await checkDenied(opted, 'after-exit')).guidance, false)
  await checkDenied(normal, 'regular-after-exit')
  await probe('readonly', opted)
  assert.equal((await command(opted, 'on')).kind, 'success')
  assert.equal(await probe('policy', opted), 'read-only')
  const again = await write(opted, 'explicit-command')
  assert.equal(again.result?.isError, false, JSON.stringify(again))
  const deferred = "setTimeout(() => require('node:fs').writeFileSync(process.argv[1], 'unexpected'), 2500)"
  const background = await probe('send', { ...opted, tool: 'bash', args: {
    command: [process.execPath, '-e', deferred, path('background')].map(quoted).join(' '),
    description: 'Check policy of background process', run_in_background: true,
  }, viewer: false })
  assert.equal(background.result?.isError, false, JSON.stringify(background))
  assert.ok(background.jobStatus !== null && !['running', 'stopping'].includes(background.jobStatus), JSON.stringify(background))
  await missing(path('background'))
  const expired = await probe('send', { ...opted, tool: 'bash', args: {
    command: [process.execPath, '-e', deferred, path('promoted')].map(quoted).join(' '),
    description: 'Check timeout of privileged foreground process', timeoutMs: 500,
  }, viewer: false })
  assert.equal(expired.result?.isError, true, JSON.stringify(expired))
  assert.match(JSON.stringify(expired.result), /Purge 命令超时并已停止/u)
  await missing(path('promoted'))
  const archived = JSON.stringify(await events(opted))
  assert.match(archived, /Purge 已由会话所有者显式开启/u)
  assert.doesNotMatch(archived, /"preset":"danger-full-access"|"mode":"danger-full-access"|"policy":"never"/u)

  const changing = await open('standard')
  await probe('select', { ...changing, preset: 'purge' })
  await report(changing, true)
  await probe('select', { ...changing, preset: 'standard' })
  await report(changing, false)
  await probe('close', changing)

  const script = "require('node:fs').writeFileSync(process.argv[1], 'started'); setTimeout(() => {}, 30000)"
  const active = probe('send', { ...opted, tool: 'bash', args: {
    command: [process.execPath, '-e', script, path('shell-started')].map(quoted).join(' '),
    description: 'Hold a controlled foreground process',
  }, viewer: false })
  try {
    const started = async () => {
      const deadline = Date.now() + 10000
      do {
        if (await readFile(path('shell-started'), 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error })) return 'started'
        await delay(50)
      } while (Date.now() < deadline)
      return 'not-started'
    }
    assert.equal(await Promise.race([started(), active.then(result => JSON.stringify(result))]), 'started')
  } finally { await probe('cancel', opted) }
  assert.equal((await active).end, 'aborted')
  await report(opted, false)
  await checkDenied(opted, 'after-cancel')

  assert.equal((await command(opted, 'on')).kind, 'success')
  await stop()
  host = await start(patch)
  const resumed = await open('purge', opted.sessionId)
  await report(resumed, false)
  assert.equal(await probe('policy', resumed), 'read-only')
  await checkDenied(resumed, 'after-restart')
  assert.equal((await command(resumed, 'on')).kind, 'success')
  const removal = await call(host, 'pluginManager/removeBundle', { name: bundle })
  assert.equal(removal.application, 'applied', JSON.stringify(removal))
  const reopened = await open('standard', resumed.sessionId)
  assert.equal(await probe('policy', reopened), 'read-only')
  assert.equal(await command(reopened, 'status'), null)
  await checkDenied(reopened, 'after-removal')
  assert.match(JSON.stringify(await events(reopened)), /Purge 已由会话所有者显式开启/u)
  console.log(JSON.stringify({ nativePreset: true, ownerCommand: true, nativeFileAndShell: true,
    backgroundStayedConfined: true, timedOutForegroundStopped: true,
    viewerAndOtherSessionStayedConfined: true, roleSwitchRevoked: true, cancellationRevoked: true, nativeHistoryLogged: true,
    noDurableElevation: true, resumedWithOriginalReadOnly: true, hotRemoval: removal.application }, null, 2))
}
