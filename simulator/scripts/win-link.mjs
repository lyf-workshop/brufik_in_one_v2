import { once } from 'node:events'
import { createServer } from 'node:net'

// The SSH connection is outbound from Windows. Only the two voice operations
// travel back over it. Never pass arbitrary command or provider fields through.
const MAX_PCM = 1_280_000 // 30 seconds of 16 kHz mono PCM16, Base64 encoded
const MAX_WAV = 8 * 1024 * 1024
const validId = id => Number.isSafeInteger(id) && id > 0

function decode(audio, limit) {
  if (typeof audio !== 'string' || !audio.length || audio.length > limit) return
  const bytes = Buffer.from(audio, 'base64')
  if (bytes.length % 2 === 0 && bytes.toString('base64') === audio) return bytes
}

function request(type, { audio, text } = {}) {
  if (type === 'recognize' && decode(audio, MAX_PCM)) return { audio }
  if (type === 'speak' && typeof text === 'string' && text.length <= 400 && text.trim()) return { text }
  throw Error('Windows 语音请求无效。')
}

function result(type, { text, audio }) {
  if (type === 'recognize' && typeof text === 'string' && text.length <= 400) return { text }
  if (type === 'speak') {
    const wav = decode(audio, MAX_WAV)
    if (wav?.length > 44 && wav.toString('ascii', 0, 4) === 'RIFF' && wav.readUInt32LE(4) === wav.length - 8 &&
        wav.toString('ascii', 8, 16) === 'WAVEfmt ' && wav.readUInt32LE(16) === 16 && wav.readUInt16LE(20) === 1 &&
        wav.readUInt16LE(22) === 1 && wav.readUInt32LE(24) === 16000 &&
        wav.readUInt16LE(34) === 16 && wav.toString('ascii', 36, 40) === 'data' &&
        wav.readUInt32LE(40) === wav.length - 44) return { audio }
  }
  throw Error('Windows 语音处理失败。')
}

// Bound even unterminated input. Never wait for a stalled SSH writer to drain.
function channel(input, output, server, receive, onClose) {
  const limit = (server ? MAX_WAV : MAX_PCM) + 4096
  const deadline = () => setTimeout(close, 9000)
  let tail = '', closed = false, expiry = deadline()
  const heartbeat = server && setInterval(() => send({ type: 'ping' }), 3000)
  function close() {
    if (closed) return
    closed = true
    clearTimeout(expiry)
    clearInterval(heartbeat)
    input.destroy()
    output.destroy()
    onClose()
  }
  function send(message) {
    if (closed) return
    if (output.destroyed || output.writableLength > (server ? MAX_PCM : MAX_WAV) + 4096) return close()
    output.write(JSON.stringify(message) + '\n')
  }
  input.on('error', close).on('end', close).on('close', close)
  if (output !== input) output.on('error', close).on('finish', close).on('close', close)
  input.setEncoding('utf8').on('data', chunk => {
    try {
      const parts = chunk.split('\n')
      for (let i = 0; i < parts.length && !closed; i++) {
        if (tail.length + parts[i].length > limit) return close()
        tail += parts[i]
        if (i === parts.length - 1) break
        const packet = JSON.parse(tail)
        tail = ''
        if (packet.type === (server ? 'pong' : 'ping')) {
          clearTimeout(expiry)
          expiry = deadline()
          if (!server) send({ type: 'pong' })
        } else receive(packet)
      }
    } catch { close() }
  })
  return { send, close }
}

export async function listenWindows(path) {
  let current, sequence = 0
  const server = createServer(socket => {
    if (current) return socket.destroy()
    const pending = new Map()
    const link = channel(socket, socket, true, packet => {
      if (packet.type === 'ready') link.ready = true
      else pending.get(packet.id)?.resolve(packet)
    }, () => {
      current = undefined
      for (const job of pending.values()) job.reject(Error('Windows 语音连接已断开。'))
    })
    current = { link, pending }
  })
  await once(server.listen({ path }), 'listening')
  return {
    get online() { return Boolean(current?.link.ready) },
    async run(type, data, signal) {
      signal?.throwIfAborted()
      if (!current?.link.ready) throw Error('Windows 语音离线。')
      const { link, pending } = current
      if (pending.size >= 2) throw Error('Windows 语音繁忙。')
      const packet = request(type, data)
      const id = ++sequence
      const job = Promise.withResolvers()
      pending.set(id, job)
      const cancel = () => {
        job.reject(signal?.reason ?? Error('Windows 语音超时。'))
        link.send({ id, type: 'cancel' })
      }
      const timeout = setTimeout(cancel, 4000)
      signal?.addEventListener('abort', cancel, { once: true })
      try {
        link.send({ id, type, ...packet })
        return result(type, await job.promise)
      } finally {
        clearTimeout(timeout)
        signal?.removeEventListener('abort', cancel)
        pending.delete(id)
      }
    },
    close() {
      current?.link.close()
      return new Promise(resolve => server.close(resolve))
    },
  }
}

export async function serveWindows(readable, writable, handle) {
  const running = new Map()
  const done = Promise.withResolvers()
  const link = channel(readable, writable, false, packet => {
    const { id, type } = packet
    if (!validId(id)) return link.close()
    if (type === 'cancel') return running.get(id)?.abort()
    if (running.has(id)) return link.close()
    if (running.size >= 2) return link.send({ id, error: true })
    const controller = new AbortController()
    running.set(id, controller)
    const { signal } = controller
    async function run() {
      try {
        const reply = await handle(type, request(type, packet), signal)
        if (!signal.aborted) link.send({ id, ...result(type, reply) })
      } catch {
        if (!signal.aborted) link.send({ id, error: true })
      } finally {
        running.delete(id)
      }
    }
    void run()
  }, () => {
    for (const controller of running.values()) controller.abort()
    done.resolve()
  })
  link.send({ type: 'ready' })
  return done.promise
}
