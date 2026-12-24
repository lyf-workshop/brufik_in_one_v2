import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build } from 'vite'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))

// A file:// page cannot import adjacent ES modules or fetch adjacent files.
// Bundle dynamic imports too, and keep the regular dev server configuration intact.
const { output } = await build({
  configFile: false,
  publicDir: false,
  build: {
    write: false,
    modulePreload: false,
    rollupOptions: { input: 'src/main.js', output: { inlineDynamicImports: true } },
  },
})
if (output.length !== 1 || output[0].type !== 'chunk' || output[0].imports.length) {
  throw Error('单文件入口仍引用外部文件')
}
const js = output[0].code.replace(/<\/script/gi, '<\\/script')
const css = await readFile('src/style.css', 'utf8')
const icon = 'data:image/svg+xml;base64,' + (await readFile('public/mark.svg')).toString('base64')
const paths = [
  'data/face.json', 'data/servo.json', 'deskbot.glb', 'vision/face_landmarker.task',
  'vision/wasm/vision_wasm_internal.js', 'vision/wasm/vision_wasm_internal.wasm',
  'vision/wasm/vision_wasm_nosimd_internal.js', 'vision/wasm/vision_wasm_nosimd_internal.wasm',
]
const tags = []
for (const path of paths) {
  const bytes = await readFile('public/' + path)
  const encoded = gzipSync(bytes, { level: 7 }).toString('base64')
  tags.push('<script type="application/octet-stream" id="asset:' + path + '">' + encoded + '</script>')
}
const html = (await readFile('index.html', 'utf8'))
  .replaceAll('./mark.svg', icon)
  .replace('<link rel="stylesheet" href="./src/style.css">', () => '<style>' + css + '</style>')
  .replace('<script type="module" src="./src/main.js"></script>',
    () => tags.join('\n') + '\n<script type="module">' + js + '</script>')
if (/<(?:script|img|link)\b[^>]*(?:src|href)="(?!data:)/i.test(html) || !html.includes(js)) {
  throw Error('请核对 index.html 中的资源引用')
}
const filename = '小歪模拟器.html'
await writeFile(filename, html)
console.log(filename + ' 已生成，可直接用浏览器打开。')
