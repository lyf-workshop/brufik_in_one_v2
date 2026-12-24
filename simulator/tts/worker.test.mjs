import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('本机普通话语音复用同一个进程，单次失败不影响下一句话', {
  skip: process.platform !== 'win32',
}, () => {
  const script = fileURLToPath(new URL('./worker.ps1', import.meta.url))
  const input = [
    { id: '小歪', text: '你好小歪，请问一加一等于几' },
    { id: 2, text: '  ' },
    { id: 3, text: '等于二。' },
  ].map(item => JSON.stringify(item)).join('\n') + '\n'
  const result = spawnSync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-File', script,
  ], { windowsHide: true, input, encoding: 'utf8', timeout: 15000 })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  const messages = result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line))
  assert.equal(messages.length, 4)
  const [ready, question, failed, answer] = messages
  assert.deepEqual(ready, { type: 'ready' })
  assert.equal(question.id, '小歪')
  assert.equal(failed.id, 2)
  assert.ok(failed.error)
  assert.equal(answer.id, 3)
  for (const { audio } of [question, answer]) {
    const wav = Buffer.from(audio, 'base64')
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
    assert.equal(wav.readUInt32LE(4), wav.length - 8)
    assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ')
    assert.equal(wav.readUInt16LE(20), 1) // PCM
    assert.equal(wav.readUInt16LE(22), 1) // mono
    assert.equal(wav.readUInt32LE(24), 16000)
    assert.equal(wav.readUInt16LE(34), 16)
    assert.equal(wav.toString('ascii', 36, 40), 'data')
    assert.equal(wav.readUInt32LE(40), wav.length - 44)
    assert.ok(wav.subarray(44).some(byte => byte !== 0))
  }
})
