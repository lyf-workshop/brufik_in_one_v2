import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, copyFile, cp } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Document, NodeIO } from '@gltf-transform/core'
import initOCCT from 'occt-import-js'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const source = '../hardware/mechanical/小歪机器人v2.0打印件stp.stp'
const out = 'public/deskbot.glb'
const mm = v => v.map(n => n / 1000)
const axes = { yaw: [0, 0, -2.1369], pitch: [0, 27.5748, 6.3006], gear: [-12.581, -20.35, 1.813], body: [0, 0, 0] }
const subtract = (p, center) => p.map((n,i) => n-center[i])

async function buildModel() {
  const step = await readFile(source)
  const key = hash(step) + hash(await readFile(new URL(import.meta.url)))
  if (await readFile(out+'.hash','utf8').catch(() => '') === key) {
    const glb = await readFile(out).catch(() => null)
    if (glb?.toString('utf8',0,4) === 'glTF' && glb.readUInt32LE(8) === glb.length) return
  }
  console.log('STEP → GLB   小歪 V2.0')
  // The export contains a single product. Open Cascade returns one unnamed mesh per solid in source order.
  const ids = Array.from(step.toString('latin1').matchAll(/MANIFOLD_SOLID_BREP\('brep_(\d+)'/g), m => +m[1])
  const occt = await initOCCT()
  const result = occt.ReadStepFile(step, {
    linearUnit: 'millimeter', linearDeflectionType: 'absolute_value',
    linearDeflection: 0.033, angularDeflection: 0.21
  })
  if (!result.success || ids.join() !== '1,2,3,31,5,6,7,8,24,10,30,12,13,14,15,16,26,18,19' ||
      result.meshes.length !== ids.length) throw new Error('STEP 装配已更改，请重新核对关节和实体顺序')
  const doc = new Document()
  const scene = doc.createScene('Deskbot V2')
  const buf = doc.createBuffer()
  const group = name => doc.createNode(name)
  const nodes = { body: group('body'), yaw: group('yaw'), pitch: group('pitch'), gear: group('gear') }
  scene.addChild(nodes.body)
  nodes.body.addChild(nodes.yaw.setTranslation(mm(axes.yaw)))
  nodes.body.addChild(nodes.gear.setTranslation(mm(axes.gear)))
  nodes.yaw.addChild(nodes.pitch.setTranslation(mm(subtract(axes.pitch,axes.yaw))))
  const materials = {
    shell: doc.createMaterial('shell').setBaseColorFactor([.90,.90,.89,1]).setMetallicFactor(0).setRoughnessFactor(.54),
    sole: doc.createMaterial('sole').setBaseColorFactor([.19,.21,.24,1]).setMetallicFactor(0).setRoughnessFactor(.58),
    graphite: doc.createMaterial('graphite').setBaseColorFactor([.042,.05,.064,1]).setMetallicFactor(0).setRoughnessFactor(.55),
    inside: doc.createMaterial('inside').setBaseColorFactor([.16,.18,.23,1]).setMetallicFactor(0).setRoughnessFactor(.65)
  }
  // Right handed CAD (front +Y, vertical +Z) to glTF (front +Z, vertical +Y).
  function vector(data, origin, scale) {
    const out = new Float32Array(data.length)
    for (let i=0; i<data.length; i+=3) {
      out[i]=(-data[i]-origin[0])*scale
      out[i+1]=(data[i+2]-origin[1])*scale
      out[i+2]=(data[i+1]-origin[2])*scale
    }
    return out
  }
  const access = (type,array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buf)
  for (const [i,m] of result.meshes.entries()) {
    const id = ids[i]
    const joint = [12,13,15,16,26,18].includes(id) ? 'pitch' :
      [8,10,14].includes(id) ? 'yaw' : id===24 ? 'gear' : 'body'
    const mat = [1,2,12,13].includes(id) ? 'shell' : id===3 ? 'sole' :
      [8,10,14,24,30,19].includes(id) ? 'graphite' : 'inside'
    const attr = m.attributes
    const pos = vector(attr.position.array,axes[joint],.001)
    const normal = vector(attr.normal.array,axes.body,1)
    const index = pos.length/3<65535 ? new Uint16Array(m.index.array) : new Uint32Array(m.index.array)
    const prim = doc.createPrimitive().setMaterial(materials[mat])
      .setAttribute('POSITION',access('VEC3',pos))
      .setAttribute('NORMAL',access('VEC3',normal))
      .setIndices(access('SCALAR',index))
    const name = 'brep_'+id
    nodes[joint].addChild(group(name).setMesh(doc.createMesh(name).addPrimitive(prim)))
  }
  doc.getRoot().getAsset().copyright = 'Brufik in One V2.0 · CERN-OHL-S-2.0 · hardware/mechanical'
  await new NodeIO().write(out,doc)
  await writeFile(out+'.hash',key)
  console.log('19 个打印件已转换，保留水平轴、俯仰轴和传动齿轮。')
}

async function prepareVision(){
  await mkdir('public/vision',{recursive:true})
  await cp('node_modules/@mediapipe/tasks-vision/wasm','public/vision/wasm',{recursive:true})
  const path='public/vision/face_landmarker.task'
  const expected='64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'
  const file=await readFile(path).catch(()=>null)
  if(file && hash(file)===expected) return
  try {
    const response=await fetch('https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',{signal:AbortSignal.timeout(20000)})
    const body=Buffer.from(await response.arrayBuffer())
    if (!response.ok || hash(body)!==expected) throw Error('模型校验失败')
    await writeFile(path,body)
  } catch (e) {
    console.warn('未取得人脸模型，手动、鼠标跟随和动作仍可用。',e.message)
  }
}
await mkdir('public/data',{recursive:true})
await Promise.all([
  copyFile('../service/src/deskbot_server/pb/data/face_package.json','public/data/face.json'),
  copyFile('../service/data/servo.json','public/data/servo.json'),
  prepareVision(), buildModel()
])
