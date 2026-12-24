import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'

// Stream an explicit build context straight into the VPS. No settings, user data or SSH files.
process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const files = [
  'simulator/cloud/Dockerfile', 'simulator/cloud/worker.py',
  'simulator/public/vision/face_landmarker.task', 'service/data/servo.json',
  ...['constants.py', 'utils/paths.py', 'vision/geometry.py', 'vision/camera_face_tune.py',
    'service/application/camera_frame.py'].map(p => 'service/src/deskbot_server/' + p),
  ...['vision/undistort.py', 'service/application/face_detector.py']
    .map(p => 'service/externals/insightface-engine/deskbot_server/' + p),
]
for (const path of files) await access(path)
const tar = spawn('tar', ['-cf', '-', ...files], { stdio: ['ignore', 'pipe', 'inherit'] })
const ssh = spawn('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
  '-o', 'ConnectTimeout=12', 'us-vps-01',
  'docker build --network=host --force-rm -f simulator/cloud/Dockerfile -t brufik-sim-vision:v1 -'],
  { stdio: ['pipe', 'inherit', 'inherit'] })
const [[tarCode], [sshCode]] = await Promise.all([
  once(tar, 'close'), once(ssh, 'close'), pipeline(tar.stdout, ssh.stdin),
])
if (tarCode !== 0 || sshCode !== 0) throw Error('云端镜像构建失败')
