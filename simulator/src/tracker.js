import { visionAssets } from './assets.js'

// Use the original video coordinates throughout. Mirroring belongs to the preview.
const clamp = n => Math.max(0, Math.min(1, n))
const degrees = radians => Math.round(radians * 1800 / Math.PI) / 10
const noFace = () => ({ found: false, x: 0.5, y: 0.5, looking: false, yaw: 0, pitch: 0, box: null })

// Port of service/src/deskbot_server/vision/geometry.py. Measure projections in
// pixels so the camera's aspect ratio doesn't skew the iris or head angles.
function projection(a, b, p, width, height) {
  if (!p) return null
  const dx = (b.x - a.x) * width
  const dy = (b.y - a.y) * height
  const length2 = dx * dx + dy * dy
  if (length2 < 1) return null
  return clamp(((p.x - a.x) * width * dx + (p.y - a.y) * height * dy) / length2)
}

function headPose(m, points, width, height) {
  if (m?.length === 16 && m.every(Number.isFinite)) {
    // MediaPipe Web packs the 4×4 transform in column-major order.
    const sy = Math.hypot(m[0], m[1])
    const pitch = sy >= 1e-6 ? Math.atan2(m[6], m[10]) : Math.atan2(-m[9], m[5])
    return { yaw: degrees(Math.atan2(m[2], sy)), pitch: degrees(-pitch) }
  }

  // The server falls back to eye, nose and mouth landmarks if no matrix is available.
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const eyes = mid(points[33], points[263])
  const mouth = mid(points[61], points[291])
  const side = projection(points[33], points[263], points[1], width, height) ?? 0.5
  const down = projection(eyes, mouth, points[1], width, height) ?? 0.45
  return {
    yaw: degrees(Math.asin(2 * side - 1)),
    pitch: degrees(Math.asin((0.45 - down) / (down < 0.45 ? 0.45 : 0.55))),
  }
}

function analyze(result, width, height) {
  const points = result.faceLandmarks[0]
  if (!points?.length) return noFace()
  const { yaw, pitch } = headPose(result.facialTransformationMatrixes?.[0]?.data, points, width, height)
  const irises = [
    projection(points[33], points[133], points[468], width, height),
    projection(points[362], points[263], points[473], width, height),
  ].filter(Number.isFinite)
  const mean = irises.length ? irises.reduce((sum, value) => sum + value, 0) / irises.length : 0.5
  const looking = Math.abs(yaw + (mean - 0.5) * 50) < 15 && Math.abs(pitch) < 15

  let left = 1, top = 1, right = 0, bottom = 0
  for (const { x, y } of points) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  const x = clamp(left), y = clamp(top)
  const box = { x, y, width: clamp(right) - x, height: clamp(bottom) - y }
  return { found: true, x: clamp(points[1].x), y: clamp(points[1].y), yaw, pitch, looking, box }
}

function cameraError(error) {
  switch (error.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return '未获得摄像头权限，请在浏览器和系统设置中允许访问。'
    case 'NotFoundError':
      return '没有找到摄像头，请连接后重试。'
    default:
      return '无法打开摄像头，请检查设备是否被其他应用占用。'
  }
}

export function createTracker(video, onResult) {
  let active = null

  function stop() {
    const session = active
    if (!session) return
    active = null
    session.controller.abort()
    cancelAnimationFrame(session.frame)
    session.stream?.getTracks().forEach(track => track.stop())
    if (session.stream && video.srcObject === session.stream) {
      video.pause()
      video.srcObject = null
    }
    session.detector?.close()
  }

  function fail(session, error) {
    if (active === session) {
      stop()
      onResult({ ...noFace(), error })
    }
    return false
  }

  function track(session) {
    let lastTime = -Infinity, lastFrame = -1
    function tick(now) {
      if (session !== active) return
      session.frame = requestAnimationFrame(tick)
      if (video.readyState < 2 || video.currentTime === lastFrame || now - lastTime < 1000 / 15) return
      lastTime = now
      lastFrame = video.currentTime
      let result
      try {
        result = session.detector.detectForVideo(video, now)
      } catch {
        return fail(session, '本地人脸检测已中断，请重新打开摄像头。')
      }
      onResult(analyze(result, video.videoWidth, video.videoHeight))
    }
    session.frame = requestAnimationFrame(tick)
  }

  async function open(session) {
    if (!navigator.mediaDevices?.getUserMedia) {
      return fail(session, '摄像头不可用，请在支持摄像头的浏览器中通过 HTTPS 或 localhost 打开。')
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      })
      // Permission prompts can resolve after stop() or a subsequent start().
      if (session !== active) {
        stream.getTracks().forEach(track => track.stop())
        return false
      }
      session.stream = stream
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        fail(session, '摄像头连接已断开，请重新连接。')
      }, { signal: session.controller.signal })
      video.muted = true
      video.playsInline = true
      video.srcObject = stream
      await video.play()
    } catch (error) {
      return fail(session, cameraError(error))
    }
    if (session !== active) return false
    try {
      const { FilesetResolver, FaceLandmarker } = await import('@mediapipe/tasks-vision')
      if (session !== active) return false
      const assets = await visionAssets(FilesetResolver)
      let detector
      try {
        if (session !== active) return false
        detector = await FaceLandmarker.createFromOptions(assets.files, {
          baseOptions: { ...assets.baseOptions, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFacialTransformationMatrixes: true,
        })
      } finally {
        assets.release?.()
      }
      if (session !== active) {
        detector.close()
        return false
      }
      session.detector = detector
      track(session)
      return true
    } catch {
      return fail(session, '无法加载本地人脸模型，请检查模型文件和浏览器的 WebAssembly 支持。')
    }
  }

  async function start() {
    if (active) return active.ready
    const session = { controller: new AbortController() }
    active = session
    const { signal } = session.controller
    window.addEventListener('pagehide', stop, { signal })
    const cancelled = new Promise(resolve => signal.addEventListener('abort', () => resolve(false)))
    session.ready = Promise.race([open(session), cancelled])
    return session.ready
  }

  return { start, stop }
}
