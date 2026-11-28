// REPLAY-FACTS-02 演示录像生成器：只生成合成录像，不含个人训练数据。
// 用法（仓库根）：npx tsx e2e/fixtures/build-replay-acceptance-demo.ts
// 产物 e2e/fixtures/replay-facts-acceptance-demo.gz 由验收 spec 导入，浏览器走生产校验/解码。
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { compactRecording } from '../../web/src/recording/compactCodec'
import { writeRecordingFile } from '../../web/src/recording/recordingFile'
import { date, replayFactsFixture } from '../../server/test/replay-facts-ac.fixture'
import type { OrderView } from '../../web/src/api'

const output = fileURLToPath(new URL('./replay-facts-acceptance-demo.gz', import.meta.url))

const order = (id: number, status: OrderView['status']): OrderView => ({
  id,
  trainingId: 7,
  side: id === 19 ? 'sell' : 'buy',
  orderType: id === 19 ? 'stop' : 'limit',
  triggerDirection: id === 19 ? 'down' : 'down',
  triggerPrice: id === 19 ? 12.34 : 9,
  shares: id === 19 ? 200 : 100,
  status,
  createdDate: date,
  createdPhase: 'open',
  expiresDate: null,
  reason: id === 19 ? '严格止损：跌破 12.34' : '回踩 9 元附近再加一手',
  statusReason: status === 'pending' ? null : `引擎：${status}`,
  filledDate: status === 'filled' ? date : null,
  filledPhase: status === 'filled' ? 'close' : null,
  filledTradeId: status === 'filled' ? 2 : null,
})

const file = replayFactsFixture()
file.sessionId = 'replay-acceptance-demo'
file.trainingKey = '600000-SH-1M'
file.app = { ...file.app, version: '1.3.8', gitCommit: 'demo-replay-facts-02', dirty: false }
const [opening, closing] = file.checkpoints
opening!.training!.orders = [order(19, 'pending'), order(21, 'pending')]
closing!.training!.orders = [order(21, 'filled'), order(19, 'cancelled'), order(23, 'expired'), order(24, 'rejected')]

const blob = await writeRecordingFile(compactRecording(file))
const bytes = Buffer.from(await blob.arrayBuffer())
await writeFile(output, bytes)
console.log(`wrote ${output} (${bytes.byteLength} bytes)`)
