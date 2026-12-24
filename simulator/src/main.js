import { createIcons, ArrowUp, Mic, Square, Trash2, ArrowDownUp, ArrowLeftRight, AudioLines, Box, Camera, ChevronDown, Cloud,
  ChevronRight, CircleHelp, Focus, Grid2x2, LoaderCircle, Maximize, Minimize, MousePointer2,
  Move3d, RotateCcw, ScanFace, SlidersHorizontal, Smile, X, ArrowUpLeft, ArrowUpRight, Plus, Minus,
  ArrowDownLeft, ArrowDownRight, ChevronsUpDown, ChevronsLeftRight,
  RotateCw, Zap, Music2, Eye, Rabbit, Search, Crosshair, MoveUp, MoveDown, MoveLeft, MoveRight, Sparkles } from 'lucide'
import { createMotion, followTarget } from './motion.js'
import { createScene } from './scene.js'
import { createFace } from './face.js'
import { createTracker } from './tracker.js'
import { readAsset } from './assets.js'
import { setupCloud } from './cloud.js'
import { setupVoice } from './voice.js'

const $=q=>document.querySelector(q)
const all=q=>document.querySelectorAll(q)
const icons={ ArrowUp, Mic, Square, Trash2, ArrowDownUp, ArrowLeftRight, AudioLines, Box, Camera, ChevronDown, ChevronRight, Cloud,
  CircleHelp, Focus, Grid2x2, LoaderCircle, Maximize, Minimize, MousePointer2, Move3d,
  RotateCcw, ScanFace, SlidersHorizontal, Smile, X, ArrowUpLeft, ArrowUpRight, ArrowDownLeft, Plus, Minus,
  ArrowDownRight, ChevronsUpDown, ChevronsLeftRight, RotateCw, Zap,
  Music2, Eye, Rabbit, Search, Crosshair, MoveUp, MoveDown, MoveLeft, MoveRight, Sparkles }
const refreshIcons=()=>createIcons({icons})
const icon=name=>'<i data-lucide="'+name+'"></i>'
const moveIcons={
  center:'crosshair',look_left:'move-left',look_right:'move-right',look_up:'move-up',look_down:'move-down',
  look_upper_left:'arrow-up-left',look_upper_right:'arrow-up-right',look_lower_left:'arrow-down-left',
  look_lower_right:'arrow-down-right',tilt_curious:'search',double_take:'eye',nod_head:'arrow-down-up',
  shake_head:'arrow-left-right',nod_head_fast:'chevrons-up-down',shake_head_fast:'chevrons-left-right',
  dj:'music-2',go_play:'rabbit',perk_up:'zap',clockwise:'rotate-cw',counterclockwise:'rotate-ccw'
}
const favorites=['idle','happy','shy','wink','love','starry','kitty','cool']
const moves=['nod_head','shake_head','tilt_curious','perk_up','double_take','dj']
const shortNames={tilt_curious:'歪头',double_take:'回头看',dj:'蹦迪'}
const hints={manual:'拖动旋转视角   ·   滚轮缩放   ·   双击复位',
  sample:'样图发送到云端   ·   未开启相机', remote:'画面正发送到你的 VPS   ·   切换模式关闭相机',
  pointer:'在画面中移动鼠标或手指，小歪会看向你',face:'画面仅在本机处理   ·   切换模式关闭相机'}
let timer
function toast(text,ms=2400) {
  clearTimeout(timer)
  const box=$('#notice')
  box.textContent=text
  box.hidden=false
  timer=setTimeout(()=>{ box.hidden=true },ms)
}

async function init() {
  refreshIcons()
  const [data,servo]=await Promise.all(['data/face.json','data/servo.json'].map(async path=>(await readAsset(path)).json()))
  const scene=await createScene($('#viewport'),data)
  const state=createMotion(servo)
  const {face}=scene
  const previewCanvas=document.createElement('canvas')
  const preview=createFace(previewCanvas,data)
  const dialog=$('#library')
  const fresh=face.expressions.filter(f=>f.isNew).map(f=>f.id)
  const classic=face.expressions.filter(f=>!f.isNew).map(f=>f.id)
  const groups={all:[...fresh,...classic],new:fresh,classic}
  $('#faceCount').textContent=groups.all.length
  let hovered=null
  const allowMotion=matchMedia('(prefers-reduced-motion: no-preference)')
  let mode='manual',target={x:90,y:90},last=0,activeMove
  let selected='idle',reaction='',until=0,seen=0,gaze=0,watching=false,away=0
  let inCamera=false
  const neutral=()=>({x:90,y:90})
  function markFace(){
    all('[data-face]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.face===selected)))
  }
  function pickFace(id) {
    cloud?.cancelCommand()
    selected=id
    reaction=''
    face.play(id)
    if(!$('#faces [data-face="'+id+'"]')){
      buildFaces($('#faces'),[...favorites.slice(0,-1),id])
    }
    markFace()
    dialog.close()
    $('#content').replaceChildren()
  }
  function drawThumb(btn,elapsed) {
    preview.drawPreview(btn.dataset.face,elapsed)
    const ctx=btn.firstElementChild.getContext('2d')
    ctx.globalCompositeOperation='source-over'
    ctx.fillStyle='#101827'
    ctx.fillRect(0,0,174,126)
    ctx.globalCompositeOperation='screen'
    ctx.drawImage(previewCanvas,14,27,256,186,0,0,174,126)
  }
  function stopPreview(btn) {
    if(!hovered || (btn && btn!==hovered.btn))return
    drawThumb(hovered.btn)
    hovered=null
  }
  function startPreview(btn) {
    if(!allowMotion.matches || btn===hovered?.btn)return
    stopPreview()
    hovered={btn,start:performance.now(),last:0}
  }
  function buildFaces(root,ids) {
    stopPreview()
    root.className='faces'
    root.replaceChildren()
    for(const id of ids) {
      const option=face.expressions.find(e=>e.id===id)
      const btn=document.createElement('button')
      const thumb=document.createElement('canvas')
      btn.dataset.face=id
      btn.append(thumb,document.createTextNode(option.title))
      btn.onclick=()=>pickFace(id)
      thumb.width=174
      thumb.height=126
      drawThumb(btn)
      btn.onpointerenter=e=>{if(e.pointerType==='mouse')startPreview(btn)}
      btn.onpointerleave=btn.onblur=()=>stopPreview(btn)
      btn.onfocus=()=>{if(btn.matches(':focus-visible'))startPreview(btn)}
      root.append(btn)
    }
    markFace()
  }
  const filters=$('#faceFilters')
  function showGroup(key){
    for(const btn of filters.children) btn.setAttribute('aria-pressed',String(btn.dataset.filter===key))
    buildFaces($('#content'),groups[key])
    $('#content').scrollTop=0
  }
  for(const btn of filters.children) {
    const key=btn.dataset.filter
    btn.append(' '+groups[key].length)
    btn.onclick=()=>showGroup(key)
  }
  dialog.addEventListener('close',()=>stopPreview())
  function buildMoves(root,ids) {
    root.className='moves'
    root.replaceChildren()
    for(const id of ids){
      const move=servo.presets.find(m=>m.id===id)
      const btn=document.createElement('button')
      btn.dataset.move=id
      btn.title=move.desc
      btn.innerHTML=icon(moveIcons[id]||'sparkles')
      btn.append(root.id==='moves' ? shortNames[id]||move.label : move.label)
      btn.onclick=()=>perform(id)
      root.append(btn)
    }
    refreshIcons()
  }
  function perform(id){
    dialog.close()
    $('#content').replaceChildren()
    manual()
    state.run(id,performance.now())
    activeMove=null
    if(!moves.includes(id)&&id!=='center') toast(servo.presets.find(p=>p.id===id).label,1100)
  }
  function openDialog(kind) {
    const content=$('#content')
    $('#dialogTitle').textContent={faces:'表情库',moves:'全部动作',help:'使用说明'}[kind]
    filters.hidden=kind!=='faces'
    if(kind==='faces') showGroup('all')
    else if(kind==='moves') buildMoves(content,servo.presets.map(p=>p.id))
    else {
      content.className=''
      content.replaceChildren($('#guide').content.cloneNode(true))
    }
    dialog.showModal()
  }
  $('#help').onclick=()=>openDialog('help')
  $('#moreFaces').onclick=()=>openDialog('faces')
  $('#moreMoves').onclick=()=>openDialog('moves')
  $('#closeDialog').onclick=()=>dialog.close()
  dialog.onclick=e=>{
    const bounds=dialog.getBoundingClientRect()
    if(e.target===dialog && (e.clientX<bounds.left || e.clientX>bounds.right ||
      e.clientY<bounds.top || e.clientY>bounds.bottom)) dialog.close()
  }
  buildFaces($('#faces'),favorites)
  buildMoves($('#moves'),moves)
  $('#center').onclick=()=>perform('center')
  $('#talk').onchange=e=>toast(e.target.checked?'正在模拟说话口型，不播放声音':'已关闭模拟口型',1600)

  const x=$('#xServo'),y=$('#yServo')
  for (const [axis,slider] of [['x',x],['y',y]]){
    slider.min=servo[axis+'Min']
    slider.max=servo[axis+'Max']
    slider.oninput=()=>{ manual(); state.set(+x.value,+y.value) }
  }
  function sliderValue(input,value,output){
    const n=Math.round(value)
    if(input.dataset.current===String(n))return
    input.dataset.current=n
    input.value=n
    input.style.setProperty('--pos',100*(n-input.min)/(input.max-input.min)+'%')
    output.textContent=n+'°'
  }
  const video=$('#camera')
  const card=$('#cameraCard')
  const status=$('#cameraStatus')
  const box=$('#faceBox')
  const tracker=createTracker(video,observation)
  const cloud=setupCloud({
    changeMode, observation, toast,
    action({move,expression,text}){
      perform(move)
      react(expression,3500)
      toast(text,3500)
    },
  })
  function react(id,ms){
    reaction=id
    until=performance.now()+ms
    face.play(id)
  }
  function observation(result){
    if(!['face','sample','remote'].includes(mode))return
    if(result.error){ changeMode('manual');toast(result.error,5000);return }
    const t=performance.now()
    box.hidden=!result.found
    if(result.found) {
      const {x,y,width,height}=result.box
      Object.assign(box.style,{left:100*(1-x-width)+'%',top:100*y+'%',width:width*100+'%',height:height*100+'%'})
      target=result.pose ?? followTarget(1-result.x,result.y)
      status.textContent=result.looking?'正在对视':'正在跟随'
      if(!seen || t-seen>2300) react(seen?'surprised':'greeting',1450)
      seen=t
      away=0
      if(result.looking){
        gaze ||= t
        if(!watching && t-gaze>2600){watching=true;react('shy',2000)}
      }else{ gaze=0; watching=false }
    } else {
      status.textContent='寻找人脸'
      gaze=0
      watching=false
      if(seen && t-seen>900){
        target=neutral()
        if(!away){away=t;react('curious',1700)}
      }
    }
  }
  function manual(){
    if(mode!=='manual')changeMode('manual')
    else cloud?.cancelCommand()
  }
  async function changeMode(next){
    if(next===mode)return
    tracker.stop()
    cloud?.stop()
    mode=next
    inCamera=false
    card.hidden=true
    box.hidden=true
    seen=gaze=away=0
    watching=false
    if(reaction)face.play(selected)
    reaction=''
    state.set(state.pose.x,state.pose.y)
    target=neutral()
    scene.orbit.enableRotate=next!=='pointer'
    $('#hint').textContent=hints[next]
    all('[data-mode]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.mode===next)))
    if(next==='manual')state.run('center',performance.now())
    else {
      selectView('front')
      if(next==='remote' || next==='sample'){
        card.hidden=false
        status.textContent=next==='remote'?'启动云端相机…':'加载样图…'
        cloud.start(next)
      }else if(next==='face'){
        card.hidden=false
        status.textContent='启动相机…'
        const ok=await tracker.start()
        if(mode==='face' && ok){inCamera=true;status.textContent='寻找人脸'}
      }
    }
  }
  all('[data-mode]').forEach(btn=>btn.onclick=()=>{
    const next=btn.dataset.mode
    if(next==='remote' || next==='sample'){
      if(cloud)changeMode(mode===next?'manual':next)
    }else changeMode(next)
  })
  $('#stopCamera').onclick=manual
  window.addEventListener('pagehide',manual)
  function point(e){
    if(mode!=='pointer')return
    const r=$('#viewport').getBoundingClientRect()
    target=followTarget((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height)
  }
  $('#viewport').addEventListener('pointermove',point)
  $('#viewport').addEventListener('pointerdown',point)
  $('#viewport').addEventListener('pointerleave',()=>{if(mode==='pointer')target=neutral()})

  const list=$('#viewList'), viewButton=$('#viewButton')
  function menu(open){
    list.hidden=!open
    viewButton.setAttribute('aria-expanded',String(open))
  }
  function selectView(view) {
    scene.view(view)
    $('#viewLabel').textContent=$('[data-view="'+view+'"]').textContent
    menu(false)
  }
  viewButton.onclick=()=>menu(list.hidden)
  all('[data-view]').forEach(btn=>btn.onclick=()=>selectView(btn.dataset.view))
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('.select-wrap'))menu(false)})
  $('#viewport').addEventListener('dblclick',()=>selectView('perspective'))
  $('#viewport').addEventListener('pointermove',e=>{
    if(e.buttons && mode!=='pointer')$('#viewLabel').textContent='自由视角'
  })
  $('#resetView').onclick=()=>selectView('perspective')
  $('#grid').onclick=e=>{
    scene.grid.visible=!scene.grid.visible
    $('main').classList.toggle('no-grid',!scene.grid.visible)
    e.currentTarget.setAttribute('aria-pressed',String(scene.grid.visible))
  }
  $('#increase').onclick=()=>scene.zoomBy(1.15)
  $('#decrease').onclick=()=>scene.zoomBy(1/1.15)
  $('#zoomValue').onclick=()=>scene.zoomBy(1/scene.zoom)
  $('#expand').onclick=async()=>{
    try{
      if(document.fullscreenElement) await document.exitFullscreen()
      else await $('#stage').requestFullscreen()
    }catch{toast('当前浏览器不支持全屏')}
  }
  document.onfullscreenchange=()=>{
    $('#expand').innerHTML=icon(document.fullscreenElement?'minimize':'maximize')
    $('#expand').title=document.fullscreenElement?'退出全屏':'全屏查看'
    refreshIcons()
  }
  $('#capture').onclick=()=>{
    const a=document.createElement('a')
    a.download='小歪-'+face.current+'-'+Date.now()+'.png'
    a.href=scene.capture()
    a.click()
    toast('已生成模型截图')
  }
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape')menu(false)
    if(dialog.open || e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input'))return
    const key=e.key
    if(key===' ' && !e.target.matches('button')){e.preventDefault();perform('center')}
    const dx=key==='ArrowLeft'?5:key==='ArrowRight'?-5:0
    const dy=key==='ArrowUp'?-4:key==='ArrowDown'?4:0
    if(dx||dy){e.preventDefault();manual();state.set(state.pose.x+dx,state.pose.y+dy)}
  })

  const voice=setupVoice()
  let lastZoom=0
  function animate(t) {
    if(hovered && t-hovered.last>=40){
      drawThumb(hovered.btn,Math.max(0,t-hovered.start))
      hovered.last=t
    }
    const elapsed=Math.min(80,t-last)
    last=t
    if((inCamera || mode==='remote' || mode==='sample') && seen && t-seen>1600) target=neutral()
    if(mode!=='manual') state.follow(target,elapsed)
    const pose=state.sample(t)
    if(reaction && t>=until){reaction='';face.play(selected)}
    if(activeMove!==state.active) {
      activeMove=state.active
      all('[data-move]').forEach(btn=>btn.classList.toggle('active',btn.dataset.move===activeMove))
    }
    sliderValue(x,pose.x,$('#xValue'))
    sliderValue(y,pose.y,$('#yValue'))
    scene.render(t,pose,voice?.mouth || $('#talk').checked || cloud?.speaking)
    const z=Math.round(scene.zoom*100)
    if(lastZoom!==z){$('#zoomValue').textContent=z+'%';lastZoom=z}
    requestAnimationFrame(animate)
  }
  $('#loading').hidden=true
  requestAnimationFrame(animate)
}
init().catch(error=>{
  console.error(error)
  $('#loading').textContent='加载失败，请检查模型资源并使用支持 WebGL 2 的浏览器。'
})
