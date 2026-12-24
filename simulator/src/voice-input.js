const RATE = 16000
const FRAME = RATE / 50 // 20 ms, independent of the audio device and callback size
const MAX_FRAMES = 30 * 50

// Keep the worklet inside the bundle so the standalone HTML needs no fetch.
// Web Audio mixes to one input channel. The output is left silent.
const processor = `
registerProcessor('voice-input', class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunk = new Float32Array(1024)
    this.used = 0
  }
  process(inputs) {
    const samples = inputs[0][0]
    if (samples) {
      for (const sample of samples) {
        this.chunk[this.used++] = sample
        if (this.used === this.chunk.length) {
          this.port.postMessage(this.chunk, [this.chunk.buffer])
          this.chunk = new Float32Array(1024)
          this.used = 0
        }
      }
    }
    return true
  }
})`

async function captureNode(context, signal, receive, fail) {
  if (context.audioWorklet && globalThis.AudioWorkletNode) {
    try {
      // Chrome can reject blob:null URLs when opened directly from disk.
      await context.audioWorklet.addModule('data:text/javascript;charset=utf-8,' + encodeURIComponent(processor))
      if (signal.aborted) return
      const node = new AudioWorkletNode(context, 'voice-input', {
        channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1],
      })
      node.port.onmessage = event => receive(event.data)
      node.onprocessorerror = fail
      return node
    } catch (error) {
      // Older browsers and restrictive page policies may disallow inline worklets.
      if (signal.aborted) return
      if (!context.createScriptProcessor) throw error
    }
  }
  const node = context.createScriptProcessor(1024, 1, 1)
  node.onaudioprocess = event => receive(event.inputBuffer.getChannelData(0))
  return node
}

// Integrate fractional samples across packet boundaries using integer time
// units. In particular, 44.1 kHz input must not drift by rounding each packet.
function resample(rate, onFrame) {
  let frame = new Float32Array(FRAME), used = 0, remaining = rate, sum = 0
  return samples => {
    for (const sample of samples) {
      let units = RATE
      while (units > 0) {
        const take = Math.min(units, remaining)
        sum += sample * take
        units -= take
        remaining -= take
        if (remaining === 0) {
          frame[used++] = sum / rate
          remaining = rate
          sum = 0
          if (used === FRAME) {
            onFrame(frame)
            frame = new Float32Array(FRAME)
            used = 0
          }
        }
      }
    }
  }
}

function pcm16(frames) {
  const bytes = new Uint8Array(frames.length * FRAME * 2)
  const view = new DataView(bytes.buffer)
  let offset = 0
  for (const frame of frames) {
    for (const value of frame) {
      const sample = Math.max(-1, Math.min(1, value))
      view.setInt16(offset, Math.round(sample * (sample < 0 ? 32768 : 32767)), true)
      offset += 2
    }
  }
  return bytes
}

function detectSpeech({ onLevel, onSpeechStart, onAudio, onTooLong }) {
  let frames = [], active = false, loud = 0, quiet = 0, floor = 0.003
  let preRoll = 0, discarding = false
  let playing = false, echoTail = 0

  function setPlayback(value) {
    if (playing === value) return
    playing = value
    echoTail = playing ? 0 : 10 // keep the stricter gate for 200 ms of room echo
    if (playing && !active) {
      frames = []
      loud = 0
    }
  }

  function push(frame) {
    let energy = 0, crossings = 0
    for (let i = 0; i < frame.length; i++) {
      energy += frame[i] ** 2
      if (i && (frame[i] < 0) !== (frame[i - 1] < 0)) crossings++
    }
    const rms = Math.sqrt(energy / frame.length)
    const guarded = playing || echoTail > 0
    if (echoTail > 0) echoTail--
    onLevel?.(Math.min(1, rms * 8))

    quiet = rms < Math.max(0.007, floor * 1.7) ? quiet + 1 : 0
    if (!discarding) frames.push(frame)
    if (!active) {
      // Require several voiced frames, rejecting clicks, DC and broadband hiss.
      // Playback requires a stronger onset, but let a syllable soften a little.
      const playbackGate = loud ? 0.032 : 0.04
      const threshold = Math.max(guarded ? playbackGate : 0.012, floor * 3)
      if (rms >= threshold && crossings >= 2 && crossings < 120) {
        loud++
      } else {
        loud = 0
        if (!guarded) floor += 0.04 * (Math.min(0.02, rms) - floor)
      }
      // During playback the louder onset may come several syllables late.
      // Retain up to 800 ms of soft speech, clearing it after 160 ms of silence.
      const history = guarded && quiet < 8 ? 40 : 8
      while (frames.length > loud + history) frames.shift()
      if (loud < (guarded ? 6 : 4)) return
      active = true
      preRoll = frames.length - loud
      loud = 0
      onSpeechStart?.()
    }

    // Measure from first to last voiced frame. Neither the pre-roll nor the
    // silence needed to confirm an ending counts against the 30 s allowance.
    const end = frames.length - quiet
    if (!discarding && end - preRoll > MAX_FRAMES) {
      discarding = true
      frames = []
      onTooLong?.()
    }
    if (quiet < 26) return // 520 ms of silence also re-arms after an overrun

    // Keep up to 100 ms of trailing silence. Trim padding first near the limit.
    const start = Math.max(0, end - MAX_FRAMES)
    const audio = discarding ? null : pcm16(frames.slice(start, Math.min(end + 5, start + MAX_FRAMES)))
    frames = []
    active = discarding = false
    quiet = 0
    if (audio) onAudio(audio)
  }
  return { push, setPlayback }
}

function microphoneError(error) {
  switch (error.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return '未获得麦克风权限，请在浏览器和系统设置中允许访问。'
    case 'NotFoundError':
      return '未找到麦克风，请连接后重试。'
    default:
      return '无法打开麦克风，请检查设备是否被占用或已断开。'
  }
}

export function createVoiceInput({ onAudio, onSpeechStart, onLevel, onError, onTooLong }) {
  let session = null, playing = false

  function stop() {
    const old = session
    if (!old) return
    session = null
    old.controller.abort()
    old.source?.disconnect()
    old.node?.disconnect()
    old.node?.port?.close()
    old.stream?.getTracks().forEach(track => track.stop())
    old.context?.close().catch(() => {})
    onLevel?.(0)
  }

  function setPlayback(value) {
    playing = Boolean(value)
    session?.detector.setPlayback(playing)
  }

  async function open(run) {
    const { signal } = run.controller
    function fail(message) {
      if (!signal.aborted) {
        stop()
        onError?.(message)
      }
      return false
    }
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Context || !globalThis.navigator?.mediaDevices?.getUserMedia) {
      return fail('麦克风不可用，请用支持录音的浏览器通过 HTTPS 或 localhost 打开。')
    }
    try {
      const context = run.context = new Context()
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      })
      if (signal.aborted) {
        stream.getTracks().forEach(track => track.stop())
        return false
      }
      run.stream = stream
      const track = stream.getAudioTracks()[0]
      const disconnected = () => fail('麦克风连接已断开，请重新连接。')
      if (!track || track.readyState === 'ended') return disconnected()
      track.addEventListener('ended', disconnected, { signal })
      await context.resume()
      if (signal.aborted) return false
      const receive = resample(context.sampleRate, frame => {
        if (!signal.aborted) run.detector.push(frame)
      })
      const node = await captureNode(context, signal, receive, () => fail('录音中断，请重新开启麦克风。'))
      if (signal.aborted) return false
      run.node = node
      run.source = context.createMediaStreamSource(stream)
      run.source.connect(node)
      node.connect(context.destination)
      return true
    } catch (error) {
      return fail(microphoneError(error))
    }
  }

  async function start() {
    if (session) return session.ready
    const run = session = {
      controller: new AbortController(),
      detector: detectSpeech({ onAudio, onSpeechStart, onLevel, onTooLong }),
    }
    run.detector.setPlayback(playing)
    const { signal } = run.controller
    window.addEventListener('pagehide', stop, { signal })
    const cancelled = new Promise(resolve => signal.addEventListener('abort', () => resolve(false)))
    run.ready = Promise.race([open(run), cancelled])
    return run.ready
  }

  return { start, stop, setPlayback }
}
