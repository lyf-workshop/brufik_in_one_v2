// Executed in memory by Node in the OpenClaw package directory on tencent-cloud.
// Only this program goes in the SSH command. Conversation data travels over stdin.
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { callGatewayFromCli } from 'openclaw/plugin-sdk/gateway-runtime'

const send = data => process.stdout.write(JSON.stringify(data) + '\n')
const running = new Map()

async function answer({ id, prompt }) {
  const controller = new AbortController()
  running.set(id, controller)
  try {
    // Use the Gateway's existing default, without requesting model-override privileges.
    const config = JSON.parse(await readFile(homedir() + '/.openclaw/openclaw.json', 'utf8'))
    const { defaults, list } = config.agents
    const model = defaults.model
    if (model.primary !== 'uuapi/gpt-6-sol' || model.fallbacks?.length ||
        list?.some(agent => agent.id === 'main' && agent.model)) {
      return send({ id, error: 'model' })
    }
    // Same one-off model run as "openclaw infer model run --gateway".
    // Do not invoke the personal assistant's tools or continue its main conversation.
    const sessionId = 'model-run-' + crypto.randomUUID()
    const reply = await callGatewayFromCli('agent', { json: true }, {
      agentId: 'main', sessionId, sessionKey: 'agent:main:explicit:' + sessionId,
      message: prompt, modelRun: true, promptMode: 'none', thinking: 'off',
      cleanupBundleMcpOnRunEnd: true, idempotencyKey: crypto.randomUUID(),
    }, { expectFinal: true, timeoutMs: 60000, signal: controller.signal })
    const { result } = reply
    const meta = result?.meta?.agentMeta
    if (!['ok', 'completed'].includes(reply.status) || result?.meta?.error ||
        result?.payloads?.some(part => part.isError)) throw Error()
    if (meta?.provider !== 'uuapi' || meta?.model !== 'gpt-6-sol') return send({ id, error: 'model' })
    const text = result.payloads.map(part => part.text).filter(Boolean).join(' ').trim()
    if (!text) throw Error()
    send({ id, text })
  } catch {
    if (!controller.signal.aborted) send({ id, error: 'gateway' })
  } finally {
    running.delete(id)
  }
}

const input = createInterface({ input: process.stdin })
input.on('line', line => {
  const { id, prompt, cancel } = JSON.parse(line)
  if (cancel) running.get(id)?.abort()
  else if (typeof prompt === 'string' && running.size < 2) void answer({ id, prompt })
  else send({ id, error: 'busy' })
})
input.on('close', () => {
  for (const controller of running.values()) controller.abort()
})
send({ type: 'ready' })
