// Only the loopback SSH launcher injects the marker. The offline build never dials a server.
export function setupCloud({changeMode, observation, action, toast}) {
  if (!document.querySelector('meta[name="brufik-cloud"]')) return
  const $ = selector => document.querySelector(selector)
  const panel = $('#cloudPanel')
  const controls = $('#cloudControls')
  const toggle = $('#cloudToggle')
  const status = $('#cloudStatus')
  const video = $('#camera')
  const canvas = $('#sampleFrame')
  const ctx = canvas.getContext('2d', {alpha:false})
  const readAloud = $('#readAloud')
  const speech = window.speechSynthesis
  const buttons = controls.querySelectorAll('button:not(#reconnect)')
  let session, command, speaking = false
  panel.hidden = false
  readAloud.disabled = !speech
  function expand(enabled) {
    controls.hidden = !enabled
    toggle.setAttribute('aria-expanded', String(enabled))
  }
  toggle.onclick = () => expand(controls.hidden)
  if (window.innerWidth < 1120) expand(false)

  function connected(online, detail) {
    $('.online').dataset.state = online ? 'ok' : 'wait'
    $('#systemStatus').textContent = online ? '云端已连接' : '云端未连接'
    status.textContent = detail
    for (const button of buttons) button.disabled = !online
  }
  async function send(data, signal, update = true) {
    const start = performance.now()
    const response = await fetch('/api/cloud', {
      method:'POST', headers:{'Content-Type':'application/json'}, signal,
      body:JSON.stringify(data),
    })
    const reply = await response.json()
    if (!response.ok || reply.error) throw Error(reply.error || '云端请求失败')
    if (signal.aborted) throw signal.reason
    const elapsed = Math.round(performance.now() - start)
    if (update) connected(true, '往返 ' + elapsed + ' ms' + (data.type === 'frame' ? ' · 处理 ' + Math.round(reply.ms) + ' ms' : ''))
    return reply
  }
  function failure(err) {
    connected(false, '连接失败，点击重试')
    toast(err instanceof TypeError ? '本机服务已停止，请重新打开「云端小歪.cmd」' : err.message, 5000)
  }
  async function ping() {
    changeMode('manual')
    cancelCommand()
    const check = new AbortController()
    connected(false, '连接中…')
    $('#systemStatus').textContent = '连接云端中'
    $('#reconnect').disabled = true
    try {
      const result = await send({type:'ping'}, check.signal, false)
      if (!result.ready) throw Error('人脸模型未就绪')
      // Measure a round trip without counting SSH and detector startup.
      await send({type:'ping'}, check.signal)
    } catch (err) {
      if (!check.signal.aborted) failure(err)
    } finally {
      $('#reconnect').disabled = false
    }
  }
  $('#reconnect').onclick = ping
  function cancelCommand() {
    command?.abort()
    command = null
    speaking = false
    speech?.cancel()
  }
  function speak(text) {
    if (!readAloud.checked || !speech) return
    const voice = speech.getVoices().find(v => v.localService && /^zh[-_]/i.test(v.lang))
    if (!voice) {
      readAloud.checked = false
      toast('系统没有本地中文语音，已改为字幕。' + text, 4200)
      return
    }
    const line = new SpeechSynthesisUtterance(text)
    line.lang = voice.lang
    line.voice = voice
    line.onstart = () => { speaking = true }
    line.onend = line.onerror = () => { speaking = false }
    speech.speak(line)
  }
  readAloud.onchange = () => {
    if (readAloud.checked) speech?.getVoices()
    else { speech?.cancel(); speaking = false }
  }
  for (const button of controls.querySelectorAll('[data-action]')) {
    button.onclick = async () => {
      changeMode('manual')
      cancelCommand()
      const job = command = new AbortController()
      try {
        const reply = await send({type:'action', name:button.dataset.action}, job.signal)
        if (command !== job) return
        action(reply)
        speak(reply.text)
      } catch (err) {
        if (!job.signal.aborted) failure(err)
      }
    }
  }

  function stop() {
    cancelCommand()
    if (!session) return
    const old = session
    session = null
    old.abort.abort()
    clearTimeout(old.timer)
    old.stream?.getTracks().forEach(t => t.stop())
    if (old.stream && video.srcObject === old.stream) video.srcObject = null
    canvas.hidden = true
    video.hidden = false
    $('#demo').textContent = '样图跟随演示'
    $('#remote').textContent = '开启云端相机'
  }
  async function start(mode) {
    const demo = mode === 'sample'
    const run = session = {abort:new AbortController()}
    const signal = run.abort.signal
    if (window.innerWidth < 1120) expand(false)
    video.hidden = demo
    canvas.hidden = !demo
    $(demo ? '#demo' : '#remote').textContent = demo ? '停止演示' : '关闭云端相机'
    let sample, step = 0
    try {
      if (demo) {
        sample = new Image()
        sample.src = '/sample.jpg'
        await sample.decode()
      } else {
        const stream = await navigator.mediaDevices.getUserMedia({
          video:{width:{ideal:640},height:{ideal:480},facingMode:'user'}, audio:false,
        })
        if (signal.aborted) { stream.getTracks().forEach(t => t.stop()); return }
        run.stream = stream
        stream.getVideoTracks()[0].addEventListener('ended', () => {
          observation({error:'相机已断开，云端跟随已停止。'})
        }, {signal})
        video.srcObject = stream
        await video.play()
      }
    } catch {
      if (!signal.aborted) observation({error:demo ? '未找到测试图，请检查 cloud-sample.jpg。' : '未能打开相机，请检查权限及占用情况。'})
      return
    }
    async function frame() {
      if (signal.aborted) return
      const tick = performance.now()
      try {
        if (demo) {
          // Discrete test positions and a blank frame exercise tracking and loss of a face.
          const left = [65, 2, 65, 128, 65, null][Math.floor(step / 4) % 6]
          ctx.fillStyle = '#172338'
          ctx.fillRect(0,0,320,240)
          if (left !== null) ctx.drawImage(sample,left,6,190,226)
          step++
        } else {
          ctx.drawImage(video,0,0,320,240)
        }
        const jpeg = canvas.toDataURL('image/jpeg',.78).split(',')[1]
        const result = await send({type:'frame', jpeg}, signal)
        if (signal.aborted) return
        observation(result)
        // Wait for the reply before capturing the next frame. Never queue video.
        run.timer = setTimeout(frame, Math.max(0, (demo ? 450 : 250) - (performance.now() - tick)))
      } catch (err) {
        if (signal.aborted) return
        changeMode('manual')
        failure(err)
      }
    }
    frame()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && session) changeMode('manual')
  })
  window.addEventListener('pagehide', stop)
  ping()
  return {start, stop, cancelCommand, get speaking(){return speaking}}
}
