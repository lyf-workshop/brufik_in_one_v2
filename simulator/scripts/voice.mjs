import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { serveWindows } from './win-link.mjs'

const file = path => fileURLToPath(new URL(path, import.meta.url))
const failure = (message, status = 502) => Object.assign(new Error(message), { status })

// Each worker has a single warm process, a startup handshake and numbered requests.
function worker(command, args, message, { startup = 20000, remote = false, cwd, idleMs = 300000, timeout = 20000 } = {}) {
  let link, sequence = 0
  function start() {
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
    const pending = new Map()
    const ready = Promise.withResolvers()
    const connection = link = { child, ready: ready.promise, pending, close, idle }
    const boot = setTimeout(close, startup)
    let timer
    function idle() {
      clearTimeout(timer)
      if (!pending.size && connection === link) timer = setTimeout(close, idleMs)
    }
    function close() {
      if (connection !== link) return
      link = undefined
      clearTimeout(timer)
      clearTimeout(boot)
      child.stdin.destroy()
      child.kill()
      ready.reject(failure(message))
      for (const job of pending.values()) job.reject(failure(message))
      pending.clear()
    }
    child.on('error', close)
    child.on('close', close)
    child.stdin.on('error', close)
    const lines = createInterface({ input: child.stdout })
    lines.on('error', close)
    lines.on('line', line => {
      let reply
      try { reply = JSON.parse(line) } catch { return close() }
      if (reply?.type === 'ready') {
        clearTimeout(boot)
        ready.resolve()
        idle()
        return
      }
      const job = pending.get(reply?.id)
      if (!job) return // late answer to an interrupted turn
      if (reply.error === 'model' && remote) job.reject(failure('OpenClaw 模型配置已变更，请检查 Sol 和备用模型。'))
      else if (reply.error) job.reject(failure(message))
      else job.resolve(reply)
    })
    return connection
  }

  return {
    async run(data, signal) {
      signal.throwIfAborted()
      const conn = link ?? start()
      // The initial ASR download can be slow. Release a disconnected HTTP request
      // immediately, without killing startup for another tab.
      const aborted = Promise.withResolvers()
      const onAbort = () => aborted.reject(signal.reason)
      signal.addEventListener('abort', onAbort, { once: true })
      try {
        await Promise.race([conn.ready, aborted.promise])
      } finally {
        signal.removeEventListener('abort', onAbort)
      }
      signal.throwIfAborted()
      if (link !== conn) throw failure(message)
      if (!data) return
      if (conn.pending.size >= 2) throw failure('小歪正忙，请稍后再试。', 429)
      const job = Promise.withResolvers()
      const id = ++sequence
      conn.pending.set(id, job)
      conn.idle()
      const timer = setTimeout(conn.close, remote ? 65000 : timeout)
      const cancel = () => {
        if (remote && conn === link) conn.child.stdin.write(JSON.stringify({ id, cancel: true }) + '\n')
        job.reject(signal.reason)
      }
      signal.addEventListener('abort', cancel, { once: true })
      try {
        conn.child.stdin.write(JSON.stringify({ id, ...data }) + '\n')
        return await job.promise
      } finally {
        signal.removeEventListener('abort', cancel)
        clearTimeout(timer)
        conn.pending.delete(id)
        conn.idle()
      }
    },
    close: () => link?.close(),
  }
}

const ssh = [
  '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'UpdateHostKeys=no',
  '-o', 'ClearAllForwardings=yes', '-o', 'ForwardAgent=no', '-o', 'ConnectTimeout=10',
  '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=2', 'tencent-cloud',
]
const launcher = 'sh "$HOME/.local/share/xiaowai-voice/current/scripts/run-hub.sh" '

function gateway(hub, { deskbot = false } = {}) {
  const script = readFileSync(file('./openclaw-voice.mjs'), 'utf8')
  const message = '腾讯云 OpenClaw 未能回复，请检查 SSH 和网关后重试。'
  const args = ['--input-type=module', '-e', script]
  if (deskbot) args.push('--', '--deskbot')
  if (hub) return worker(process.execPath, args, message, {
    cwd: join(homedir(), '.local/share/pnpm/global/5/node_modules/openclaw'), remote: true, idleMs: 45000,
  })
  const command = [
    'set -eu',
    'pid=$(systemctl --user show openclaw-gateway.service --property=MainPID --value)',
    'node=$(readlink "/proc/$pid/exe")',
    'cd "$HOME/.local/share/pnpm/global/5/node_modules/openclaw"',
    'exec "$node" --input-type=module -e ' + "'" + script.replaceAll("'", "'\\''") + "'",
  ].join('; ')
  return worker('ssh', [...ssh, command], message, { remote: true })
}

function validText(value) {
  return typeof value === 'string' && value.trim() && value.length <= 400
}

export function parseVoice(input) {
  const { type, audio, text, history = [] } = input ?? {}
  if (type === 'prepare') return { type }
  if (type === 'recognize' && typeof audio === 'string' && audio.length <= 1280000) {
    const bytes = Buffer.from(audio, 'base64')
    if (bytes.length > 0 && bytes.length % 2 === 0 && bytes.toString('base64') === audio) return { type, audio }
  }
  if (type === 'speak' && validText(text)) return { type, text: text.trim() }
  if (type === 'chat' && validText(text) && Array.isArray(history) && history.length <= 4 &&
      history.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(validText))) {
    const prompt = [
      '你叫小歪，是桌面陪伴机器人。请用自然的中文口语直接回答最新一句，尽量控制在两句、80字内。',
      '回答会朗读，不要用 Markdown、表情或动作描写。你只能聊天，不宣称执行过实际操作。',
      '最近几轮对话，每组依次为用户和小歪的话：' + JSON.stringify(history),
      '用户最新一句：' + JSON.stringify(text.trim()),
    ].join('\n')
    return { type, prompt }
  }
  throw failure('无效的语音或文字请求。', 400)
}

function localWindows() {
  // Explorer may resolve python.exe to the Store alias before the Miniconda installation.
  const sameEnv = join(dirname(process.execPath), 'python.exe')
  const python = process.env.XIAOWAI_PYTHON || (existsSync(sameEnv) ? sameEnv : 'python')
  const asr = worker(python, ['-B', '-u', file('../speech/worker.py')],
    '本地识别不可用，请检查 Python 和 SenseVoice 模型。', { startup: 600000 })
  const tts = worker('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', file('../tts/worker.ps1')],
    '本地朗读不可用，请检查 Windows 普通话桌面语音。')
  const jobs = { recognize: asr, speak: tts }
  return {
    warm(signal) {
      // Load the local voices without opening a microphone or submitting audio.
      for (const job of Object.values(jobs)) job.run(null, signal).catch(() => {})
    },
    run: (type, data, signal) => jobs[type].run(data, signal),
    close() { asr.close(); tts.close() },
  }
}

// This SSH session is a private, outbound connection. The remote end can
// request speech conversion only. The browser alone can open the microphone.
function registerWindows(windows) {
  let child, retry, stopped = false
  async function connect() {
    child = spawn('ssh', [...ssh, launcher + 'link'], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
    })
    child.on('error', () => child.stdout.destroy())
    try {
      await serveWindows(child.stdout, child.stdin, windows.run)
    } finally {
      child.kill()
      if (!stopped) retry = setTimeout(connect, 10000)
    }
  }
  void connect()
  return () => {
    stopped = true
    clearTimeout(retry)
    child?.kill()
  }
}

function cloudSpeech(hub) {
  function speechWorker(type, path) {
    const error = 'Windows 与腾讯云备用语音都不可用，请检查网络或模型缓存。'
    const options = { idleMs: 30000, timeout: 60000 }
    if (hub) return worker('python3', ['-B', '-u', file(path), '--offline'], error, options)
    return worker('ssh', [...ssh, launcher + type], error, options)
  }
  const jobs = {
    recognize: speechWorker('recognize', '../speech/worker.py'),
    speak: speechWorker('speak', '../tts/linux_worker.py'),
  }
  return {
    run: (type, data, signal) => jobs[type].run(data, signal),
    close() { jobs.recognize.close(); jobs.speak.close() },
  }
}

export async function routeSpeech(windows, backup, type, data, signal) {
  signal.throwIfAborted()
  let result, provider = 'windows'
  try {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(4500)])
    result = await windows.run(type, data, deadline)
  } catch {
    // A user interruption is not a failed recognition. Never upload it for a retry.
    signal.throwIfAborted()
    provider = 'tencent'
    result = await backup.run(type, data, signal)
  }
  signal.throwIfAborted()
  if (type === 'speak') return { audio: result.audio, provider }
  if (result.text.length > 400) throw failure('这句话太长，请分成两句再试。', 400)
  return { text: result.text, provider }
}

export function createVoiceBridge(link) {
  const hub = Boolean(link)
  const windows = link ?? localWindows()
  const backup = cloudSpeech(hub)
  const sol = gateway(hub)
  const deskbotModel = hub ? gateway(hub, { deskbot: true }) : null
  let disconnect
  return {
    start({ warm = false } = {}) {
      if (!hub && process.platform === 'win32') {
        if (warm) windows.warm(AbortSignal.timeout(20000))
        disconnect = registerWindows(windows)
      }
    },
    async handle({ type, ...data }, signal, { deskbot = false } = {}) {
      const model = deskbot ? deskbotModel : sol
      if (type === 'prepare') {
        if (hub && !link.online) {
          // Overlap cold start with the microphone prompt and first utterance.
          backup.run('recognize', null, signal).catch(() => {})
        } else if (!hub) {
          windows.warm(signal)
        }
        await model.run(null, signal)
        return { ready: true, preferred: hub && !link.online ? 'tencent' : 'windows' }
      }
      if (type === 'recognize' || type === 'speak') {
        return routeSpeech(windows, backup, type, data, signal)
      }
      if (type === 'chat') {
        if (hub && !link.online) backup.run('speak', null, signal).catch(() => {})
        const { text } = await model.run(data, signal)
        return { text: text.length > 400 ? text.slice(0, 399) + '…' : text }
      }
      throw failure('不支持的操作。', 400)
    },
    close() {
      disconnect?.()
      windows.close()
      backup.close()
      sol.close()
      deskbotModel?.close()
    },
  }
}
