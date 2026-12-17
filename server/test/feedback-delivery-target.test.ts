import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { startTrainerServer, type StartedTrainerServer } from '../src/index.js'

// 只替换随包固定的公开配置；仅向本地服务读取告知，不向示例端点提交。
vi.mock('../src/feedback.js', async original => ({
  ...await original<typeof import('../src/feedback.js')>(),
  releaseFeedback: { endpoint: 'https://reports.example.org/feedback', recipient: '示例工作室', retentionDays: 14, deletionContact: 'contact@example.org' },
}))

it.each([true, false])('桌面与独立服务使用同一份随包告知，不受用户环境覆盖 (desktop=%s)', async desktop => {
  const dir = await mkdtemp(join(tmpdir(), 'klt-target-'))
  let server: StartedTrainerServer | undefined
  try {
    for (const [k,v] of Object.entries({ TRAINER_DB: join(dir, 'test.sqlite'), TRAINER_DATA_DIR: dir,
      TRAINER_STATIC_DIR: dir, TDX_ROOT: '', HOST: '127.0.0.1', PORT: '0', OPEN_BROWSER: '0',
      FEEDBACK_ENDPOINT: 'https://unused.example.org/', FEEDBACK_RETENTION_DAYS: '100' })) vi.stubEnv(k,v)
    server = await startTrainerServer({ desktop })
    const response = await fetch(new URL('/api/feedback', server.url))
    expect(await response.json()).toEqual({ mode: 'online', notice: expect.stringMatching(/示例工作室.*14 天.*contact@example\.org/) })
  } finally {
    await server?.shutdown()
    vi.unstubAllEnvs()
    await rm(dir, { recursive: true, force: true })
  }
})
