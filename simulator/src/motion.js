const clamp = (v,lo,hi)=>Math.max(lo,Math.min(v,hi))

// 对齐 head.cpp 的 ABS / REL / HOLD 编码。使用服务端预设的保守角度范围。
export function advance(from, command, limits) {
  const result = {}
  for (const key of ['x','y']) {
    const mode=command[key+'m']
    const value=mode===0 ? command[key] : mode===1 ? from[key]+command[key] : from[key]
    result[key]=clamp(value,limits[key+'Min'],limits[key+'Max'])
  }
  return result
}
export function createMotion(config) {
  let pose={x:90,y:90}
  let segments=[], active=''
  function sample(now){
    while(segments.length){
      const step=segments[0]
      if(now>=step.end){
        pose=step.to
        segments.shift()
        continue
      }
      const ratio=clamp((now-step.start)/(step.end-step.start),0,1)
      pose={x:step.from.x+(step.to.x-step.from.x)*ratio, y:step.from.y+(step.to.y-step.from.y)*ratio}
      break
    }
    if(!segments.length) active=''
    return pose
  }
  function run(id,now) {
    const preset=config.presets.find(p=>p.id===id)
    if(!preset) return
    let from=sample(now), start=now
    active=id
    segments=preset.steps.filter(step=>step.ms>0).map(step=>{
      const to=advance(from,step,config)
      const end=start+step.ms
      const segment={start,end,from,to}
      start=end
      from=to
      return segment
    })
  }
  function set(x,y){
    active=''
    segments=[]
    pose=advance(pose,{x,y,xm:0,ym:0},config)
  }
  function follow(target,ms){
    const k=1-Math.exp(-ms/110)
    set(pose.x+(target.x-pose.x)*k,pose.y+(target.y-pose.y)*k)
  }
  return {run,set,follow,sample,get pose(){return pose},get active(){return active}}
}

// 浏览器相机预览水平镜像，手动指针已经是观众坐标。
export function followTarget(x,y){
  return {x:90-Math.atan((2*x-1)*Math.sqrt(3))*180/Math.PI,
    y:90+clamp((y-.5)*65,-20,20)}
}
