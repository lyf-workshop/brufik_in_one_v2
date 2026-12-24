import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createFace } from './face.js'
import { readAsset } from './assets.js'

const rad = THREE.MathUtils.degToRad
const mm = n => n * .001
const vec = (x,y,z) => new THREE.Vector3(mm(x),mm(y),mm(z))
const base = -53.1087

function makeLens(body) {
  // 相机装在机身前壳上，孔轴相对水平线上仰约 9.2°。
  const mount = new THREE.Group()
  mount.position.copy(vec(0, -24.83, 23.48))
  mount.rotation.x = -.161
  body.add(mount)
  function disk(radius, depth, z, color, metalness=.24, roughness=.34) {
    const geo = new THREE.CylinderGeometry(mm(radius),mm(radius),mm(depth),64)
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({color,metalness,roughness}))
    mesh.rotation.x=Math.PI/2
    mesh.position.z=mm(z)
    mount.add(mesh)
  }
  disk(5.1,4.5,-1.6,0x202633)
  disk(4.7,.42,.72,0x465261,.75)
  disk(4.38,.44,.77,0x111723)
  disk(3.24,.21,.99,0x39455b,.75)
  disk(2.98,.18,1.1,0x0c1221)
  disk(2.38,.12,1.22,0x142847)
  disk(1.72,.08,1.32,0x0a101a)
  for (const [x,y,r,c] of [[-.9,1.15,.65,0xc2dbff],[1.3,-.8,.33,0x5684d9]]) {
    const glint = new THREE.Mesh(new THREE.CircleGeometry(mm(r),16),new THREE.MeshBasicMaterial({color:c}))
    glint.position.copy(vec(x,y,1.38))
    mount.add(glint)
  }
}

// 内开口 34.18 × 29.16 mm。实际圆角由前壳遮罩，玻璃表面增加一层微弱反光。
function makeDisplay(pitch, data) {
  const canvas = document.createElement('canvas')
  const face = createFace(canvas,data)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  const shader = new THREE.ShaderMaterial({
    uniforms:{ image:{ value:tex } },
    vertexShader: `
      varying vec2 st;
      void main(){
        st=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 st;
      uniform sampler2D image;
      void main(){
        vec3 pixel=texture2D(image,st).rgb;
        float halo=0.;
        for(int i=0;i<8;i++){
          float a=float(i)*.785398;
          vec2 u=vec2(cos(a),sin(a));
          halo+=texture2D(image,st+u*.012).g*.012+texture2D(image,st+u*.026).g*.004;
        }
        vec3 glass=vec3(.003,.006,.014)+vec3(.017,.022,.03)*pow(st.y,3.);
        glass+=vec3(.016,.020,.024)*smoothstep(.55,.98,st.y-st.x*.48);
        gl_FragColor=vec4(glass+pixel*vec3(1.,.89,1.)+vec3(.16,.68,1.)*halo,1.);
        #include <colorspace_fragment>
      }`
  })
  const display = new THREE.Mesh(new THREE.PlaneGeometry(mm(34.55),mm(29.2)),shader)
  display.position.copy(vec(0,28.0295-27.5748,26.668-6.3006))
  pitch.add(display)
  const panel = new THREE.Mesh(new THREE.BoxGeometry(.039,.0328,.0013), new THREE.MeshBasicMaterial({color:0x111621}))
  panel.position.copy(display.position)
  panel.position.z-=.00068
  pitch.add(panel)
  return {face,update:(t,speaking)=>{
    const changed=face.draw(t,speaking)
    if (changed) tex.needsUpdate=true
    return changed
  }}
}

function makeStage(scene) {
  // Soft contact shadows follow the rounded-square foot. Keep the backdrop transparent.
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=512
  const ctx=canvas.getContext('2d')
  const material = new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(canvas),transparent:true,depthWrite:false})
  for (const [dx,dy,w,h,blur,alpha] of [[26,5,255,212,35,.16],[9,0,200,178,16,.21],[0,-6,176,152,6,.27]]) {
    ctx.filter='blur('+blur+'px)'
    ctx.fillStyle='rgba(16,36,68,'+alpha+')'
    ctx.beginPath()
    ctx.roundRect(256-w/2+dx,256-h/2+dy,w,h,Math.min(h*.45,64))
    ctx.fill()
  }
  material.map.colorSpace=THREE.SRGBColorSpace
  const shadow=new THREE.Mesh(new THREE.PlaneGeometry(.154,.154),material)
  shadow.rotation.x=-Math.PI/2
  shadow.position.y=mm(base-.05)
  scene.add(shadow)
  const grid=new THREE.Group()
  scene.add(grid)
  grid.position.y=mm(base-.25)
  function circle(radius,alpha){
    const mesh = new THREE.Mesh(new THREE.RingGeometry(mm(radius-.10),mm(radius+.10),180),
      new THREE.MeshBasicMaterial({color:0x7794bd,transparent:true,opacity:alpha,depthWrite:false}))
    mesh.rotation.x=-Math.PI/2
    grid.add(mesh)
  }
  circle(50,.42)
  circle(55,.22)
  const marks=[]
  for(let i=0;i<120;i++){
    const a=i*Math.PI/60
    const inner=i%10===0?51:52.9
    marks.push(mm(inner*Math.cos(a)),0,mm(inner*Math.sin(a)),mm(54.8*Math.cos(a)),0,mm(54.8*Math.sin(a)))
  }
  const ticks=new THREE.BufferGeometry()
  ticks.setAttribute('position',new THREE.Float32BufferAttribute(marks,3))
  grid.add(new THREE.LineSegments(ticks,new THREE.LineBasicMaterial({color:0x6985aa,transparent:true,opacity:.44})))
  return grid
}

export async function createScene(container, data) {
  const renderer = new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'})
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1,2))
  renderer.domElement.setAttribute('aria-label','小歪 V2 三维模型，按住拖动可旋转视角')
  container.append(renderer.domElement)
  const scene=new THREE.Scene()
  const camera=new THREE.PerspectiveCamera(29,1,.01,1.4)
  const orbit=new OrbitControls(camera,renderer.domElement)
  orbit.target.copy(vec(0,0,0))
  orbit.enableDamping=true
  orbit.enablePan=false
  orbit.dampingFactor=.13
  orbit.minPolarAngle=rad(24)
  orbit.maxPolarAngle=rad(105)
  const grid=makeStage(scene)
  const glb=await readAsset('deskbot.glb')
  const model=await new GLTFLoader().parseAsync(await glb.arrayBuffer(), '')
  scene.add(model.scene)
  const {yaw,pitch,gear,body}=Object.fromEntries(['yaw','pitch','gear','body'].map(n=>[n,model.scene.getObjectByName(n)]))
  const display=makeDisplay(pitch,data)
  makeLens(body)
  scene.add(new THREE.HemisphereLight(0xf5f8ff,0xb0bad2,1.34))
  function light(pos,color,power) {
    const source = new THREE.DirectionalLight(color,power)
    source.position.set(...pos)
    scene.add(source)
  }
  light([-4,4,4],0xfff7ef,1.8)
  light([3,1,4],0xdceaff,.67)
  light([3,3,-4],0xe0edff,1.42)
  light([-3,0,-3],0xfffcf4,.4)
  model.scene.traverse(mesh=>{
    if(!mesh.isMesh || mesh.material.name!=='shell') return
    mesh.material=mesh.material.clone()
    mesh.material.color.set(0xf4f2ec)
    // Approximate occlusion beneath the chin and around the neck, in model-space mm.
    const g=mesh.geometry, pos=g.attributes.position
    const rgb=[]
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i)*1000, y=pos.getY(i)*1000, z=pos.getZ(i)*1000
      let f=1
      if(['brep_1','brep_2'].includes(mesh.name)){
        const r=Math.hypot(x,z+2.14)
        f*=1-.58*Math.exp(-Math.max(0,r-9)*.069)*Math.exp(-Math.max(0,-y-5)*.16)
        f*=1-.14*THREE.MathUtils.smoothstep(-y,33,44)
      } else if(mesh.name==='brep_12'||mesh.name==='brep_13'){
        f*=1-.2*THREE.MathUtils.smoothstep(-y,17,25)
      }
      rgb.push(f,f,f)
    }
    g.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3))
    mesh.material.vertexColors=true
  })
  let distance=.32, dirty=true, previousGrid=true
  orbit.addEventListener('change',()=>{dirty=true})
  const views={perspective:[-24,12],front:[0,0],side:[-90,0],rear:[180,6],top:[0,65]}
  let transitioning=null
  function view(name,instant=false){
    const [az,el]=views[name]
    const dest=new THREE.Spherical(distance,rad(90-el),rad(az))
    if(instant) {camera.position.setFromSpherical(dest); orbit.update();return}
    const start=new THREE.Spherical().setFromVector3(camera.position)
    dest.theta=start.theta+Math.atan2(Math.sin(dest.theta-start.theta),Math.cos(dest.theta-start.theta))
    transitioning={start,dest,since:performance.now()}
  }
  orbit.addEventListener('start',()=>{transitioning=null})
  function resize(){
    const w=container.clientWidth,h=container.clientHeight
    if(!w||!h)return
    dirty=true
    const zoom=distance/(camera.position.length()||distance)
    camera.aspect=w/h
    distance=Math.max(.296,.222/camera.aspect)
    orbit.minDistance=distance*.52
    orbit.maxDistance=distance*1.82
    camera.position.setLength(distance/zoom)
    camera.updateProjectionMatrix()
    renderer.setSize(w,h,false)
    orbit.update()
  }
  view('perspective',true)
  resize()
  const observer=new ResizeObserver(resize)
  observer.observe(container)
  function zoomBy(ratio){
    transitioning=null
    camera.position.setLength(THREE.MathUtils.clamp(camera.position.length()/ratio,orbit.minDistance,orbit.maxDistance))
    orbit.update()
  }
  function render(t,pose,speaking){
    if(transitioning){
      const {start,dest,since}=transitioning
      const p=THREE.MathUtils.smoothstep((performance.now()-since)/420,0,1)
      camera.position.setFromSpherical(new THREE.Spherical(
        THREE.MathUtils.lerp(start.radius,dest.radius,p),
        THREE.MathUtils.lerp(start.phi,dest.phi,p),
        THREE.MathUtils.lerp(start.theta,dest.theta,p)))
      if(p>=1) transitioning=null
    }
    orbit.update()
    // The small 15-tooth pinion drives the 18-tooth yaw gear.
    const moved=Math.abs(rad(pose.x-90)-gear.rotation.y)>.00001 ||
      Math.abs(rad(pose.y-90)-pitch.rotation.x)>.00001
    gear.rotation.y=rad(pose.x-90)
    yaw.rotation.y=-gear.rotation.y*15/18
    pitch.rotation.x=rad(pose.y-90)
    if(!display.update(t,speaking) && !dirty && !moved && previousGrid===grid.visible)return
    dirty=false
    previousGrid=grid.visible
    renderer.render(scene,camera)
  }
  return {face:display.face,render,view,zoomBy,grid,orbit,
    get zoom(){return distance/camera.position.length()},
    capture(){
      renderer.render(scene,camera)
      const source=renderer.domElement
      const canvas=document.createElement('canvas')
      canvas.width=source.width
      canvas.height=source.height
      const c=canvas.getContext('2d')
      const bg=c.createLinearGradient(0,0,canvas.width,canvas.height)
      bg.addColorStop(0,'#f6f9ff')
      bg.addColorStop(1,'#dce7f7')
      c.fillStyle=bg
      c.fillRect(0,0,canvas.width,canvas.height)
      c.drawImage(source,0,0)
      return canvas.toDataURL('image/png')
    }
  }
}
