import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

// Only send the built UI and runtime. Models live in a separate, verified cache.
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const files = [
  'dist/index.html', 'dist/assets', 'dist/data', 'dist/deskbot.glb', 'dist/mark.svg', 'dist/vision',
  'speech/worker.py', 'tts/linux_worker.py', 'scripts/cloud.mjs', 'scripts/voice.mjs',
  'scripts/openclaw-voice.mjs', 'scripts/run-hub.sh', 'scripts/win-link.mjs', 'scripts/xiaowai-voice.service',
]
const setup = [
  'set -eu', 'umask 077',
  'base="$HOME/.local/share/xiaowai-voice"',
  'mkdir -p "$base/run" "$base/cache" "$base/releases" "$HOME/.config/systemd/user"',
  'cd "$base"',
  'release=$(mktemp -d "$base/releases/voice.XXXXXXXX")',
  'tar -xzf - -C "$release"',
  'export LOCALAPPDATA="$base/cache" OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1',
  'export PIP_INDEX_URL=https://pypi.org/simple',
  'python3 -B "$release/speech/worker.py" --prepare </dev/null',
  'python3 -B "$release/tts/linux_worker.py" --prepare </dev/null',
  'unit="$HOME/.config/systemd/user/xiaowai-voice.service"',
  'target="$base/current/scripts/xiaowai-voice.service"',
  'if [ -e "$unit" ] && [ "$(readlink "$unit")" != "$target" ]; then echo "Unexpected unit path" >&2; exit 1; fi',
  'ln -s "$release" "$release.link"',
  'mv -Tf "$release.link" "$base/current"',
  'if [ ! -L "$unit" ]; then ln -s "$target" "$unit"; fi',
  'systemctl --user daemon-reload',
  'systemctl --user enable xiaowai-voice.service',
  'systemctl --user restart xiaowai-voice.service',
  'for n in 1 2 3 4 5; do sleep 1; if curl -fsS --max-time 2 --unix-socket run/web.sock http://127.0.0.1:5180/ -o /dev/null; then exit 0; fi; done',
  'exit 1',
].join('; ')
const tar = spawn('tar', ['-czf', '-', ...files], { stdio: ['ignore', 'pipe', 'inherit'] })
const ssh = spawn('ssh', [
  '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'UpdateHostKeys=no',
  '-o', 'ClearAllForwardings=yes', '-o', 'ForwardAgent=no', '-o', 'ConnectTimeout=12',
  'tencent-cloud', setup,
], { stdio: ['pipe', 'inherit', 'inherit'] })
const [[a], [b]] = await Promise.all([
  once(tar, 'close'), once(ssh, 'close'), pipeline(tar.stdout, ssh.stdin),
])
if (a || b) throw Error('部署语音入口失败。请检查 SSH、离线缓存和用户服务。')
console.log('腾讯云私有语音入口已就绪。')
