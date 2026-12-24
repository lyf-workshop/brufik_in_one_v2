import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { NodeIO } from '@gltf-transform/core'
import { createMotion, followTarget, advance } from '../src/motion.js'
import { createFace } from '../src/face.js'

const servo=JSON.parse(await readFile('../service/data/servo.json'))
const data=JSON.parse(await readFile('../service/src/deskbot_server/pb/data/face_package.json'))

test('点击新动作时从当前位置继续，三种舵机模式和限位按固件处理',()=>{
  const m=createMotion(servo)
  m.run('look_left',0)
  assert.deepEqual(m.sample(175),{x:120,y:90})
  m.run('center',175)
  assert.deepEqual(m.sample(335),{x:105,y:90})
  assert.deepEqual(m.sample(495),{x:90,y:90})
  assert.deepEqual(advance({x:90,y:90},{x:-200,xm:1,y:220,ym:2},servo),{x:10,y:90})
  m.set(270,-10)
  assert.deepEqual(m.pose,{x:170,y:70})
  m.set(90,90)
  m.run('nod_head',0)
  assert.equal(m.sample(220).y,105)
  assert.equal(m.sample(460).y,75)
  assert.equal(m.sample(680).y,90)
})
test('所有动作都能播完，左右方向与观察者一致',()=>{
  assert.equal(servo.presets.length,22)
  const m=createMotion(servo)
  for(const p of servo.presets){
    const end=p.steps.reduce((t,s)=>t+s.ms,0)
    m.run(p.id,0)
    assert.equal(m.active,p.id)
    for(let t=0;t<end;t+=20){
      const {x,y}=m.sample(t)
      assert.ok(x>=10 && x<=170 && y>=70 && y<=110,p.id)
    }
    m.sample(end)
    assert.equal(m.active,'')
  }
  assert.deepEqual(followTarget(.5,.5),{x:90,y:90})
  assert.ok(followTarget(.2,.9).x>90 && followTarget(.8,.1).x<90)
})
function recordingCanvas() {
  const canvas={getContext:()=>ctx, marks:[]}
  const stack=[]
  let path=[]
  function gradient(...args) {
    return {args,stops:[],addColorStop(...stop){ this.stops.push(stop) }}
  }
  function clear() {
    canvas.marks=[]
    canvas.lips=null
  }
  const ctx={
    lineWidth:1, globalAlpha:1, fillStyle:'#000', strokeStyle:'#000',
    createLinearGradient:gradient, createRadialGradient:gradient, createConicGradient:gradient,
    save(){ stack.push({...this}) },
    restore(){ Object.assign(this,stack.pop()) },
    clearRect:clear,
    fillRect(x,y,w,h){
      if(x===0 && y===0 && w===canvas.width && h===canvas.height) clear()
      canvas.marks.push(['rect',this.fillStyle,this.globalAlpha,x,y,w,h])
    },
    beginPath(){ path=[] },
    fill(){ if(this.globalAlpha>0) canvas.marks.push(['fill',this.fillStyle,this.globalAlpha,path]) },
    stroke(){
      if(this.globalAlpha<=0) return
      canvas.marks.push(['stroke',this.strokeStyle,this.lineWidth,this.globalAlpha,path])
      if(this.lineWidth===7 && path[1]?.[0]==='bezierCurveTo'){
        canvas.lips=path.slice(0,3).map(cmd=>cmd.slice(1))
      }
    },
  }
  for(const op of ['moveTo','lineTo','arc','arcTo','ellipse','rect','roundRect',
    'quadraticCurveTo','bezierCurveTo','closePath']) {
    ctx[op]=(...args)=>path.push([op,...args])
  }
  for(const op of ['translate','rotate','scale','transform','setTransform','fillText','strokeText']) {
    ctx[op]=(...args)=>canvas.marks.push([op,...args])
  }
  return canvas
}

function checkLips(canvas,label) {
  assert.ok(canvas.lips,`${label} 未画出嘴型`)
  const [[left,y],upper,lower]=canvas.lips
  const [,,,,right,endY]=upper
  assert.ok(left<right,label)
  assert.equal(y,endY,label)
  assert.deepEqual(lower.slice(4),[left,y],label)
  for(const [x1,y1,x2,y2] of [upper,lower,[left,y,right,endY]]) {
    assert.ok(Math.abs(x1+x2-canvas.width)<1e-6,label)
    assert.ok(Number.isFinite(y1) && y1===y2,label)
  }
}

test('保留原表情包的 15 套时序，新增 15 套，全部 ID 唯一且可以播放',()=>{
  const canvas=recordingCanvas()
  const face=createFace(canvas,data)
  assert.deepEqual([canvas.width,canvas.height],[284,240])
  assert.equal(face.expressions.length,30)
  assert.equal(new Set(face.expressions.map(e=>e.id)).size,30)
  assert.equal(face.expressions.filter(e=>e.isNew===true).length,15)
  for(const asset of data.library.assets) {
    const scene=face.expressions.find(e=>e.id===asset.id)
    assert.ok(scene && !scene.isNew,asset.id)
    assert.deepEqual(scene.frame_ms,asset.frame_ms,asset.id)
  }
  for(const scene of face.expressions){
    assert.ok(typeof scene.id==='string' && scene.id.trim())
    assert.ok(Array.isArray(scene.frame_ms) && scene.frame_ms.length>0,scene.id)
    assert.ok(scene.frame_ms.every(ms=>Number.isFinite(ms) && ms>0),scene.id)
    assert.ok(face.play(scene.id))
    assert.equal(face.current,scene.id)
  }
  assert.equal(face.play('invalid'),false)
})

test('全部表情的预览和循环嘴角对称，静音循环仍有动画',()=>{
  const canvas=recordingCanvas()
  const face=createFace(canvas,data)
  let time=0
  for(const {id,frame_ms} of face.expressions) {
    canvas.lips=null
    face.drawPreview(id)
    checkLips(canvas,id+' 预览')
    face.play(id)
    // 只比较第二轮的绘制内容，排除切换表情和说话带来的变化。
    const frames=new Set()
    for(let loop=0;loop<2;loop++) {
      for(const ms of frame_ms) {
        for(const fraction of [.25,.5,.75,1]) {
          const t=time+ms*fraction
          face.draw(t)
          checkLips(canvas,`${id} ${t}ms`)
          if(loop===1) frames.add(JSON.stringify(canvas.marks))
        }
        time+=ms
      }
    }
    assert.ok(frames.size>1,`${id} 循环画面没有变化`)
  }
})

test('任意两个表情在播放中途切换，过渡帧嘴角等高且左右对称',()=>{
  const canvas=recordingCanvas()
  const face=createFace(canvas,data)
  let time=0
  for(const from of face.expressions) {
    const midpoint=from.frame_ms.reduce((sum,ms)=>sum+ms,0)/2
    for(const to of face.expressions) {
      if(from===to) continue
      face.play(from.id)
      face.draw(time+=midpoint)
      face.play(to.id)
      for(const fraction of [.25,.5,.75,1]) {
        face.draw(time+to.frame_ms[0]*fraction)
        checkLips(canvas,`${from.id} → ${to.id} @ ${fraction}`)
      }
      time+=to.frame_ms[0]
    }
  }
})

test('全部表情说话时嘴型能开合且嘴角对称，停止后恢复原嘴型',()=>{
  const canvas=recordingCanvas()
  const face=createFace(canvas,data)
  const gap=()=>canvas.lips[2][1]-canvas.lips[1][1]
  let time=0
  for(const {id,frame_ms} of face.expressions) {
    face.play(id)
    const gaps=new Set()
    for(const ms of frame_ms) {
      for(const fraction of [.25,.5,.75,1]){
        face.draw(time+ms*fraction,true)
        checkLips(canvas,id+' 说话')
        gaps.add(gap())
      }
      time+=ms
    }
    assert.ok(gaps.size>1,`${id} 说话时嘴型没有变化`)
    // 同一表情在同一播放位置比较，避免把表情自身的张嘴动作算作语音响应。
    const duration=frame_ms.reduce((sum,ms)=>sum+ms,0)
    face.draw(time+=duration)
    const silent=canvas.lips
    face.draw(time+=duration,.15)
    checkLips(canvas,id+' 轻声')
    const quiet=gap()
    face.draw(time+=duration,.85)
    checkLips(canvas,id+' 大声')
    assert.ok(gap()>quiet,`${id} 嘴型未随音量张开`)
    face.draw(time+=duration)
    checkLips(canvas,id+' 停止说话')
    assert.deepEqual(canvas.lips,silent,id)
  }
  face.play('surprised')
  face.draw(time+=400)
  const before=gap(), talking=[]
  for(let i=0;i<20;i++) {
    face.draw(time+=16,true)
    checkLips(canvas,'surprised')
    talking.push(gap())
  }
  face.draw(time+120)
  assert.ok(Math.min(...talking)<before/4)
  assert.equal(gap(),before)
})
test('打印件装配层级及轴心与 STEP 相符',async()=>{
  const doc=await new NodeIO().read('public/deskbot.glb')
  const nodes=doc.getRoot().listNodes()
  const node=id=>nodes.find(n=>n.getName()===id)
  assert.equal(doc.getRoot().listMeshes().length,19)
  assert.ok(node('body').listChildren().includes(node('brep_1')))
  assert.ok(node('pitch').listChildren().includes(node('brep_12')))
  assert.ok(node('yaw').listChildren().includes(node('pitch')))
  assert.ok(node('gear').listChildren().includes(node('brep_24')))
  const pivot=node('pitch').getWorldTranslation().map(x=>Number((x*1000).toFixed(4)))
  assert.deepEqual(pivot,[0,27.5748,6.3006])
})
