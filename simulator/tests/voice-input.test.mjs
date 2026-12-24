import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { createVoiceInput } from '../src/voice-input.js'

// Run without a browser or device: node --test tests/voice-input.test.mjs
function microphone(t, rate = 48000, worklet = false) {
  const contexts = [], tracks = [], packets = [], levels = [], errors = []
  let starts = 0, overruns = 0, Processor
  const devices = {
    async getUserMedia({ audio, video }) {
      assert.equal(video, false)
      assert.equal(audio.echoCancellation, true)
      const track = Object.assign(new EventTarget(), { stop() { this.stopped = true } })
      tracks.push(track)
      return { getTracks: () => [track], getAudioTracks: () => [track] }
    },
  }
  class Node {
    connect(target) { this.target = target }
    disconnect() { this.target = null }
  }
  class Context {
    constructor() {
      contexts.push(this)
      this.sampleRate = rate
      this.destination = new Node()
      if (worklet) this.audioWorklet = {
        async addModule(url) {
          runInNewContext(decodeURIComponent(url.split(',')[1]), {
            AudioWorkletProcessor: class {},
            registerProcessor(name, type) { Processor = type },
          })
        },
      }
    }
    async resume() {}
    async close() { this.closed = true }
    createMediaStreamSource() { return this.source = new Node() }
    createScriptProcessor(size, channels) {
      assert.equal(channels, 1)
      return this.node = new Node()
    }
  }
  class WorkletNode extends Node {
    constructor(context, name, options) {
      super()
      assert.equal(options.channelCount, 1)
      assert.equal(options.channelCountMode, 'explicit')
      context.node = this
      this.worker = new Processor()
      this.port = { close() {} }
      this.worker.port = { postMessage: data => this.port.onmessage({ data }) }
    }
  }
  for (const [key, value] of Object.entries({
    window: new EventTarget(), navigator: { mediaDevices: devices },
    AudioContext: Context, AudioWorkletNode: WorkletNode,
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }
  const input = createVoiceInput({
    onSpeechStart() { starts++ },
    onTooLong() { overruns++ },
    onAudio: bytes => packets.push(bytes),
    onLevel: level => levels.push(level),
    onError: message => errors.push(message),
  })
  t.after(() => input.stop())
  function play(ms, amplitude = 0) {
    const { node } = contexts.at(-1)
    const samples = Float32Array.from({ length: Math.round(rate * ms / 1000) },
      (_, i) => amplitude * Math.sin(2 * Math.PI * 200 * i / rate))
    for (let i = 0; i < samples.length; i += 128) {
      const chunk = samples.subarray(i, i + 128)
      if (node.worker) node.worker.process([[chunk]])
      else node.onaudioprocess({ inputBuffer: { getChannelData: () => chunk } })
    }
  }
  return {
    input, play, devices, contexts, tracks, packets, levels, errors,
    get starts() { return starts }, get overruns() { return overruns },
  }
}

for (const [rate, worklet] of [[44100, true], [48000, false], [16000, false]]) {
  test(`${rate} Hz 输入跨缓冲区连续转成 16 kHz 单声道，保留前后静音`, async t => {
    const mic = microphone(t, rate, worklet)
    const { input, play, levels, packets } = mic
    assert.equal(await input.start(), true)
    if (worklet) assert.ok(mic.contexts[0].node.worker)
    play(300)
    play(40, 0.8) // transient
    play(300)
    assert.equal(mic.starts, 0)
    play(400, 0.5)
    play(360)
    assert.equal(mic.starts, 1)
    assert.equal(packets.length, 0)
    play(240)
    assert.ok(packets[0] instanceof Uint8Array)
    assert.equal(packets[0].length, (160 + 400 + 100) * 32)
    const pcm = new DataView(packets[0].buffer)
    assert.equal(pcm.getInt16(50 * 32, true), 0)
    assert.ok(Math.abs(pcm.getInt16(160 * 32 + 20 * 2, true) - 16384) < 100)
    assert.ok(Math.abs(pcm.getInt16(160 * 32 + 60 * 2, true) + 16384) < 100)
    assert.equal(pcm.getInt16(650 * 32, true), 0)
    assert.ok(levels.every(x => x >= 0 && x <= 1))
    play(200, 0.1)
    play(600)
    assert.equal(packets.length, 2)
    assert.equal(mic.starts, 2)
  })
}

test('播放时过滤较弱的回声和瞬态声音，确认插话后能继续收音', async t => {
  const mic = microphone(t)
  const { input, play, packets } = mic
  await input.start()
  input.setPlayback(true)
  play(600, 0.04)
  play(100, 0.2)
  play(200)
  assert.equal(mic.starts, 0)
  play(180, 0.2)
  assert.equal(mic.starts, 1)
  input.setPlayback(false)
  play(300, 0.04)
  play(520)
  assert.equal(packets.length, 1)
  input.setPlayback(true)
  input.setPlayback(false)
  play(180, 0.04)
  play(600)
  assert.equal(mic.starts, 1)
})

test('插话保留轻声开头，响度短暂回落时仍能确认起声', async t => {
  const mic = microphone(t, 16000)
  const { input, play, packets } = mic
  await input.start()
  input.setPlayback(true)
  play(400)
  play(600, 0.025)
  play(60, 0.08)
  play(40, 0.05)
  assert.equal(mic.starts, 0)
  play(20, 0.08)
  assert.equal(mic.starts, 1)
  input.setPlayback(false)
  play(200, 0.1)
  play(520)
  assert.equal(packets.length, 1)
  const pcm = new DataView(packets[0].buffer)
  assert.equal(pcm.byteLength, (160 + 600 + 120 + 200 + 100) * 32)
  assert.equal(pcm.getInt16(160 * 32 + 20 * 2, true), 819)
})

test('连续说 16 秒只在停顿 520 毫秒后提交一次', async t => {
  const mic = microphone(t, 16000)
  const { input, play, packets } = mic
  await input.start()
  play(16000, 0.1)
  play(500)
  assert.equal(packets.length, 0)
  play(20)
  assert.equal(mic.starts, 1)
  assert.equal(mic.overruns, 0)
  assert.deepEqual(packets.map(p => p.length), [16100 * 32])
})

for (const ms of [29900, 30000]) {
  test(`发言 ${ms} 毫秒时静音不占用发言额度，输出最多 30 秒且不丢尾字`, async t => {
    const mic = microphone(t, 16000)
    const { input, play, packets } = mic
    await input.start()
    play(400)
    play(ms, 0.1)
    play(500)
    assert.equal(packets.length, 0)
    play(20)
    assert.equal(mic.overruns, 0)
    assert.equal(packets.length, 1)
    const pcm = new DataView(packets[0].buffer)
    assert.equal(pcm.byteLength, 30000 * 32)
    assert.equal(pcm.getInt16(pcm.byteLength - 20 * 2, true), -3277)
  })
}

test('超过 30 秒丢弃整句且只提醒一次，停顿不足时不把尾音当成新句', async t => {
  const mic = microphone(t, 16000)
  const { input, play, packets } = mic
  await input.start()
  play(30000, 0.1)
  assert.equal(mic.overruns, 0)
  play(20, 0.1)
  assert.equal(mic.overruns, 1)
  play(1800, 0.1)
  play(500)
  play(400, 0.1)
  play(520)
  assert.equal(mic.starts, 1)
  assert.equal(mic.overruns, 1)
  assert.equal(packets.length, 0)
  play(400, 0.1)
  play(520)
  assert.equal(mic.starts, 2)
  assert.deepEqual(packets.map(p => p.length), [500 * 32])
})

test('权限被拒后可重试，麦克风掉线释放设备，旧回调失效', async t => {
  const { input, devices, tracks, contexts, errors, levels, packets, play } = microphone(t)
  const open = devices.getUserMedia
  devices.getUserMedia = async () => { throw new DOMException('', 'NotAllowedError') }
  assert.equal(await input.start(), false)
  assert.match(errors[0], /权限/)
  assert.ok(contexts[0].closed)
  devices.getUserMedia = open
  assert.ok(await input.start())
  assert.ok(await input.start())
  assert.equal(tracks.length, 1)
  play(300, 0.1)
  tracks[0].dispatchEvent(new Event('ended'))
  assert.ok(tracks[0].stopped && contexts[1].closed)
  assert.match(errors[1], /断开/)
  assert.equal(contexts[1].node.target, null)
  play(600)
  assert.equal(packets.length, 0)
  assert.equal(levels.at(-1), 0)
})

test('等待授权时关闭，迟到的流立即释放且不会覆盖新会话', async t => {
  const { input, devices, tracks, contexts, errors } = microphone(t)
  const open = devices.getUserMedia
  let approve
  devices.getUserMedia = options => new Promise(resolve => { approve = () => resolve(open(options)) })
  const pending = input.start()
  input.stop()
  assert.equal(await pending, false)
  devices.getUserMedia = open
  assert.ok(await input.start())
  approve()
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(contexts[0].closed && tracks[1].stopped)
  assert.ok(!contexts[1].closed && !tracks[0].stopped)
  window.dispatchEvent(new Event('pagehide'))
  assert.ok(contexts[1].closed && tracks[0].stopped)
  assert.deepEqual(errors, [])
})
