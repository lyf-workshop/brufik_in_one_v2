// 离线包只提供 www 下打包时生成的文件，不依赖 npm 或项目源文件。
import http from 'node:http'
import { execFile } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, sep, extname } from 'node:path'

const root=fileURLToPath(new URL('./www/',import.meta.url))
const types={'.html':'text/html; charset=UTF-8','.glb':'model/gltf-binary','.js':'text/javascript',
  '.json':'application/json','.wasm':'application/wasm','.svg':'image/svg+xml','.css':'text/css','.task':'application/octet-stream'}
const files=new Map()
for(const path of await readdir(root,{recursive:true})){
  if(Object.hasOwn(types,extname(path)))files.set('/'+path.split(sep).join('/'),join(root,path))
}
const server=http.createServer(async(req,res)=>{
  const key=req.url.split('?')[0]
  const file=files.get(key==='/'?'/index.html':key)
  if(req.headers.host!=='127.0.0.1:'+server.address().port || !file || !['GET','HEAD'].includes(req.method)){
    res.writeHead(404).end()
    return
  }
  try{
    const bytes=await readFile(file)
    res.writeHead(200,{'Content-Type':types[extname(file)],'Content-Length':bytes.length,
      'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'})
    res.end(bytes)
  }catch{res.writeHead(500).end()}
})
server.listen(0,'127.0.0.1',()=>{
  const url='http://127.0.0.1:'+server.address().port+'/'
  console.log('小歪模拟器已启动',url,'\n关闭此窗口即可停止。')
  if(process.platform==='win32' && process.argv.includes('--open')){
    execFile('explorer.exe',[url],()=>{})
  }
})
