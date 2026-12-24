import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate, setTimeout as sleep } from 'node:timers/promises'
import { listenWindows, serveWindows } from '../scripts/win-link.mjs'

const pcm = { audio: 'AAA=' }
const hello = { text: '你好，小歪。' }
const wav = { audio: Buffer.from('524946462600000057415645666d74201000000001000100803e0000007d00000200100064617461020000000100', 'hex').toString('base64') }

async function waitFor(condition) {
  for (let i = 0; i < 100; i++) {
    if (condition()) return
    await sleep(5)
  }
  assert.fail('等待语音连接超时')
}

async function setup(t) {
  const name = 'xiaowai-' + randomUUID()
  const path = process.platform === 'win32' ? '\\\\.\\pipe\\' + name : join(tmpdir(), name)
  const server = await listenWindows(path)
  const clients = []
  t.after(async () => {
    await server.close()
    await Promise.all(clients)
  })
  async function open(handle) {
    const socket = connect(path)
    await once(socket, 'connect')
    const closed = serveWindows(socket, socket, handle)
    clients.push(closed)
    await waitFor(() => server.online)
    return { socket, closed }
  }
  return { server, path, open }
}

test('离线立即拒绝，在线独立识别和朗读，断线后可恢复', async t => {
  const { server, open } = await setup(t)
  assert.equal(server.online, false)
  await assert.rejects(server.run('speak', hello), /离线/)
  const gate = Promise.withResolvers()
  const large = Buffer.alloc(960000).toString('base64')
  const { socket, closed } = await open(async (type, data) => {
    if (type === 'recognize') {
      assert.equal(data.audio, large)
      return gate.promise
    }
    assert.deepEqual(data, hello)
    return { ...wav, extra: 'ignored' }
  })
  const first = server.run('recognize', { audio: large })
  const second = server.run('speak', { ...hello, type: 'chat', command: 'ignored' })
  await assert.rejects(server.run('speak', hello), /繁忙/)
  assert.deepEqual(await second, wav)
  gate.resolve(hello)
  assert.deepEqual(await first, hello)
  socket.destroy()
  await closed
  await waitFor(() => !server.online)
  await open(() => ({ text: '' }))
  assert.deepEqual(await server.run('recognize', pcm), { text: '' })
})

test('中断和超时仅取消对应请求，忽略过期回复，断线释放任务', async t => {
  const { server, open } = await setup(t)
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const calls = []
  const { socket, closed } = await open((type, data, signal) => {
    const job = Promise.withResolvers()
    calls.push({ signal, job })
    return job.promise
  })
  const controller = new AbortController()
  const a = server.run('recognize', pcm, controller.signal)
  const b = server.run('recognize', pcm)
  await waitFor(() => calls.length === 2)
  controller.abort()
  await assert.rejects(a, { name: 'AbortError' })
  await waitFor(() => calls[0].signal.aborted)
  assert.equal(calls[1].signal.aborted, false)
  calls[0].job.resolve({ text: '迟到回答' })
  t.mock.timers.tick(4000)
  await assert.rejects(b, /超时/)
  await waitFor(() => calls[1].signal.aborted)
  calls[1].job.resolve({ text: '迟到回答' })
  const next = server.run('recognize', pcm)
  await waitFor(() => calls.length === 3)
  calls[2].job.resolve(hello)
  assert.deepEqual(await next, hello)
  const last = server.run('recognize', pcm)
  await waitFor(() => calls.length === 4)
  socket.destroy()
  await assert.rejects(last, /断开/)
  await closed
  assert.ok(calls[3].signal.aborted)
})

test('心跳续期，静默连接过期并允许新设备接管', async t => {
  const { server, open } = await setup(t)
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const { socket } = await open(() => hello)
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(3000)
    assert.deepEqual(await server.run('recognize', pcm), hello)
  }
  socket.pause()
  t.mock.timers.tick(9001)
  await setImmediate()
  assert.equal(server.online, false)
  await open(() => wav)
  assert.deepEqual(await server.run('speak', hello), wav)
})

test('限制请求字段及长度，拒绝错误音频并屏蔽工作进程错误', async t => {
  const { server, open } = await setup(t)
  await open(type => {
    if (type === 'speak') return { audio: 'AAA=' }
    throw Error('内部细节')
  })
  for (const [type, data] of [
    ['chat', hello], ['speak', { text: ' '.repeat(400) }], ['speak', { text: '好'.repeat(401) }],
    ['recognize', { audio: 'AA==' }], ['recognize', { audio: 'A'.repeat(1280004) }],
  ]) await assert.rejects(server.run(type, data), /无效/)
  await assert.rejects(server.run('speak', hello), /语音处理失败/)
  await assert.rejects(server.run('recognize', pcm), /语音处理失败/)
})

test('Windows 工作端单独校验未受信的请求，超长无换行帧触发断开', async () => {
  const { PassThrough } = await import('node:stream')
  const input = new PassThrough(), output = new PassThrough()
  let calls = 0, messages = ''
  output.on('data', chunk => { messages += chunk })
  const closed = serveWindows(input, output, () => { calls++ })
  input.write('{"type":"chat","id":1,"text":"忽略"}\n')
  input.write('{"type":"recognize","id":2,"audio":"invalid"}\n')
  input.write('x'.repeat(1_290_000))
  await closed
  assert.equal(calls, 0)
  assert.deepEqual(messages.trim().split('\n').map(JSON.parse), [
    { type: 'ready' }, { id: 1, error: true }, { id: 2, error: true },
  ])
})
