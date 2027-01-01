import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { check, directory, siteAsset } from './files.mjs'

export function chromium(toolRoot) {
  const candidates = [], base = path.join(path.dirname(toolRoot), 'playwright', 'browsers')
  if (fs.existsSync(base)) {
    for (const name of fs.readdirSync(directory(base)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) {
      if (!/^chromium(?:_headless_shell)?-\d+$/.test(name)) continue
      const shell = name.startsWith('chromium_headless_shell'), bin = shell ? 'chrome-headless-shell' : 'chrome'
      if (process.platform === 'win32') candidates.push(path.join(base, name, bin + '-win64', bin + '.exe'))
      else if (process.platform === 'linux') candidates.push(path.join(base, name, bin + '-linux64', bin))
      else if (process.platform === 'darwin' && shell) candidates.push(path.join(base, name, bin + '-mac-' + (process.arch === 'arm64' ? 'arm64' : 'x64'), bin))
    }
  }
  if (process.platform === 'win32') {
    for (const parent of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
      candidates.push(path.join(parent, 'Microsoft/Edge/Application/msedge.exe'), path.join(parent, 'Google/Chrome/Application/chrome.exe'))
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge')
  } else candidates.push('/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser')
  for (const file of candidates) {
    if (!path.isAbsolute(file) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue
    const resolved = fs.realpathSync.native(file)
    if (file.startsWith(base + path.sep) && path.relative(file, resolved)) continue
    return resolved
  }
  check(false, 'CRAYON_CHROMIUM_REQUIRED')
}

const types = {
  html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm',
  json: 'application/json', woff2: 'font/woff2', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp'
}

// Only serve the authenticated editor's public site tree. Project bytes never pass through HTTP.
function localEditor(root, secret) {
  const server = http.createServer(async (request, response) => {
    if (request.method !== 'GET' || request.headers.host !== '127.0.0.1:' + server.address()?.port ||
        request.headers.cookie !== 'crayon=' + secret) return response.writeHead(403).end()
    try {
      const file = decodeURIComponent(request.url.slice(1).split('?')[0]) || 'index.html'
      const bytes = await siteAsset(root, file)
      response.writeHead(200, {
        'content-type': types[path.extname(file).slice(1)] || 'application/octet-stream',
        'content-length': bytes.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin',
        'permissions-policy': 'camera=(), microphone=(), geolocation=()',
        'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
      }).end(bytes)
    } catch { response.writeHead(404).end() }
  })
  return server
}

// Chromium's null-delimited DevTools pipe is inherited by this child only.
// No debugging TCP port, user profiles, browser extensions or page-provided script.
function protocol(child) {
  let id = 0, tail = ''
  const pending = new Map()
  const fail = () => {
    for (const entry of pending.values()) entry.reject(new Error('CRAYON_BROWSER_CLOSED'))
    pending.clear()
  }
  child.once('error', fail).once('exit', fail)
  child.stdio[3].on('error', fail)
  child.stdio[4].on('error', fail).setEncoding('utf8').on('data', data => {
    const packets = (tail + data).split('\0')
    tail = packets.pop()
    for (const packet of packets) {
      const message = JSON.parse(packet), entry = pending.get(message.id)
      if (!entry) continue
      pending.delete(message.id)
      if (message.error) entry.reject(new Error('CRAYON_PROTOCOL_' + entry.method))
      else entry.resolve(message.result)
    }
  })
  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (!child.stdio[3].writable || child.exitCode !== null) return reject(new Error('CRAYON_BROWSER_CLOSED'))
    pending.set(++id, { resolve, reject, method })
    child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0')
  })
}

async function openPage(send, url, secret) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const call = (method, params) => send(method, params, sessionId)
  await send('Browser.setDownloadBehavior', { behavior: 'deny' })
  await call('Network.setCookie', { url, name: 'crayon', value: secret, httpOnly: true, sameSite: 'Strict' })
  await call('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__manual = true' })
  const navigation = await call('Page.navigate', { url })
  check(!navigation.errorText, 'CRAYON_EDITOR_NAVIGATION')
  for (let n = 0; n < 300; n++) {
    const { result } = await call('Runtime.evaluate', { expression: '!!window.builder?.ready' })
    if (result?.value === true) break
    check(n < 299, 'CRAYON_EDITOR_UNAVAILABLE')
    await delay(100)
  }
  const { result: context } = await call('Runtime.evaluate', { expression: '({input:{}})' })
  return async (fn, ...args) => {
    const { result, exceptionDetails } = await call('Runtime.callFunctionOn', {
      objectId: context.objectId, functionDeclaration: fn.toString(), arguments: args.map(value => ({ value })),
      awaitPromise: true, returnByValue: true
    })
    if (exceptionDetails) {
      // Do not propagate user-controlled filenames, bone names or arbitrary exception text.
      const code = /^Error: (CRAYON_[A-Z0-9_]+)\b/.exec(exceptionDetails.exception?.description || '')?.[1]
      throw new Error(code || 'CRAYON_EDITOR_' + fn.name.toUpperCase())
    }
    return result.value
  }
}

export async function withEditor(root, usePage) {
  const exe = chromium(root)
  const temp = fs.realpathSync.native(os.tmpdir())
  const profile = fs.mkdtempSync(path.join(temp, 'turing-crayon-'))
  const secret = randomBytes(24).toString('hex'), server = localEditor(root, secret)
  let child, send, timer, closed
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + server.address().port + '/'
    const env = { HOME: profile, TMPDIR: profile, TMP: profile, TEMP: profile, USERPROFILE: profile,
      APPDATA: profile, LOCALAPPDATA: profile, XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: profile }
    for (const key of ['SystemRoot', 'WINDIR', 'SystemDrive', 'LANG']) if (process.env[key]) env[key] = process.env[key]
    child = spawn(exe, [
      '--headless', '--user-data-dir=' + profile, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--disable-breakpad', '--disable-client-side-phishing-detection', '--disable-default-apps', '--mute-audio',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--proxy-server=http://127.0.0.1:0',
      '--password-store=basic', '--use-mock-keychain', '--disable-renderer-backgrounding', 'about:blank'
    ], { env, cwd: profile, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
    closed = new Promise(resolve => child.once('close', resolve))
    send = protocol(child)
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('CRAYON_EDITOR_TIMEOUT')), 300_000)
    })
    return await Promise.race([openPage(send, url, secret).then(usePage), timeout])
  } finally {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
    if (child) {
      send?.('Browser.close').catch(() => {})
      await Promise.race([closed, delay(3000, null, { ref: false })])
      if (child.exitCode === null && !child.signalCode) child.kill()
      await closed
    }
    if (path.dirname(directory(profile)) === temp && path.basename(profile).startsWith('turing-crayon-')) {
      fs.rmSync(profile, { recursive: true, maxRetries: 5, retryDelay: 150 })
    }
  }
}
