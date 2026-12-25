import { extraClips, extraDefaults, drawExtras } from './extra-faces.js'

// 保留原表情包的关键帧和时序。画布在眼睛和嘴巴之间共用一条中轴。
const TITLES = {
  idle: '待机',
  happy: '开心',
  shy: '害羞',
  angry: '生气',
  surprised: '惊讶',
  sad: '难过',
  sleep: '睡觉',
  thinking: '思考',
  listening: '倾听',
  wake: '睡醒',
  greeting: '打招呼',
  curious: '好奇',
  got_it: '恍然大悟',
  oops: '尴尬',
  wink: '眨眼',
}
const WIDTH = 284,
  HEIGHT = 240,
  MID = WIDTH / 2
const CYAN = '#59f5ff',
  PINK = '#ff859d',
  GOLD = '#ffdd70'
const mix = (a, b, t) => a + (b - a) * t
const clamp = (t) => Math.max(0, Math.min(1, t))
const ease = (t) => t * t * (3 - 2 * t)

// 将官方眼睛的半径、眨眼高度和张口幅度换算为新画风的尺寸。
// 嘴型由半宽、嘴角弧度、上下唇间距组成。配饰分别淡入淡出，不在眉毛和图标之间插值。
export function keyPose(id, primitives) {
  const left = primitives.find((p) => p[0] === 'eye_l')
  const right = primitives.find((p) => p[0] === 'eye_r')
  const mouth = primitives.find((p) => p[0] === 'mouth')
  const extra = primitives.filter((p) => p[0] === 'extra')
  const [y, w, h] = mouth.slice(4, 7)
  const eyeHeight = (r) => Math.max(7, Math.min(54, r * 3.6 + 2))
  const p = {
    ...extraDefaults,
    mask: 0,
    eyeY: left[4] + 4,
    glance: (left[3] + right[3]) / 2 - MID,
    lw: left[5] + 17,
    rw: right[5] + 17,
    lh: eyeHeight(left[6]),
    rh: eyeHeight(right[6]),
    lb: 0,
    rb: 0,
    brow: 0,
    blush: 0.66,
    stripes: 0,
    lipY: 147 + (y + h / 2 - 160) * 0.5,
    half: 17,
    curve: 9,
    gap: 0,
    tear: 0,
    sweat: 0,
    star: 0,
    question: 0,
    bulb: 0,
    z: 0,
    rise: 0,
    dots: 0,
    d1: 3,
    d2: 3,
    d3: 3,
    listen: 0,
  }
  switch (id) {
    case 'happy':
      Object.assign(p, {
        lw: 38,
        rw: 38,
        lh: 9,
        rh: 9,
        lb: 15 - left[6],
        rb: 15 - right[6],
        half: w * 0.34,
        curve: 8,
        gap: h - 19,
        blush: 1,
      })
      break
    case 'shy':
      Object.assign(p, {
        lh: 8,
        rh: 8,
        lb: -8,
        rb: -8,
        eyeY: 107,
        half: 12,
        curve: 6,
        blush: extra[0][5] / 15,
        stripes: 1,
      })
      break
    case 'angry':
      Object.assign(p, { brow: 1, lh: 19, rh: 19, half: w * 0.37, curve: -9, blush: 0 })
      break
    case 'surprised':
      Object.assign(p, { half: w * 0.34, gap: Math.max(0, h - 18), curve: 0, blush: 0 })
      break
    case 'sad':
      Object.assign(p, { brow: -0.85, half: 15, curve: -8, tear: clamp((left[4] - 99) / 2), blush: 0 })
      break
    case 'sleep':
      Object.assign(p, {
        lh: 8,
        rh: 8,
        lw: 34,
        rw: 34,
        lb: -6,
        rb: -6,
        half: 10,
        curve: 4,
        blush: 0,
        z: extra[6][2] ? 1 : 0,
        rise: 97 - extra[6][9],
      })
      break
    case 'thinking':
      Object.assign(p, {
        brow: -0.25,
        half: 11,
        curve: 0,
        blush: 0,
        dots: 1,
        d1: extra[3][7],
        d2: extra[4][7],
        d3: extra[5][7],
      })
      break
    case 'listening':
      Object.assign(p, { listen: 1, half: 14, curve: 6, blush: 0 })
      break
    case 'wake':
      Object.assign(
        p,
        h > 40
          ? { lh: 8, rh: 8, lb: -6, rb: -6, half: 10, curve: 0, gap: 26 }
          : { half: w * 0.28, curve: 6, gap: Math.max(0, h - 26) },
      )
      break
    case 'greeting':
      Object.assign(p, { lh: 9, rh: 9, lb: 10, rb: 10, half: 20, curve: 7, gap: 14, star: 1, blush: 0.75 })
      if (left[6] <= 2) Object.assign(p, { rh: 40, rb: 0 })
      break
    case 'curious':
      Object.assign(p, { half: 8, curve: 0, gap: 14, question: 1, blush: 0 })
      break
    case 'got_it':
      Object.assign(p, { half: w * 0.29, curve: 7, gap: 16, bulb: 1, blush: 0.6 })
      if (left[6] <= 6) Object.assign(p, { lh: 9, rh: 9, lb: 10, rb: 10 })
      break
    case 'oops':
      Object.assign(p, {
        half: 11,
        curve: 0,
        gap: Math.max(0, h - 20),
        sweat: extra[2][7] ? 1 : 0,
        blush: 0.7,
        brow: h < 30 ? -0.6 : 0,
      })
      break
    case 'wink':
      Object.assign(p, {
        lw: 35,
        lh: Math.max(8, left[6] * 3),
        lb: 10,
        half: 19,
        curve: 11,
        blush: 0.9,
        star: 1,
      })
      break
  }
  return p
}

function blend(a, b, t) {
  if (a === b || t <= 0) return a
  if (t >= 1) return b
  const result = {},
    weight = ease(t)
  for (const key in a) result[key] = mix(a[key], b[key], weight)
  return result
}

function dot(ctx, x, y, rx, ry, color) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI)
  ctx.fill()
}

function stroke(ctx, points, color, width) {
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.beginPath()
  ctx.moveTo(points[0], points[1])
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1])
  ctx.stroke()
}

function eye(ctx, x, y, w, h, bend, glance) {
  if (h < w) {
    const half = (w - h) / 2
    ctx.beginPath()
    ctx.moveTo(x - half, y + bend / 2)
    ctx.quadraticCurveTo(x, y - 1.5 * bend, x + half, y + bend / 2)
    ctx.strokeStyle = CYAN
    ctx.lineWidth = h
    ctx.stroke()
    return
  }
  const glow = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2)
  glow.addColorStop(0, '#a7ffff')
  glow.addColorStop(0.45, '#46f5ff')
  glow.addColorStop(1, '#20caff')
  ctx.fillStyle = glow
  ctx.beginPath()
  ctx.roundRect(x - w / 2, y - h / 2, w, h, w / 2)
  ctx.fill()
  const shine = 4 * clamp((h - w) / 8)
  if (shine) dot(ctx, x - w * 0.15 + glance * 0.55, y - h * 0.26, shine, shine, '#f2ffff')
}

function lips(ctx, p, voice, gap) {
  const width = mix(p.half, 16, voice)
  const curve = mix(p.curve, 2, voice)
  const y = p.lipY - curve / 2
  // 左右端点始终等高。上下两条贝塞尔曲线共用端点，闭口时合为一条弧线。
  const handle = width * mix(0.46, 1, clamp(gap / (width * 2)))
  const top = y + ((curve - gap / 2) * 4) / 3
  const bottom = y + ((curve + gap / 2) * 4) / 3
  ctx.beginPath()
  ctx.moveTo(MID - width, y)
  ctx.bezierCurveTo(MID - handle, top, MID + handle, top, MID + width, y)
  ctx.bezierCurveTo(MID + handle, bottom, MID - handle, bottom, MID - width, y)
  ctx.closePath()
  ctx.lineWidth = 7
  ctx.strokeStyle = CYAN
  ctx.stroke()
}

function accents(ctx, p) {
  if (p.star > 0.01) {
    const r = 13 * p.star
    const x = 230,
      y = 76
    ctx.fillStyle = GOLD
    ctx.beginPath()
    ctx.moveTo(x, y - r)
    ctx.quadraticCurveTo(x + 2, y - 2, x + r, y)
    ctx.quadraticCurveTo(x + 2, y + 2, x, y + r)
    ctx.quadraticCurveTo(x - 2, y + 2, x - r, y)
    ctx.quadraticCurveTo(x - 2, y - 2, x, y - r)
    ctx.fill()
  }
  for (const [opacity, x, y] of [
    [p.tear, 199, 116],
    [p.sweat, 229, 66],
  ]) {
    if (opacity <= 0.01) continue
    ctx.globalAlpha = opacity
    ctx.fillStyle = '#60beff'
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.bezierCurveTo(x - 22, y + 29, x + 22, y + 29, x, y)
    ctx.fill()
  }
  if (p.dots > 0.01) {
    ctx.globalAlpha = p.dots
    for (const [i, r] of [p.d1, p.d2, p.d3].entries()) dot(ctx, MID + 18 * (i - 1), 181, r, r, GOLD)
  }
  if (p.z > 0.01) {
    ctx.globalAlpha = p.z
    for (const [x, y, w] of [
      [212, 86 - p.rise, 10],
      [228, 68 - p.rise, 14],
    ]) {
      stroke(ctx, [x, y, x + w, y, x, y + w, x + w, y + w], '#a4caff', 4)
    }
  }
  if (p.question > 0.01) {
    ctx.globalAlpha = p.question
    ctx.beginPath()
    ctx.moveTo(218, 64)
    ctx.bezierCurveTo(219, 49, 243, 51, 239, 65)
    ctx.bezierCurveTo(238, 71, 228, 71, 228, 78)
    ctx.strokeStyle = GOLD
    ctx.lineWidth = 5
    ctx.stroke()
    dot(ctx, 228, 88, 3, 3, GOLD)
  }
  if (p.bulb > 0.01) {
    ctx.globalAlpha = p.bulb
    dot(ctx, 226, 70, 11, 11, GOLD)
    stroke(ctx, [222, 86, 230, 86], GOLD, 4)
    for (const [dx, dy] of [
      [-1, -0.65],
      [0, -1],
      [1, -0.65],
    ]) {
      stroke(ctx, [226 + dx * 16, 70 + dy * 16, 226 + dx * 20, 70 + dy * 20], GOLD, 4)
    }
  }
  if (p.listen > 0.01) {
    ctx.globalAlpha = p.listen
    for (const side of [-1, 1])
      for (let i = 0; i < 2; i++) {
        const x = MID + side * (79 + 13 * i),
          dy = 10 + 6 * i
        ctx.beginPath()
        ctx.moveTo(x, 101 - dy)
        ctx.quadraticCurveTo(x + side * dy * 0.72, 101, x, 101 + dy)
        ctx.lineWidth = 5
        ctx.strokeStyle = CYAN
        ctx.stroke()
      }
  }
  ctx.globalAlpha = 1
}

function paint(ctx, p, voice = 0, gap = p.gap) {
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  const y = p.eyeY - voice * 1.5
  if (p.mask < 1) {
    ctx.globalAlpha = 1 - p.mask
    eye(ctx, MID - 46, y, p.lw, p.lh, p.lb, p.glance)
    eye(ctx, MID + 46, y, p.rw, p.rh, p.rb, p.glance)
    ctx.globalAlpha = 1
  }
  for (const side of [-1, 1]) {
    if (p.blush > 0.01) {
      const x = MID + side * 70
      ctx.globalAlpha = p.blush * (1 - p.stripes)
      dot(ctx, x, 131, 9 + p.blush * 5, 4 + p.blush * 2, PINK)
      if (p.stripes > 0.01) {
        ctx.globalAlpha = p.blush * p.stripes
        for (const dx of [-9, 0, 9]) stroke(ctx, [x + dx - 2, 136, x + dx + 2, 126], PINK, 5)
      }
      ctx.globalAlpha = 1
    }
    if (Math.abs(p.brow) > 0.01) {
      ctx.globalAlpha = clamp(1.6 * Math.abs(p.brow))
      const x = MID + side * 46
      stroke(ctx, [x + side * 14, y - 29 - p.brow * 7, x - side * 14, y - 29 + p.brow * 7], CYAN, 6)
      ctx.globalAlpha = 1
    }
  }
  accents(ctx, p)
  drawExtras(ctx, p, MID, y, voice)
  lips(ctx, p, voice, gap)
}

export function createFace(canvas, data) {
  const lib = data.library ?? data
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext('2d', { alpha: false })
  ctx.lineCap = ctx.lineJoin = 'round'
  const scenes = new Map()
  const poses = new Map()
  const idleStart = lib.frames[lib.assets.find((a) => a.id === 'idle').frame_offset][0]
  const expressions = lib.assets.map((asset) => {
    const frames = lib.frames
      .slice(asset.frame_offset, asset.frame_offset + asset.frame_count)
      .map(([start, count, ms]) => {
        if (!poses.has(start))
          poses.set(
            start,
            keyPose(start === idleStart ? 'idle' : asset.id, lib.primitives.slice(start, start + count)),
          )
        return { pose: poses.get(start), ms }
      })
    const scene = { id: asset.id, frames, duration: asset.duration_ms }
    for (const id of [asset.id, ...asset.aliases]) scenes.set(id, scene)
    return { id: asset.id, title: TITLES[asset.id] ?? asset.id, frame_ms: frames.map((f) => f.ms) }
  })
  const neutral = poses.get(idleStart)
  for (const clip of extraClips) {
    const { id, title, base, replaceEyes } = clip
    const frames = clip.frames.map(([ms, motion, change]) => ({
      ms,
      pose: { ...neutral, ...base, ...change, motion, mask: replaceEyes ? 1 : 0, [id]: 1 },
    }))
    const duration = frames.reduce((sum, f) => sum + f.ms, 0)
    scenes.set(id, { id, frames, duration, preview: 1 })
    expressions.push({ id, title, frame_ms: frames.map((f) => f.ms), isNew: true })
  }
  function phonemeHeight(id) {
    const frame = lib.phonemes.find((p) => p.id === id).frame_offset
    const [start, count] = lib.frames[frame]
    return lib.primitives.slice(start, start + count).find((p) => p[0] === 'mouth')[6]
  }
  const opening = phonemeHeight(lib.lipsync.open_phoneme) - phonemeHeight(lib.lipsync.closed_phoneme)
  let scene = scenes.get('idle')
  let pose = scene.frames[0].pose,
    origin = pose,
    lastPainted = null
  let startTime = 0,
    lastTime = 0,
    speakingSince = null,
    weight = 0

  function drawPreview(id, elapsed) {
    const clip = scenes.get(id)
    const { frames, preview } = clip
    const index =
      preview ??
      { wink: 2, sleep: 3, shy: 3, sad: 3, wake: 3 }[id] ??
      frames.reduce((best, f, i) => (f.ms > frames[best].ms ? i : best), 0)
    paint(ctx, elapsed == null ? frames[index].pose : sample(elapsed, clip, frames.at(-1).pose))
    lastPainted = null
  }

  function play(id) {
    const next = scenes.get(id)
    if (!next) return false
    scene = next
    origin = pose
    startTime = lastTime
    return true
  }

  function sample(elapsed, clip = scene, first = origin) {
    let prev = elapsed < clip.duration ? first : clip.frames.at(-1).pose
    let ms = elapsed % clip.duration
    for (const frame of clip.frames) {
      if (ms < frame.ms) return blend(prev, frame.pose, ms / frame.ms)
      ms -= frame.ms
      prev = frame.pose
    }
    return prev
  }

  function draw(timeMs, speaking = false) {
    const dt = Math.max(0, timeMs - lastTime)
    lastTime = timeMs
    pose = sample(Math.max(0, timeMs - startTime))
    if (!speaking && lastPainted === pose) return false
    // 使用音素的高度差控制开合。张口的表情说话时也能闭合，结束后恢复原嘴型。
    weight = clamp(weight + (speaking ? dt : -dt) / 100)
    let beat = 0
    if (typeof speaking === 'number') beat = clamp(speaking)
    else if (weight > 0) {
      speakingSince ??= timeMs
      const t = (timeMs - speakingSince) / 1000
      beat = (0.5 - 0.5 * Math.cos(t * 27 + Math.sin(t * 8))) * (0.77 + 0.23 * Math.sin(t * 15))
    } else speakingSince = null
    paint(ctx, pose, beat * weight, mix(pose.gap, opening * beat, weight))
    lastPainted = speaking || weight > 0 ? null : pose
    return true
  }

  draw(0)
  return {
    expressions,
    play,
    draw,
    drawPreview,
    get current() {
      return scene.id
    },
  }
}
