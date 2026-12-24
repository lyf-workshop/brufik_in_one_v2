import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseVoice, routeSpeech } from '../scripts/voice.mjs'

test('Windows 优先，断线后云端接手，恢复后下一句切回', async () => {
  const calls = []
  let online = true
  const windows = { run(type) {
    calls.push('win-' + type)
    if (!online) throw Error('offline')
    return { text: '你好', audio: '本机' }
  } }
  const cloud = { run(type) {
    calls.push('cloud-' + type)
    return { text: '你好', audio: '备用' }
  } }
  const run = type => routeSpeech(windows, cloud, type, {}, new AbortController().signal)
  assert.deepEqual(await run('recognize'), { provider: 'windows', text: '你好' })
  online = false
  assert.deepEqual(await run('speak'), { provider: 'tencent', audio: '备用' })
  assert.deepEqual(await run('recognize'), { provider: 'tencent', text: '你好' })
  online = true
  assert.deepEqual(await run('speak'), { provider: 'windows', audio: '本机' })
  assert.deepEqual(calls, ['win-recognize', 'win-speak', 'cloud-speak', 'win-recognize', 'cloud-recognize', 'win-speak'])
})

test('静音和用户打断都不会触发备用上传，备用失败不重试', async () => {
  const c = new AbortController()
  let count = 0
  const cloud = { run() { count++; throw Error('unavailable') } }
  const run = fn => routeSpeech({ run: fn }, cloud, 'recognize', { audio: 'AAA=' }, c.signal)
  assert.deepEqual(await run(() => ({ text: '' })), { text: '', provider: 'windows' })
  await assert.rejects(run(() => { throw Error('unavailable') }), /unavailable/)
  assert.equal(count, 1)
  await assert.rejects(run(() => { c.abort(); throw Error('cancelled') }), { name: 'AbortError' })
  assert.equal(count, 1)
})

test('只接收合法 PCM16，每条最多 30 秒', () => {
  const pcm = Buffer.alloc(16000 * 2 * 30).toString('base64')
  const recognize = audio => parseVoice({ type: 'recognize', audio })
  assert.deepEqual(recognize(pcm), { type: 'recognize', audio: pcm })
  for (const bad of ['AA==', '', null, 42, 'xyz', 'AAA=#', pcm + 'AAA=']) {
    assert.throws(() => recognize(bad), { status: 400 })
  }
})

test('识别、朗读和推理分开，忽略指定的端点、模型或命令', () => {
  const untrusted = { audio: 'AAA=', text: '你好', command: 'other', model: 'other', endpoint: 'other' }
  assert.deepEqual(parseVoice({ ...untrusted, type: 'prepare' }), { type: 'prepare' })
  assert.deepEqual(parseVoice({ ...untrusted, type: 'recognize' }), { type: 'recognize', audio: 'AAA=' })
  assert.deepEqual(parseVoice({ ...untrusted, type: 'speak' }), { type: 'speak', text: '你好' })
  const chat = parseVoice({ ...untrusted, type: 'chat' })
  assert.deepEqual(Object.keys(chat), ['type', 'prompt'])
  assert.doesNotMatch(chat.prompt, /other|AAA=/)
  assert.match(chat.prompt, /你好/)
  for (const bad of [null, {}, { type: 'frame' }, { type: 'shell' }, { type: 'speak', text: '  ' }]) {
    assert.throws(() => parseVoice(bad), { status: 400 })
  }
})

test('仅接受最近四轮问答，正文作为 JSON 字符串保留', () => {
  const text = '它的名字是 "小歪"。\n你还记得吗？'
  const pair = ['第一句话', '第一句回答']
  const chat = history => parseVoice({ type: 'chat', text, history })
  const result = chat(Array(4).fill(pair))
  assert.equal(result.prompt.endsWith(JSON.stringify(text)), true)
  assert.equal(result.prompt.includes(JSON.stringify(pair)), true)
  for (const bad of [null, Array(5).fill(pair), [pair.slice(1)], [[1, 2]], [['你好', ' ']], [['好'.repeat(401), '好']]]) {
    assert.throws(() => chat(bad), { status: 400 })
  }
})
