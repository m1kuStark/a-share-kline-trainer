// Only Miniflare loads this entry. No GitHub key or Internet transport.
import { runScheduled } from './scheduled.mjs'

function simulatedClient({ SIMULATED_GITHUB }) {
  async function call(path, init) {
    const response = await SIMULATED_GITHUB.fetch('https://fixture.invalid/' + path, init)
    if (!response.ok) throw Error('模拟通知不可用')
    return { data: await response.json() }
  }
  return { rest: {
    repos: { get: () => call('repo') },
    issues: { create: issue => call('issues', { method: 'POST', body: JSON.stringify(issue) }) },
  } }
}

export default {
  async scheduled(event, env) {
    await runScheduled(event, env, simulatedClient)
  },
}
