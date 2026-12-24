import { createVoiceInput } from './voice-input.js'

async function request(type, body, signal) {
  const response = await fetch('/api/voice', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, ...body }), signal,
  })
  const result = await response.json()
  signal.throwIfAborted()
  if (!response.ok) throw Error(result.error || '请检查语音服务。')
  return result
}

function encode(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return btoa(binary)
}

export function setupVoice() {
  const $ = selector => document.querySelector(selector)
  const mode = $('meta[name="brufik-voice"]')?.content
  if (!mode) return
  if (mode === 'hub') $('#voicePolicy').textContent = '云端入口 · 音频经腾讯云转发或处理'
  const route = { recognize: '自动', speak: '自动' }
  function updateRoute(task, provider) {
    route[task] = provider === 'windows' ? 'Windows' : '腾讯云'
    $('#voiceRoute').textContent = '识别 ' + route.recognize + ' · 朗读 ' + route.speak
  }
  const toggle = $('#voiceToggle'), interrupt = $('#interrupt'), state = $('#voiceState')
  const log = $('#voiceLog'), welcome = $('#voiceWelcome'), clear = $('#clearVoice')
  const field = $('#voiceText'), send = $('#voiceForm button'), error = $('#voiceError')
  const history = []
  let session, turn, output, analyser, source
  const samples = new Float32Array(512)

  const input = createVoiceInput({
    onSpeechStart() {
      cancelTurn()
      state.textContent = '正在听你说…'
    },
    onAudio: bytes => ask({ audio: encode(bytes) }),
    onTooLong() {
      cancelTurn()
      warn('单次发言请控制在 30 秒以内。刚才这段已丢弃，请停顿后分句说。')
    },
    onLevel: value => toggle.style.setProperty('--level', (value * 100).toFixed(1) + '%'),
    onError: message => { stop(); warn(message) },
  })

  function warn(message) {
    error.hidden = !message
    error.textContent = message
  }

  function idle() {
    state.textContent = session ? '正在听' : '麦克风已关闭'
    interrupt.disabled = true
  }

  function cancelTurn() {
    turn?.abort()
    turn = null
    if (source) {
      source.onended = null
      source.stop()
      source.disconnect()
      source = null
    }
    input.setPlayback(false)
    idle()
    warn('')
  }

  function stop() {
    session?.abort()
    session = null
    input.stop()
    cancelTurn()
    toggle.setAttribute('aria-pressed', 'false')
    $('#voiceToggle span').textContent = '开始对话'
    if (output) {
      output.close().catch(() => {})
      output = analyser = null
    }
  }

  function unlockAudio() {
    if (!output) {
      output = new AudioContext()
      analyser = output.createAnalyser()
      analyser.fftSize = samples.length
      analyser.connect(output.destination)
    }
    return output.resume()
  }

  async function play(audio, signal) {
    const wave = Uint8Array.from(atob(audio), char => char.charCodeAt(0))
    const decoded = await output.decodeAudioData(wave.buffer)
    signal.throwIfAborted()
    source = output.createBufferSource()
    source.buffer = decoded
    source.connect(analyser)
    source.onended = () => {
      if (signal.aborted) return
      source.disconnect()
      source = null
      input.setPlayback(false)
      turn = null
      idle()
    }
    input.setPlayback(true)
    source.start()
    state.textContent = '正在说话'
  }

  function caption(role, text) {
    welcome.hidden = true
    clear.disabled = false
    const line = document.createElement('p')
    line.className = role
    line.textContent = text
    log.append(line)
    if (log.children.length > 81) log.children[1].remove()
    log.scrollTop = log.scrollHeight
  }

  async function ask({ text, audio }) {
    cancelTurn()
    turn = new AbortController()
    const { signal } = turn
    interrupt.disabled = false
    try {
      if (audio) {
        state.textContent = '正在识别'
        const heard = await request('recognize', { audio }, signal)
        updateRoute('recognize', heard.provider)
        text = heard.text.trim()
        if (!text) throw Error('没有听清，请再说一次。')
      }
      caption('user', text)
      state.textContent = '正在思考'
      const reply = await request('chat', { text, history }, signal)
      caption('assistant', reply.text)
      history.push([text, reply.text])
      if (history.length > 4) history.shift()
      state.textContent = '准备朗读'
      const speech = await request('speak', { text: reply.text }, signal)
      updateRoute('speak', speech.provider)
      await play(speech.audio, signal)
    } catch (err) {
      if (signal.aborted) return
      cancelTurn()
      warn(err instanceof TypeError ? '请检查本机语音服务是否正在运行。' : err.message)
    }
  }

  toggle.onclick = async () => {
    if (session) return stop()
    cancelTurn()
    session = new AbortController()
    const { signal } = session
    toggle.setAttribute('aria-pressed', 'true')
    $('#voiceToggle span').textContent = '结束对话'
    state.textContent = '正在准备语音和连接…'
    try {
      await Promise.all([unlockAudio(), request('prepare', {}, signal)])
      signal.throwIfAborted()
      state.textContent = '正在打开麦克风…'
      if (await input.start() && !signal.aborted && !turn) idle()
    } catch (err) {
      if (signal.aborted) return
      stop()
      warn(err instanceof TypeError ? '请检查本机语音服务。' : err.message)
    }
  }
  interrupt.onclick = cancelTurn
  clear.onclick = () => {
    stop()
    field.value = ''
    send.disabled = true
    history.length = 0
    log.replaceChildren(welcome)
    welcome.hidden = false
    clear.disabled = true
  }
  field.oninput = () => { send.disabled = !field.value.trim() }
  $('#voiceForm').onsubmit = event => {
    event.preventDefault()
    const text = field.value.trim()
    if (!text) return
    field.value = ''
    send.disabled = true
    unlockAudio().catch(() => warn('请允许浏览器播放音频。'))
    void ask({ text })
  }

  function panel(chat) {
    if (!chat) stop()
    $('aside').dataset.panel = chat ? 'chat' : 'controls'
    $('#chatTab').setAttribute('aria-pressed', String(chat))
    $('#controlsTab').setAttribute('aria-pressed', String(!chat))
    $('#voicePanel').hidden = !chat
  }
  $('#chatTab').onclick = () => panel(true)
  $('#controlsTab').onclick = () => panel(false)
  window.addEventListener('pagehide', stop)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop()
  })
  $('#voiceTabs').hidden = false
  $('#guide').content.querySelector('#voiceGuide').hidden = false
  $('#systemStatus').textContent = 'OpenClaw · GPT-6 Sol'
  toggle.disabled = false
  panel(true)

  return {
    get mouth() {
      if (!source) return 0
      analyser.getFloatTimeDomainData(samples)
      let power = 0
      for (const sample of samples) power += sample * sample
      return Math.min(1, Math.sqrt(power / samples.length) * 9)
    },
  }
}
