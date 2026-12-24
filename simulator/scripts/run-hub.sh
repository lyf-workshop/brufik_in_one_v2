#!/bin/sh
# Invoked by the user service and by the fixed SSH commands in voice.mjs.
set -eu
umask 077
cd "$HOME/.local/share/xiaowai-voice"
export LOCALAPPDATA="$PWD/cache" OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
case "$1" in
  recognize) exec python3 -B -u current/speech/worker.py --offline ;;
  speak) exec python3 -B -u current/tts/linux_worker.py --offline ;;
esac
pid=$(systemctl --user show openclaw-gateway.service --property=MainPID --value)
node=$(readlink "/proc/$pid/exe")
case "$1" in
  serve)
    # The service manager runs at most one copy. Only clear its stale sockets.
    for socket in run/web.sock run/win.sock; do
      if [ -S "$socket" ]; then unlink "$socket"; fi
    done
    exec "$node" current/scripts/cloud.mjs --voice --hub ;;
  link)
    exec "$node" -e '
      const socket = require("node:net").connect({path:"run/win.sock"})
      socket.on("error", () => process.exit(1))
      socket.on("close", () => process.exit(0))
      process.stdout.on("error", () => socket.destroy())
      process.stdin.pipe(socket).pipe(process.stdout)
    ' ;;
  *) exit 2 ;;
esac
