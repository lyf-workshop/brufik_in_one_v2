// 装饰的原点在双眼中间，x 为 0 的位置和嘴部中轴重合。
const aqua = '#61f6ff',
  pink = '#ff839f',
  gold = '#ffde74',
  ice = '#8edfff'
const sides = [-1, 1]

function oval(c, x, y, w, h, color) {
  c.fillStyle = color
  c.beginPath()
  c.ellipse(x, y, w, h, 0, 0, Math.PI * 2)
  c.fill()
}
function line(c, color, width, ...xy) {
  c.strokeStyle = color
  c.lineWidth = width
  c.beginPath()
  c.moveTo(xy[0], xy[1])
  for (let i = 2; i < xy.length; i += 2) c.lineTo(xy[i], xy[i + 1])
  c.stroke()
}
function ramp(c, top, bottom, from, to) {
  const gradient = c.createLinearGradient(0, top, 0, bottom)
  gradient.addColorStop(0, from)
  gradient.addColorStop(1, to)
  return gradient
}
function heart(c, x, y, r) {
  c.save()
  c.translate(x, y)
  c.scale(r, r)
  c.fillStyle = ramp(c, -1, 1, '#ffafcc', '#ff447b')
  c.beginPath()
  c.moveTo(0, 1)
  c.bezierCurveTo(-1.95, -0.3, -0.64, -1.44, 0, -0.58)
  c.bezierCurveTo(0.64, -1.44, 1.95, -0.3, 0, 1)
  c.fill()
  if (r > 13) oval(c, -0.54, -0.45, 0.15, 0.11, '#ffe7f1')
  c.restore()
}
function spark(c, x, y, r, color = gold) {
  c.fillStyle = color
  c.beginPath()
  c.moveTo(x, y - r)
  c.quadraticCurveTo(x + r * 0.16, y - r * 0.16, x + r, y)
  c.quadraticCurveTo(x + r * 0.16, y + r * 0.16, x, y + r)
  c.quadraticCurveTo(x - r * 0.16, y + r * 0.16, x - r, y)
  c.quadraticCurveTo(x - r * 0.16, y - r * 0.16, x, y - r)
  c.fill()
}
function love(c, t) {
  for (const s of sides) {
    heart(c, s * 46, 0, 19 + 6 * t)
    heart(c, s * 84, -24 - 9 * t, 5 + 3 * t)
  }
}
function starry(c, t) {
  for (const s of sides) {
    c.save()
    c.translate(s * 46, 0)
    c.rotate(s * (t - 0.5) * 0.36)
    c.fillStyle = c.strokeStyle = ramp(c, -20, 20, '#fff9bc', '#ffb637')
    c.beginPath()
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5
      const r = (i % 2 ? 10.5 : 21) + t * 2
      c.lineTo(r * Math.sin(a), -r * Math.cos(a))
    }
    c.closePath()
    c.lineWidth = 4
    c.stroke()
    c.fill()
    c.restore()
    spark(c, s * 85, -26, 5 + 6 * t, '#fff8c1')
    spark(c, s * 99, -10, 7 - 5 * t, aqua)
  }
}
function cuddle(c, t) {
  for (const s of sides) {
    c.save()
    c.translate(s * (68 - 13 * t), 61 - 16 * t)
    c.rotate(-s * 0.35)
    oval(c, 0, 0, 18, 16, '#c1fbff')
    oval(c, 0, 4, 9, 6, pink)
    for (const i of [-1, 0, 1]) {
      const y = i === 0 ? -15 : -11
      oval(c, 11 * i, y, 7, 8, '#c1fbff')
      oval(c, 11 * i, y + 1, 3, 3.4, pink)
    }
    c.restore()
  }
  heart(c, 0, -19 - 9 * t, 11 + 4 * t)
}
function kiss(c, t) {
  // 先从嘴边绕过腮红，再向上飘出。两颗心错开半个周期。
  for (const offset of [0, 0.5]) {
    const u = (t + offset) % 1
    const r = (7 + 9 * u) * Math.min(1, 6 * u, 6 * (1 - u))
    if (r > 0) heart(c, 32 + 72 * u * (2 - u), 52 - 76 * u ** 3, r)
  }
}
function please(c, t) {
  for (const s of sides) {
    const x = s * 46,
      rx = 21 + 2 * t,
      ry = 24 + 2 * t
    oval(c, x, 0, rx, ry, ramp(c, -22, 24, '#8dffff', '#4fb9ff'))
    oval(c, x, -2, rx - 4, ry - 5, ramp(c, -22, 22, '#12224a', '#206ca1'))
    oval(c, x, -14 + 3 * t, 13, 7, '#153459')
    oval(c, x - 6, -8 + 2 * t, 7.6, 7.6, '#fff')
    oval(c, x + 8, 3, 3.5, 3.5, '#cfffff')
    oval(c, x - 3, 13, 7 + t, 3, '#6ceaff')
  }
}
function laugh(c, t) {
  for (const s of sides) {
    line(c, aqua, 9, s * 60, -12, s * 33, 0, s * 60, 10)
    c.save()
    c.translate(s * (73 + 18 * t), 10 + 12 * t)
    c.rotate(-s * 1.05)
    c.fillStyle = ice
    c.beginPath()
    c.moveTo(0, -12)
    c.bezierCurveTo(-21, 13, 21, 13, 0, -12)
    c.fill()
    c.restore()
  }
}
function yummy(c, t, voice) {
  const h = (8 + 13 * t) * (1 - voice)
  if (h > 1) {
    c.fillStyle = pink
    c.beginPath()
    c.roundRect(-10, 48, 20, h, [0, 0, 10, 10])
    c.fill()
    if (h > 11) line(c, '#dd5077', 2.5, 0, 49, 0, 54)
  }
  spark(c, 85, -18, 10 + 4 * t)
  spark(c, 99, -34, 8 - 3 * t)
}
function cool(c, t) {
  const y = -21 + 6 * t
  line(c, aqua, 6, -80, y + 2, 80, y + 2)
  for (const s of sides) {
    const x = 42 * s
    c.fillStyle = ramp(c, y, y + 38, '#203867', '#10233d')
    c.strokeStyle = aqua
    c.lineWidth = 5
    c.beginPath()
    c.roundRect(x - 33, y, 66, 39, [5, 5, 19, 19])
    c.fill()
    c.stroke()
    const dx = x - 16 + 26 * t
    line(c, '#cffaff', 5, dx + 7, y + 8, dx - 3, y + 23)
    line(c, '#76d8ff', 3, dx + 16, y + 8, dx + 9, y + 18)
  }
  spark(c, 78, y, 6 + 7 * t, '#fff')
}
function sing(c, t) {
  for (const s of sides) {
    const up = s > 0 ? t : 1 - t
    const x = 89 * s,
      y = 4 - 25 * up
    const color = s > 0 ? gold : pink
    oval(c, x, y, 8, 6, color)
    line(c, color, 5, x + 6, y, x + 6, y - 23, x + 16, y - 20)
  }
}
function kitty(c, t) {
  for (const s of sides) {
    c.save()
    c.translate(s * 59, -33)
    c.rotate(s * (0.25 * t - 0.12))
    line(c, aqua, 6, -18, 3, s * 10, -20, 18, 3)
    line(c, pink, 4, -4, 0, s * 7, -7, 8, 0)
    c.restore()
    for (const i of [-1, 1]) line(c, '#ffa9bf', 4, s * 80, 19 + i * 5, s * 100, 19 + i * (10 + 2 * t))
  }
  oval(c, 0, 27, 6, 4, pink)
}
function pout(c, t) {
  for (const s of sides) {
    const x = s * (64 + 4 * t)
    oval(c, x, 35, 13 + 6 * t, 11 + 5 * t, '#fc8398')
    oval(c, x - s * 4, 30, 4, 2, '#ffd8d7')
  }
  c.save()
  c.translate(82, -32)
  c.scale(0.85 + t * 0.3, 0.85 + t * 0.3)
  for (let i = 0; i < 4; i++) {
    c.rotate(Math.PI / 2)
    c.beginPath()
    c.moveTo(2, -12)
    c.quadraticCurveTo(2, -2, 12, -2)
    c.lineWidth = 4
    c.strokeStyle = '#ff797a'
    c.stroke()
  }
  c.restore()
}
function sob(c, t) {
  for (const s of sides) {
    const x = s * 48
    const length = 52 + 18 * t
    c.fillStyle = ramp(c, 2, 76, '#95ecff', '#3999ff')
    c.beginPath()
    c.roundRect(x - 8, 4, 16, length, [0, 0, 8, 8])
    c.fill()
    line(c, '#e0f8ff', 3, x - 3, 13 + 20 * t, x - 3, 27 + 20 * t)
    oval(c, x + s * 14, 47 + 21 * t, 4, 6, ice)
  }
}
function dizzy(c, t) {
  for (const s of sides) {
    c.beginPath()
    for (let i = 0; i <= 72; i++) {
      const a = i * 0.176 + Math.PI * t
      const r = 2 + i * 0.27
      c.lineTo(s * (46 + r * Math.cos(a)), r * Math.sin(a))
    }
    c.strokeStyle = '#b0a1ff'
    c.lineWidth = 6
    c.stroke()
  }
  spark(c, -83, -30, 6 + 4 * t)
  spark(c, 82, -25, 10 - 5 * t)
}
function lowPower(c, t) {
  c.strokeStyle = '#ff917b'
  c.lineWidth = 4
  c.beginPath()
  c.roundRect(-23, -51, 43, 20, 4)
  c.stroke()
  line(c, '#ff917b', 5, 25, -44, 25, -38)
  c.globalAlpha *= 0.18 + 0.82 * t
  c.fillStyle = '#ff7657'
  c.fillRect(-18, -46, 9, 10)
}
function firedUp(c, t) {
  for (const s of sides) {
    c.save()
    c.translate(46 * s, 0)
    c.scale(s, 1)
    c.fillStyle = ramp(c, -28, 21, '#ff653d', '#ffcf48')
    c.beginPath()
    c.moveTo(-3, -25 - 8 * t)
    c.bezierCurveTo(1, -15, 11, -14, 10, -5)
    c.lineTo(16, -12 - 4 * t)
    c.bezierCurveTo(36, 31, -31, 34, -19, -4)
    c.lineTo(-13, 0)
    c.quadraticCurveTo(-14, -12, -3, -25 - 8 * t)
    c.fill()
    c.fillStyle = '#fff8ac'
    c.beginPath()
    c.moveTo(0, -10 + 5 * t)
    c.bezierCurveTo(-28, 24, 25, 24, 0, -10 + 5 * t)
    c.fill()
    c.restore()
    spark(c, s * 86, -9 - 19 * t, 5 + 3 * t)
  }
}

// 每个关键帧依次为过渡毫秒数、装饰动作幅度、可选的五官变化。
// 成对的眼睛用同一套参数，单眼眨动则单独改变高度。
const closed = { lw: 36, rw: 36, lh: 9, rh: 9, lb: 10, rb: 10 }
const relaxed = { ...closed, lb: -8, rb: -8 }
const blink = { lh: 7, rh: 7 }
export const extraClips = [
  {
    id: 'love',
    title: '心动',
    draw: love,
    replaceEyes: true,
    base: { blush: 1, curve: 10 },
    frames: [
      [160, 0],
      [180, 1, { gap: 13 }],
      [140, 0.33],
      [180, 1, { gap: 13 }],
      [400, 0.2],
      [450, 0],
    ],
  },
  {
    id: 'starry',
    title: '星星眼',
    draw: starry,
    replaceEyes: true,
    base: { blush: 0.5, half: 20, curve: 10, gap: 16 },
    frames: [
      [180, 0.1],
      [500, 1, { eyeY: 98, gap: 24 }],
      [500, 0.15],
      [240, 0.7],
      [520, 0.1],
    ],
  },
  {
    id: 'cuddle',
    title: '贴贴',
    draw: cuddle,
    base: { ...relaxed, blush: 0, half: 14 },
    frames: [
      [180, 0.1],
      [360, 1, { eyeY: 97 }],
      [740, 1],
      [440, 0.15],
      [420, 0.1],
    ],
  },
  {
    id: 'kiss',
    title: '飞吻',
    draw: kiss,
    base: { ...relaxed, blush: 0.85, half: 7, curve: 0, gap: 11 },
    frames: [
      [200, 0],
      [450, 0.3],
      [360, 0.54, { rh: 34, rb: 0, rw: 26 }],
      [350, 0.79],
      [310, 1],
      [1, 0],
    ],
  },
  {
    id: 'please',
    title: '撒娇',
    draw: please,
    replaceEyes: true,
    base: { brow: -0.67, eyeY: 103, half: 11, curve: 4, blush: 1, stripes: 0.85 },
    frames: [
      [220, 0.15],
      [350, 1, { eyeY: 99, gap: 10 }],
      [300, 0.55],
      [300, 0.92, { gap: 9 }],
      [580, 0.15],
    ],
  },
  {
    id: 'laugh',
    title: '笑哭',
    draw: laugh,
    replaceEyes: true,
    base: { blush: 0, half: 26, curve: 10, gap: 18 },
    frames: [
      [120, 0],
      [180, 1, { eyeY: 96, gap: 31 }],
      [180, 0.16],
      [160, 0.92, { eyeY: 96, gap: 29 }],
      [260, 0],
      [300, 0],
    ],
  },
  {
    id: 'yummy',
    title: '嘴馋',
    draw: yummy,
    base: { ...closed, blush: 1, half: 22, curve: 10 },
    frames: [
      [160, 0],
      [280, 1],
      [510, 1],
      [150, 0.15],
      [160, 0.6],
      [380, 0],
    ],
  },
  {
    id: 'cool',
    title: '耍酷',
    draw: cool,
    replaceEyes: true,
    base: { blush: 0, half: 20, curve: 7 },
    frames: [
      [160, 0],
      [420, 0.85],
      [190, 1, { curve: 11 }],
      [840, 1],
      [540, 0],
    ],
  },
  {
    id: 'sing',
    title: '哼歌',
    draw: sing,
    base: { ...relaxed, half: 11, curve: 3, gap: 18 },
    frames: [
      [150, 0.12],
      [450, 1, { eyeY: 96, gap: 23, half: 13 }],
      [460, 0, { eyeY: 104, gap: 11 }],
      [300, 0.72, { gap: 21 }],
      [400, 0.12],
    ],
  },
  {
    id: 'kitty',
    title: '猫猫',
    draw: kitty,
    base: { lw: 23, rw: 23, blush: 0, eyeY: 100, lipY: 150, curve: 8 },
    frames: [
      [180, 0.5],
      [160, 1],
      [160, 0.3],
      [420, 0.5],
      [130, 0, blink],
      [130, 0.75],
      [680, 0.5],
    ],
  },
  {
    id: 'pout',
    title: '气鼓鼓',
    draw: pout,
    base: { lh: 19, rh: 19, brow: 1, blush: 0, half: 10, curve: -4 },
    frames: [
      [180, 0.1],
      [370, 1, { eyeY: 99 }],
      [550, 1],
      [230, 0.55],
      [200, 0.95],
      [360, 0.1],
    ],
  },
  {
    id: 'sob',
    title: '大哭',
    draw: sob,
    base: { ...relaxed, blush: 0, brow: -1, half: 18, curve: -10, gap: 16 },
    frames: [
      [150, 0.1],
      [320, 1, { eyeY: 98, gap: 22 }],
      [280, 0.2],
      [350, 1, { eyeY: 96, gap: 26 }],
      [450, 0.1],
    ],
  },
  {
    id: 'dizzy',
    title: '晕乎乎',
    draw: dizzy,
    replaceEyes: true,
    base: { blush: 0.6, half: 9, gap: 15, curve: 0 },
    frames: [
      [200, 0],
      [720, 1, { eyeY: 96 }],
      [780, 0, { eyeY: 104 }],
      [400, 0.4],
    ],
  },
  {
    id: 'low_power',
    title: '没电了',
    draw: lowPower,
    base: { lh: 12, rh: 12, blush: 0, curve: 0, half: 12, eyeY: 108, lipY: 153 },
    frames: [
      [220, 0.2],
      [330, 1],
      [550, 0, { eyeY: 113, ...blink }],
      [350, 1, { eyeY: 112, ...blink }],
      [590, 0],
    ],
  },
  {
    id: 'fired_up',
    title: '燃起来',
    draw: firedUp,
    replaceEyes: true,
    base: { blush: 0, half: 22, curve: 9, gap: 12 },
    frames: [
      [160, 0.2],
      [220, 1, { eyeY: 98, gap: 19 }],
      [150, 0.35],
      [230, 0.85],
      [180, 0.22],
      [290, 0.93],
      [370, 0.2],
    ],
  },
]

export const extraDefaults = { motion: 0, ...Object.fromEntries(extraClips.map(({ id }) => [id, 0])) }

export function drawExtras(ctx, pose, mid, y, voice) {
  for (const clip of extraClips) {
    if (pose[clip.id] < 0.001) continue
    ctx.save()
    ctx.translate(mid, y)
    ctx.globalAlpha = pose[clip.id]
    clip.draw(ctx, pose.motion, voice)
    ctx.restore()
  }
}
