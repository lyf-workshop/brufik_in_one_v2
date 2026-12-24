// 单文件版只在真正使用某项资源时解压，打开页面不会初始化相机和人脸模型。
export async function readAsset(path) {
  const tag = document.getElementById('asset:' + path)
  if (!tag) {
    const response = await fetch('./' + path)
    if (!response.ok) throw Error('无法加载 ' + path)
    return response
  }
  const raw = atob(tag.textContent)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream)
}

export async function visionAssets(resolver) {
  const model = 'vision/face_landmarker.task'
  if (!document.getElementById('asset:' + model)) {
    const root = new URL('./vision/', document.baseURI).href
    return {
      files: await resolver.forVisionTasks(root + 'wasm'),
      baseOptions: { modelAssetPath: root + 'face_landmarker.task' },
    }
  }
  const prefix = 'vision/wasm/vision_wasm_' + (await resolver.isSimdSupported() ? '' : 'nosimd_') + 'internal'
  const [loader, binary, task] = await Promise.all(
    [prefix + '.js', prefix + '.wasm', model].map(async path => (await readAsset(path)).arrayBuffer())
  )
  const files = {
    wasmLoaderPath: URL.createObjectURL(new Blob([loader], { type: 'text/javascript' })),
    wasmBinaryPath: URL.createObjectURL(new Blob([binary], { type: 'application/wasm' })),
  }
  return {
    files,
    baseOptions: { modelAssetBuffer: new Uint8Array(task) },
    release() { for (const url of Object.values(files)) URL.revokeObjectURL(url) },
  }
}
