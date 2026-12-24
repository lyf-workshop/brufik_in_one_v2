// Run with the voice simulator already listening on port 5180:
// node scripts/check-voice.mjs [path/to/speech.wav]
// Playwright is a developer tool. A separate installation can be supplied via NODE_PATH.
import { mkdir, stat, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const origin = 'http://127.0.0.1:5180'
const output = fileURLToPath(new URL('../output/', import.meta.url))
const file = process.argv[2] || resolve(output, 'voice-question.wav')
if (!process.argv[2]) {
  const response = await fetch(origin + '/api/voice', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ type: 'speak', text: '你好小歪，请问一加一等于几' }),
  })
  const result = await response.json()
  assert.ok(result.audio, result.error)
  await mkdir(output, { recursive: true })
  await writeFile(file, Buffer.from(result.audio, 'base64'))
}
if (!/\.wav$/i.test(file) || !(await stat(file).catch(() => null))?.isFile()) {
  throw Error('请提供有效的语音 WAV 文件。用法：node scripts/check-voice.mjs <speech.wav>')
}
const { chromium } = createRequire(import.meta.url)('playwright')
const screenshot = fileURLToPath(new URL('../output/voice.png', import.meta.url))
const args = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--use-file-for-fake-audio-capture=' + resolve(file) + '%noloop',
  '--mute-audio',
]
const browser = await chromium.launch({ channel: 'chrome', args }).catch(() => chromium.launch({ args }))
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  const toggle = page.locator('#voiceToggle')
  await toggle.waitFor({ state: 'visible' })
  // Observe before the click so brief playback isn't missed while reading the log.
  await page.locator('#voiceState').evaluate(state => {
    const history = window.voiceCheck = []
    new MutationObserver(() => {
      const text = state.textContent.trim()
      if (text && text !== history.at(-1)) history.push(text)
    }).observe(state, { childList: true, characterData: true, subtree: true })
  })
  let playback
  page.on('response', response => {
    if (response.url() === origin + '/api/voice' && response.request().postDataJSON()?.type === 'speak') {
      playback = response
    }
  })
  await toggle.click()
  try {
    await page.waitForFunction(() => {
      const spoken = window.voiceCheck.some(text => text.includes('正在说话'))
      const heard = document.querySelector('#voiceLog .user')?.innerText.trim()
      const reply = document.querySelector('#voiceLog .assistant')?.innerText.trim()
      return heard && reply && spoken && document.querySelector('#voiceState').textContent.includes('正在听')
    }, null, { timeout: 90_000 })
    assert.ok(playback?.ok(), '未收到语音合成结果')
    const wav = Buffer.from((await playback.json()).audio, 'base64')
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
    assert.ok(wav.subarray(44).some(byte => byte !== 0))
    if (!process.argv[2]) {
      await writeFile(resolve(output, 'voice-answer.wav'), wav)
      assert.match(await page.locator('#voiceLog .user').innerText(), /一加一|1\s*[+加]\s*1/)
      assert.match(await page.locator('#voiceLog .assistant').innerText(), /二|2|两/)
    }
    assert.deepEqual(errors, [])
  } finally {
    console.log('语音状态', await page.evaluate(() => window.voiceCheck.join(' → ')))
    console.log('用户', await page.locator('#voiceLog .user').allInnerTexts())
    console.log('小歪', await page.locator('#voiceLog .assistant').allInnerTexts())
    await mkdir(dirname(screenshot), { recursive: true })
    await page.screenshot({ path: screenshot, animations: 'disabled' })
    console.log('截图', screenshot)
  }
} finally {
  await browser.close()
}
