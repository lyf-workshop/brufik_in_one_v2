import { readFileSync, writeFileSync } from 'node:fs'
import { extraClips } from '../src/extra-faces.js'
import { keyPose } from '../src/face.js'

const source = new URL('../../service/data/global/deskbot-face.json', import.meta.url)
const catalog = JSON.parse(readFileSync(source, 'utf8'))
const round = Math.round
const cyan = 0x67bf, pink = 0xfc32, gold = 0xfee9, ice = 0x8eff, white = 0xffff
const mid = 142
const dot = (x, y, w, h, c = cyan) => ({shape:'ellipse_fill', x:round(x), y:round(y), w:round(w), h:round(h), c})
const line = (x1, y1, x2, y2, c = cyan) => ({shape:'line', x1:round(x1), y1:round(y1), x2:round(x2), y2:round(y2), c})
const box = (x, y, w, h, c = cyan, r = 0, outline = false) =>
  ({shape:outline ? 'round_rect_outline' : 'round_rect', x:round(x), y:round(y), w:round(w), h:round(h), r, c})
const empty = () => ({shape:'circle', x:0, y:0, r:0, c:0})
const heart = (x, y, r) => [
  dot(x-r*.43,y-r*.2,r*.64,r*.59,pink), dot(x+r*.43,y-r*.2,r*.64,r*.59,pink),
  dot(x,y+r*.26,r*.68,r*.67,pink), dot(x,y+r*.69,r*.33,r*.38,pink),
]
const sparkle = (x, y, r, c = gold) => [dot(x,y,r,2,c),dot(x,y,2,r,c)]
const path = (points, c = cyan) => points.slice(1).map(([x,y], i) => line(...points[i],x,y,c))
const star = (x, y, r, angle) => {
  const points = Array.from({length:11}, (_, i) => {
    const a = angle + i * Math.PI / 5
    const radius = i % 2 ? r * .47 : r
    return [x + Math.sin(a)*radius, y - Math.cos(a)*radius]
  })
  return [...path(points,gold),dot(x,y,r*.47,r*.47,gold)]
}

const eyeEffects = {
  love: (x,y,t) => heart(x,y,15+6*t),
  starry: (x,y,t,s) => star(x,y,18+3*t,s*(t-.5)*.36),
  please: (x,y,t) => [
    dot(x,y,20+2*t,24+2*t,ice), dot(x,y,16+2*t,20+2*t,0x19ab),
    dot(x-6,y-8+3*t,6,6,white), dot(x+7,y+3,3,3,ice), dot(x-2,y+13,7,2,cyan),
  ],
  laugh: (x,y,t,s) => [
    ...path([[x+14*s,y-11],[x-11*s,y],[x+14*s,y+9]]),
    ...path([[x+14*s,y-9],[x-11*s,y+2],[x+14*s,y+11]]),
    dot(x+s*(23+14*t),y+11+12*t,5,9,ice),
  ],
  cool: (x,y,t) => [
    box(x-26,y-18,52,34,0x198b,8), box(x-26,y-18,52,34,cyan,8,true),
    line(x-14+19*t,y+7,x-5+19*t,y-10,white),
  ],
  dizzy: (x,y,t,s) => path(Array.from({length:15}, (_,i) => {
    const a = i*.85 + t*Math.PI
    const r = 2+i*1.3
    return [x+s*r*Math.cos(a), y+r*Math.sin(a)]
  }),0xb51f),
  fired_up: (x,y,t,s) => [
    dot(x,y+7,19,16,0xfbe5), dot(x-4*s,y-7-6*t,10,17,0xfb06),
    dot(x+9*s,y-3-3*t,7,10,0xfd03), dot(x,y+10,8,11,gold),
  ],
}

const decorations = {
  love: (y,t) => [dot(62,y-21-8*t,3+3*t,3+3*t,pink),dot(222,y-21-8*t,3+3*t,3+3*t,pink)],
  starry: (y,t) => [-1,1].flatMap(s => sparkle(142+85*s,y-23,5+4*t)),
  cuddle: (y,t) => [
    ...[-1,1].flatMap(s => {
      const x = 142+s*(68-13*t), b = y+61-16*t
      return [dot(x,b,15,13,ice),dot(x,b+3,8,5,pink),
        ...[-1,0,1].map(i => dot(x+8*i,b-12+2*Math.abs(i),5,6,ice))]
    }),
    ...heart(142,y-19-9*t,10+4*t),
  ],
  kiss: (y,t) => [0,.5].flatMap(offset => {
    const u = (t+offset)%1
    const r = (7+9*u)*Math.min(1,6*u,6*(1-u))
    return r<2 ? [] : heart(174+72*u*(2-u),y+52-76*u**3,r)
  }),
  yummy: (y,t) => [dot(142,y+55+3*t,8,3+8*t,pink),...sparkle(227,y-18,9+4*t)],
  cool: (y,t) => [line(121,y-9,163,y-9),...sparkle(220,y-20,5+5*t,white)],
  sing: (y,t) => [-1,1].flatMap(s => {
    const x = 142+89*s, b = y+4-25*(s>0?t:1-t), c = s>0?gold:pink
    return [dot(x,b,7,5,c),...path([[x+5,b],[x+5,b-21],[x+15,b-18]],c)]
  }),
  kitty: (y,t) => [
    ...[-1,1].flatMap(s => {
      const x = 142+59*s, tip = x+s*(7+5*t)
      return [...path([[x-17,y-31],[tip,y-51],[x+17,y-31]]),
        line(x,y-34,tip,y-44,pink),line(142+s*80,y+15,142+s*101,y+11-3*t,pink),
        line(142+s*80,y+23,142+s*101,y+29+3*t,pink)]
    }),dot(142,y+27,6,4,pink),
  ],
  pout: (y,t) => [-1,1].flatMap(s => {
    const x = 142+s*(63+4*t)
    return [dot(x,y+34,12+6*t,10+5*t,pink),dot(x-4*s,y+29,4,2,white)]
  }),
  sob: (y,t) => [-1,1].flatMap(s => {
    const x = 142+48*s
    return [box(x-7,y+4,14,48+18*t,ice,7),
      line(x-3,y+14+20*t,x-3,y+27+20*t,white),dot(x+14*s,y+45+21*t,4,6,ice)]
  }),
  dizzy: (y,t) => [...sparkle(59,y-30,5+4*t),...sparkle(224,y-25,9-4*t)],
  low_power: (y,t) => [box(119,y-51,43,20,0xfc8e,4,true),line(165,y-45,165,y-37,0xfc8e),
    box(124,y-46,9,10,t>.5?0xfbaa:0x5144)],
  fired_up: (y,t) => [-1,1].flatMap(s => sparkle(142+86*s,y-9-19*t,5+3*t)),
}

function mouth({half, curve, gap, lipY}) {
  // Keep the same ordered strokes across poses and mouth openings for ROM interpolation.
  const handle = half * (.46 + .54 * Math.min(1, gap / (half * 2)))
  return [-1, 1].flatMap(side => {
    const points = [0, .25, .5, .75, 1].map(t => {
      const endpointWeight = t ** 3 - (1 - t) ** 3
      const controlWeight = 3 * t * (1 - t)
      const x = mid + half * endpointWeight + handle * controlWeight * (2 * t - 1)
      const y = lipY - curve / 2 + controlWeight * (curve + side * gap / 2) * 4 / 3
      return [mid + Math.sign(x - mid) * round(Math.abs(x - mid)), y]
    })
    // Offset the upper and lower strokes slightly so a closed mouth remains visible.
    return path(points.map(([x, y]) => [x, y + side * .75]))
  })
}

function classicAccents(pose) {
  const marks = []
  if (pose.star) marks.push(...sparkle(230, 76, 13 * pose.star))
  if (pose.tear) marks.push(dot(199, 132, 6 * pose.tear, 11 * pose.tear, ice))
  if (pose.sweat) marks.push(dot(229, 82, 6, 11, ice))
  if (pose.dots) {
    marks.push(...[pose.d1, pose.d2, pose.d3].map((r, i) => dot(mid + 18 * (i - 1), 181, r, r, gold)))
  }
  if (pose.z) {
    for (const [x, y, w] of [[212, 86 - pose.rise, 10], [228, 68 - pose.rise, 14]]) {
      marks.push(...path([[x,y],[x+w,y],[x,y+w],[x+w,y+w]], ice))
    }
  }
  if (pose.question) {
    marks.push(...path([[217,64],[221,58],[229,56],[238,59],[240,66],[228,74],[228,79]], gold), dot(228,88,3,3,gold))
  }
  if (pose.bulb) {
    marks.push(dot(226,70,11,11,gold),line(222,86,230,86,gold),line(226,52,226,47,gold),
      line(210,57,205,53,gold),line(242,57,247,53,gold))
  }
  if (pose.listen) {
    for (const side of [-1, 1]) {
      for (const [distance, height] of [[79,10],[92,16]]) {
        const x = mid + side * distance
        marks.push(...path([[x,101-height],[x+side*height*.72,101],[x,101+height]]))
      }
    }
  }
  return marks
}

function drawFrame(ms, pose, clipId, motion = 0) {
  const y = pose.eyeY
  const extra = decorations[clipId]?.(y, motion) ?? classicAccents(pose)
  const layers = {mouth:mouth({...pose, gap:Math.max(0, pose.gap)}), nose:[], extra}
  for (const [side, suffix] of [[-1,'l'],[1,'r']]) {
    const x = mid+side*46
    const w = pose[suffix+'w'], h = pose[suffix+'h'], bend = pose[suffix+'b']
    const eye = eyeEffects[clipId]?.(x,y,motion,side) ?? (
      h >= w ? [box(x-w/2,y-h/2,w,h,cyan,Math.floor(w/2)),
        dot(x-w*.15+(pose.glance ?? 0)*.55,y-h*.26,3,3,white)] :
      [dot(x-w*.25,y+bend*.24,w*.24,h*.43),dot(x,y-bend*.45,w*.24,h*.43),
        dot(x+w*.25,y+bend*.24,w*.24,h*.43)])
    layers['eye_'+suffix] = eye
    if (pose.brow) eye.push(line(x-side*13,y-30+pose.brow*7,x+side*13,y-30-pose.brow*7))
    if (pose.blush) layers.nose.push(dot(142+side*70,131,9+5*pose.blush,4+2*pose.blush,pink))
  }
  if (!layers.nose.length) layers.nose.push(empty())
  if (!layers.extra.length) layers.extra.push(empty())
  return {ms, elements:layers}
}

function classicPose(id, {elements}) {
  const primitives = Object.entries(elements).flatMap(([layer, shapes]) => shapes.map(shape => [
    layer, shape.shape, shape.c ?? 65535, shape.x ?? 0, shape.y ?? 0,
    shape.w ?? shape.rw ?? 0, shape.h ?? shape.rh ?? 0, shape.r ?? shape.radius ?? 0,
    shape.x1 ?? 0, shape.y1 ?? 0, shape.x2 ?? 0, shape.y2 ?? 0,
  ]))
  return keyPose(id, primitives)
}

const idleFrame = catalog.emotions.find(emotion => emotion.name === 'idle').frames[0]
const neutral = classicPose('idle', idleFrame)
const idleElements = JSON.stringify(idleFrame.elements)
catalog.emotions = catalog.emotions.map(emotion => ({
  ...emotion,
  frames:emotion.frames.map(frame => {
    const pose = JSON.stringify(frame.elements) === idleElements ? neutral : classicPose(emotion.name, frame)
    return drawFrame(frame.ms, pose)
  }),
}))
catalog.emotions.push(...extraClips.map(clip => ({
  name:clip.id, title:clip.title, alias:[], frames:clip.frames.map(([ms, motion, change]) =>
    drawFrame(Math.max(40, ms), {...neutral, ...clip.base, ...change}, clip.id, motion)),
})))
catalog.phonemes = catalog.phonemes.map(phoneme => ({
  ...phoneme,
  frames:phoneme.frames.map(({ms, elements}) => {
    const [outer, inner] = elements.mouth
    const gap = Math.max(0, inner.h - 2) * .7
    const pose = {half:outer.w * .32, curve:gap > 0 ? 2 : 6, gap, lipY:neutral.lipY}
    return {ms, elements:{mouth:mouth(pose)}}
  }),
}))
if (!process.argv[2]) throw new Error('Usage: node export-device-faces.mjs <output.json>')
writeFileSync(process.argv[2], JSON.stringify(catalog))
