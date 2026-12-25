// Windows 入口只监听本机。腾讯云入口只监听私有 Unix socket。
import http from 'node:http'
import { execFile, spawn } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const voiceMode = process.argv.includes('--voice')
const hub = voiceMode && process.argv.includes('--hub')
const voice = voiceMode ? await import('./voice.mjs') : null
const link = hub ? await (await import('./win-link.mjs')).listenWindows('run/win.sock') : null
const bridge = voice?.createVoiceBridge(link)
const port = voiceMode ? 5180 : 5179
const host = '127.0.0.1:' + port
const origin = 'http://' + host
const marker = hub ? '<meta name="brufik-voice" content="hub">' :
  voiceMode ? '<meta name="brufik-voice" content="tencent-cloud">' :
  '<meta name="brufik-cloud" content="us-vps-01">'
const root = fileURLToPath(new URL('../dist/', import.meta.url))
const sample = fileURLToPath(new URL('../output/cloud-sample.jpg', import.meta.url))
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.glb': 'model/gltf-binary', '.json': 'application/json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.task': 'application/octet-stream', '.jpg': 'image/jpeg',
}
const files = new Map()
const error = (status, message) => Object.assign(new Error(message), { status })

// 浏览器的数据只能写入标准输入，不能更改 SSH 或容器的启动参数。
const sshArgs = [
  '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=12',
  '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2', 'us-vps-01',
  'docker', 'run', '--rm', '-i', '--network=none', '--read-only',
  '--tmpfs', '/tmp:rw,nosuid,nodev,size=64m', '--cap-drop=ALL',
  '--security-opt=no-new-privileges', '--memory=512m', '--cpus=1', '--pids-limit=96',
  'brufik-sim-vision:v1',
]
let current, nextId = 0
function connect() {
  const ssh = spawn(process.platform === 'win32' ? 'ssh.exe' : 'ssh', sshArgs, {
    windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'inherit'],
  })
  const pending = new Map()
  const link = { ssh, pending, ready: false, close }
  current = link
  function close(reason) {
    if (current !== link) return
    current = undefined
    clearTimeout(link.idle)
    ssh.stdin.destroy()
    ssh.kill()
    for (const job of pending.values()) {
      clearTimeout(job.timer)
      job.reject(reason)
    }
    pending.clear()
  }
  const disconnected = () => close(error(502, '云端连接已断开，请检查 SSH 连接后重试。'))
  ssh.on('error', disconnected)
  ssh.on('close', disconnected)
  ssh.stdin.on('error', disconnected)
  const lines = createInterface({ input: ssh.stdout })
  lines.on('error', disconnected)
  lines.on('line', line => {
    let reply
    try { reply = JSON.parse(line) } catch { return disconnected() }
    const job = pending.get(reply?.id)
    if (!job) return disconnected()
    clearTimeout(job.timer)
    pending.delete(reply.id)
    delete reply.id
    link.ready = true
    if (!pending.size) {
      // Release the VPS when the user leaves the tab open without sending anything.
      link.idle = setTimeout(() => close(error(503, '连接闲置，已释放云端资源。')), 300000)
    }
    if (reply.error) job.reject(error(502, String(reply.error)))
    else job.resolve(reply)
  })
  return link
}

function forward(data) {
  const link = current ?? connect()
  clearTimeout(link.idle)
  const id = ++nextId
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => link.close(error(504, '云端响应超时，请重试。')), link.ready ? 8000 : 35000)
    link.pending.set(id, { resolve, reject, timer })
    link.ssh.stdin.write(JSON.stringify({ id, ...data }) + '\n')
  })
}

// 只读 JPEG 的帧头，图像解码由隔离的工作进程完成。
function validFrame(jpeg) {
  if (typeof jpeg !== 'string' || jpeg.length > 128 * 1024) return false
  const b = Buffer.from(jpeg, 'base64')
  if (b.length < 12 || b.toString('base64') !== jpeg ||
      b.readUInt16BE(0) !== 0xffd8 || b.readUInt16BE(b.length - 2) !== 0xffd9) return false
  let pos = 2
  while (pos + 4 < b.length && b[pos] === 0xff) {
    while (b[pos] === 0xff) pos++
    const tag = b[pos++]
    if (pos + 2 > b.length || tag === 0xda) break
    const len = b.readUInt16BE(pos)
    if (len < 2 || pos + len > b.length) break
    if ([0xc0, 0xc1, 0xc2].includes(tag)) {
      return len >= 8 && b.readUInt16BE(pos + 3) === 240 && b.readUInt16BE(pos + 5) === 320
    }
    pos += len
  }
  return false
}

async function readCommand(req) {
  const max = (voiceMode ? 1280 : 140) * 1024
  const tooLarge = error(413, '请求超过 ' + (max / 1024) + ' KiB。')
  if (Number(req.headers['content-length']) > max) throw tooLarge
  const parts = []
  let bytes = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    bytes += part.length
    if (bytes > max) throw tooLarge
    parts.push(part)
  }
  let input
  try { input = JSON.parse(Buffer.concat(parts).toString()) }
  catch { throw error(400, '无效的 JSON。') }
  if (voiceMode) return voice.parseVoice(input)
  const { type, name, jpeg } = input ?? {}
  if (type === 'ping') return { type }
  if (type === 'action' && ['greeting', 'dj', 'curious', 'shy'].includes(name)) return { type, name }
  if (type === 'frame' && validFrame(jpeg)) return { type, jpeg }
  throw error(400, '指令无效。图像须为 320×240 的 JPEG，Base64 长度不超过 128 KiB。')
}

let active = 0, idleExit
function resetShutdown() {
  if (!process.argv.includes('--idle-exit')) return
  clearTimeout(idleExit)
  idleExit = setTimeout(shutdown, 30 * 60 * 1000)
}
const server = http.createServer({ requestTimeout: 10000, headersTimeout: 10000 }, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  if (req.headers.host !== host) return res.writeHead(403).end()
  resetShutdown()
  const key = req.url.split('?')[0]
  const deskbot = hub && key === '/api/deskbot/voice'
  if (deskbot || key === (voiceMode ? '/api/voice' : '/api/cloud')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    try {
      if (req.method !== 'POST') throw error(405, '请使用 POST。')
      if (req.headers.origin !== origin) throw error(403, '请从本机模拟器页面访问。')
      if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        throw error(415, '仅接受 application/json。')
      }
      if (active >= 2) throw error(429, '云端正忙，请稍后再试。')
      active++
      try {
        const data = await readCommand(req)
        if (res.destroyed) return
        const controller = new AbortController()
        res.once('close', () => controller.abort())
        const reply = bridge ? await bridge.handle(data, controller.signal, { deskbot }) : await forward(data)
        if (!res.destroyed) res.end(JSON.stringify(reply))
      } finally { active-- }
    } catch (err) {
      req.resume()
      if (res.destroyed) return
      res.writeHead(err.status || 502).end(JSON.stringify({ error: err.status ? err.message : '云端请求失败。' }))
    }
    return
  }
  const file = files.get(key === '/' ? '/index.html' : key)
  if (!file || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end()
  try {
    let bytes = await readFile(file)
    if (file === files.get('/index.html')) bytes = Buffer.from(bytes.toString().replace('<head>', '<head>\n  ' + marker))
    res.writeHead(200, { 'Content-Type': types[extname(file)], 'Content-Length': bytes.length })
    res.end(bytes)
  } catch { res.writeHead(404).end() }
})

function showPage() {
  console.log(voiceMode ? '语音小歪' : '云端小歪', origin + '/')
  if (!process.argv.includes('--open')) return
  const open = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  execFile(open, [origin + '/'], { windowsHide: true }, () => {})
}
server.on('error', async err => {
  if (hub) {
    console.error('语音服务启动失败。', err.code)
    bridge.close()
    process.exitCode = 1
    return
  }
  if (err.code === 'EADDRINUSE') {
    try {
      const page = await fetch(origin, { redirect: 'error', signal: AbortSignal.timeout(3000) })
      if (page.ok && (await page.text()).includes(marker)) return showPage()
    } catch {}
    console.error('端口 ' + port + ' 已被其他程序占用，请检查后重试。')
  } else console.error('无法启动云端小歪。', err.message)
  process.exitCode = 1
})
process.on('exit', () => {
  current?.ssh.kill()
  bridge?.close()
})
function shutdown() {
  clearTimeout(idleExit)
  server.close()
  server.closeAllConnections()
  bridge?.close()
  current?.close(error(503, '模拟器已停止。'))
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, shutdown)
}

try {
  for (const path of await readdir(root, { recursive: true })) {
    if (Object.hasOwn(types, extname(path))) files.set('/' + path.split(sep).join('/'), join(root, path))
  }
  if (!files.has('/index.html')) throw new Error('dist/index.html 不存在。')
  if (!voiceMode) files.set('/sample.jpg', sample)
  server.listen(hub ? { path: 'run/web.sock' } : { port, host: '127.0.0.1' }, () => {
    bridge?.start({ warm: process.argv.includes('--warm-speech') })
    if (hub) return console.log('小歪语音已就绪。')
    resetShutdown()
    console.log('请保持此窗口打开。按 Ctrl+C 停止本机服务和云端连接。')
    showPage()
  })
} catch (err) {
  bridge?.close()
  console.error('无法读取模拟器页面，请先在 simulator 目录执行 npm run build。', err.message)
  process.exitCode = 1
}
