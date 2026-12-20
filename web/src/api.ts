import { notifyTrainingStarted } from './trainingActivity'
export type Timeframe = '1D' | '1W' | '1M'
import type { Drawing } from './drawingState'
import type { DrawingPriceBasis } from './drawingPriceBasis'
import type { FormulaDialect } from './formula-engine/types/MarketData'
import type { FormulaParameterDefinition } from './formula-engine/parameters'
import { shallowReactive } from 'vue'
import { formulaLibrary, publishFormulaLibrary } from './formulaLibraryChanges'
export type Tier = '1M' | '3M' | '6M' | '1Y' | '2Y'

export interface Stock {
  code: string
  market: string
  name: string
  bars: number
  lastDate: string | null
}

/** 范围模式训练在 tier 列中的哨兵值：绝不伪装成五档周期（TRAIN-02 冻结合同） */
export type TrainingTier = Tier | 'RANGE'

/** 服务端 TrainingRangeMeta 的前端镜像（version/mode/requested/actual/指纹与notes） */
export interface TrainingRangeMeta {
  version: 1
  /** M7-01 起随机训练为 'random'（仅服务端写入；客户端 range 请求仍只接受 preset/latest/bars） */
  mode: 'preset' | 'latest' | 'bars' | 'random'
  requestedStart: string
  requestedEnd: string | null
  startDate: string
  endDate: string
  barCount: number
  sourceFingerprint: string
  notes: string[]
}

export interface TrainingRangeRequest {
  mode: 'preset' | 'latest' | 'bars'
  startDate: string
  months?: number
  endDate?: string | null
  count?: number
}

export interface TrainingRangePreview {
  version: 1
  previewId: string
  code: string
  market: string
  request: TrainingRangeRequest
  requestedStart: string
  requestedEnd: string | null
  startDate: string
  endDate: string
  barCount: number
  notes: string[]
  sourceFingerprint: string
  expiresAt: string
}

/** M7-01 随机训练模式维度：random_stock=随机股票、random_time=随机时间窗、random_both=全随机 */
export type RandomDimension = 'random_stock' | 'random_time' | 'random_both'

/** 运行中随机会话的隐藏说明（服务端隐藏层注入；结束态不再下发＝揭晓） */
export interface RandomTrainingMeta {
  dimension: RandomDimension
  hideStock: boolean
  hideTime: boolean
  /** RF-05：剩余未推进 K 线根数（隐藏日期时前端以剩余根数替代日期呈现；随推进递减） */
  remainingBars?: number
}

/** RF-05 揭示端点载荷：运行中随机会话经用户确认后的显式揭示（其余端点仍遮蔽） */
export interface RandomRevealTraining {
  id: number
  code: string | null
  name: string | null
  startDate: string
  plannedEnd: string
  currentDate: string | null
}

export function revealRandomTraining(id: number): Promise<{ training: RandomRevealTraining }> {
  return request(`/api/trainings/${id}/reveal`, { method: 'POST' })
}

/** 训练行上暴露的历史快照视图（DATA-HISTORY-BINDING）：
 * snapshot＝创建时已定格历史行情；unverifiable＝改造前创建，创建版本不可证。
 * state 非 ok/legacy 时服务端已阻断 K 线与推进等行情派生操作，只保留持久事实。 */
export interface TrainingSnapshotViewMeta {
  creationVerification: 'snapshot' | 'unverifiable'
  state: 'ok' | 'missing' | 'corrupt' | 'mismatch' | 'unavailable' | 'legacy'
  id?: string
  createdAt?: string
  rows?: number
  events?: number
  contentSha256?: string
  sourceKind?: string
  sourceVersion?: string | null
  reason?: string
}

export interface TrainingMeta {
  id: number
  tier: TrainingTier
  code: string | null
  name: string | null
  market: string
  startDate: string
  plannedEnd: string
  /** 双盲进行中为 null，前端显示"今日" */
  currentDate: string | null
  blindStep?: string
  currentPhase: 'open' | 'close'
  clockMode: 'close_only' | 'open_close'
  currentOpen: number | null
  currentClose: number | null
  ordersEnabled: boolean
  status: 'running' | 'settled' | 'abandoned'
  settleDate: string | null
  earlySettle: boolean
  blind: boolean
  adjustMode: 'forward' | 'raw'
  initialCash: number
  createdAt: string
  /** 本局冻结的交易规则（TRAIN-01）；快照损坏时服务端交易路径显式报错 */
  rules?: TrainingRulesView
  /** 仅范围模式训练存在；旧 tier 训练不返回该字段 */
  range?: TrainingRangeMeta
  /** 仅运行中的随机训练存在（M7-01 隐藏层注入）；结算/放弃后消失＝真实信息揭晓 */
  random?: RandomTrainingMeta
  /** 创建时定格的历史行情快照视图；旧局标记创建版本不可证 */
  snapshot?: TrainingSnapshotViewMeta
  /** 涨停起点模式（随机模式可选条件）：创建后常驻，用于标题徽标与历史标记 */
  limitUpStart?: boolean
}

/** 服务端训练规则快照镜像（trainings.rules_json v1；TRAIN-01 冻结合同） */
export interface TrainingRulesView {
  version: number
  feesEnabled: boolean
  tPlusOne: boolean
  commissionRate: number
  minimumCommission: number
  stampDutyRate: number
  lotSize: number
  execution: string
  weightBasis: string
  corporateActionPolicy: 'cash-shares-v1' | 'legacy-raw-unverified'
  capturedAt: string
  origin: 'created' | 'legacy-migration'
}

/** 训练默认设置视图（GET/PUT /api/settings/training；M5-DEFAULTS 起含默认资金与复权） */
export interface TrainingSettingsView {
  version: number
  randomCooldownSessions: number
  feesEnabled: boolean
  tPlusOne: boolean
  initialCash: number
  adjustMode: 'forward' | 'raw'
  commissionRate: number
  minimumCommission: number
  stampDutyRate: number
  lotSize: number
  execution: string
  weightBasis: string
  corporateActionPolicy: string
}

export interface AccountView {
  cash: number
  shares: number
  availableShares: number
  costPrice: number | null
  marketValue: number
  equity: number
}

export interface TradeView {
  seq: number
  date: string
  side: 'buy' | 'sell'
  price: number
  shares: number
  amount: number
  fee: number
  /** 图表空间价格（按当前复权基准调整），B/S 标记用；price 为原始成交价 */
  chartPrice?: number
  /** 双盲进行中：成交日在推进序列中的序号（0=起始日），前端映射相对时间戳 */
  blindIndex?: number
  /** 双盲进行中：相对日期标签（今日 / T-n）；date 恒为真实值 */
  blindLabel?: string
  tradePhase?: 'open' | 'close'
  executionType?: 'market' | 'conditional'
  reason?: string | null
  orderId?: number | null
}

export interface TrainingSnapshot {
  training: TrainingMeta
  account: AccountView
  trades: TradeView[]
  orders: OrderView[]
}

export interface OrderView {
  id: number
  trainingId: number
  side: 'buy' | 'sell'
  orderType: 'limit' | 'stop'
  triggerPrice: number
  /** 触发方向：'up'＝等待价格上触触发价，'down'＝下触；旧行 null＝按经典矩阵推导。 */
  triggerDirection: 'up' | 'down' | null
  shares: number
  status: 'pending' | 'filled' | 'cancelled' | 'expired' | 'rejected'
  createdDate: string
  createdPhase: 'open' | 'close'
  expiresDate: string | null
  reason: string | null
  filledDate: string | null
  filledPhase: 'open' | 'close' | null
  filledTradeId: number | null
  statusReason: string | null
}

/** 条件单触发方向显示推导：新单读冻结的 triggerDirection；旧行（null）按经典矩阵（限价 favorable 侧、止损不利侧）。 */
export function orderTriggerDirection(order: Pick<OrderView, 'side' | 'orderType' | 'triggerDirection'>): 'up' | 'down' {
  if (order.triggerDirection) return order.triggerDirection
  if (order.side === 'buy') return order.orderType === 'limit' ? 'down' : 'up'
  return order.orderType === 'limit' ? 'up' : 'down'
}

export interface Bar {
  periodEndDate?: string
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  amount: number
}

export interface EquityPoint { date: string; equity: number }

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); this.name = 'ApiError' }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const payload = await response.json().catch(() => ({})) as T & { error?: string; message?: string; code?: string }
  if (!response.ok) throw new ApiError(payload.message ?? payload.error ?? `请求失败（${response.status}）`, response.status, payload.code)
  return payload
}

export interface RecordingContext {
  app: { version: string; gitCommit: string; dirty: boolean; chartLibrary: string }
  rules: { [key: string]: string | number | boolean }
  positionEvents: Array<{ seq: number; date: string; kind: string; sharesDelta: number; cashDelta: number; costDelta: number | null }>
}
export function fetchRecordingContext(id: number): Promise<RecordingContext> {
  return request(`/api/trainings/${id}/recording-context`)
}

/** 行情目录来源标签（服务端 SETUP-01 冻结枚举）；null＝未连接 */
export type TdxRootSource = 'env' | 'explicit-config' | 'saved-choice' | 'auto-discovered'

/** /api/env 隐私边界（SETUP-01）：只含连接状态与来源标签，不含本机路径 */
export interface EnvView {
  status: string
  /** Opaque per-installation namespace for browser recordings; never a local path. */
  recordingNamespace: string
  tdx: { connected: boolean; source: TdxRootSource | null }
  /** PORT-01：端口回退说明（数字与原因枚举）；fallbackFrom 非空表示默认端口不可用已自动改用 */
  launcher: { port: number; fallbackFrom: number | null; fallbackReason: 'reserved' | 'occupied' | null }
  dataCutoff: string | null
  stockCount: number
  capabilities: Record<string, boolean>
  activeTrainingId: number | null
}

export function fetchEnv(): Promise<EnvView> {
  return request('/api/env')
}

// ===== 首次接入与通达信发现（SETUP-01）：受保护端点，浏览器同源可直接调用 =====

/** 单个候选的检查结果（服务端 TdxCandidateCheck 镜像） */
export interface TdxCandidateCheck {
  root: string
  recognized: boolean
  readable: boolean
  dailyFileCount: number
  latestDate: string | null
  hasAdjustment: boolean
  hasNames: boolean
  hasBenchmark: boolean
  problems: string[]
}

export interface SetupCandidate {
  check: TdxCandidateCheck
  sources: Array<'running-process' | 'manual'>
}

export function fetchSetupCandidates(): Promise<{ processStatus: string; processReason?: string; candidates: SetupCandidate[] }> {
  return request('/api/setup/candidates')
}

export type DirectoryPickerResult = {
  status: 'selected' | 'cancelled' | 'timeout' | 'denied' | 'unavailable' | 'not_applicable'
  path?: string
  reason?: string
}

/** 弹出 Windows 原生目录选择框（受控本机桥）；取消是正常结果不报错 */
export function selectSetupDirectory(): Promise<DirectoryPickerResult> {
  return request('/api/setup/select-directory', { method: 'POST' })
}

export function inspectSetupRoot(root: string): Promise<{ check: TdxCandidateCheck; suggestions: TdxCandidateCheck[] }> {
  return request('/api/setup/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ root }),
  })
}

export interface SetupApplyAvailability {
  available: boolean
  reason?: string
}

export function saveSetupChoice(root: string): Promise<{ saved: boolean; root: string; savedAt: string; apply: SetupApplyAvailability; applied?: boolean }> {
  return request('/api/setup/save-choice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ root }),
  })
}

export function applySetupChoice(root: string, attemptId: string): Promise<{ phase: string; attemptId: string }> {
  return request('/api/setup/apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ root, attemptId }),
  })
}

export interface RestartStatusView {
  attemptId: string | null
  phase: string
  stage: string | null
  reason: string | null
  updatedAt: string | null
  done: boolean
}

export function fetchRestartStatus(): Promise<RestartStatusView> {
  return request('/api/setup/restart-status')
}

// ===== 页面"保存并退出"生命周期（REL-LAUNCH-UX-01）：同源受保护端点 =====
// 会话令牌是服务端随机签发的能力凭证，公开 health 中的 runId 不能替代。

export interface LifecycleSessionView {
  sessionId: string
  exitToken: string
  heartbeatIntervalMs: number
  freshWindowMs: number
  /** 服务端实际登记用的窗口键：抢不到租约时服务端会另发一把，客户端须沿用这一把 */
  windowKey?: string
}

/** PORT-GHOST-SESSION-QUIT：当前代际注册标记。服务端拒绝缺失该字段的旧代际客户端
 * （v1.2.7 遗留页），其重注册不再拖拽退出协调；协议不兼容变更时提升该值。
 * EXIT-SESSION-RACE-01：升到 v3 —— 登记协议新增窗口幂等键与文档实例标识，
 * 服务端据此做同窗口幂等登记（刷新竞态不再留下幽灵会话）。 */
const LIFECYCLE_CLIENT_PROTOCOL = 3

export interface LifecycleRegistrationIdentity {
  /** 顶层窗口幂等键：只标识窗口，不承载权限 */
  windowKey: string
  /** 文档实例标识：区分同窗口内的不同文档 */
  instanceId: string
  /** 是否持有该窗口键的独占租约：持有＝本窗口是这把键的唯一持有者（刷新场景） */
  leaseHeld?: boolean
  /** 抢不到租约时把原键报上来，服务端据此回收/复用原键残留的会话 */
  reclaimWindowKey?: string
}

export function createLifecycleSession(identity: LifecycleRegistrationIdentity): Promise<LifecycleSessionView> {
  return request('/api/lifecycle/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientProtocol: LIFECYCLE_CLIENT_PROTOCOL,
      windowKey: identity.windowKey,
      instanceId: identity.instanceId,
      leaseHeld: identity.leaseHeld === true,
      ...(identity.reclaimWindowKey ? { reclaimWindowKey: identity.reclaimWindowKey } : {}),
    }),
  })
}

/** 页面卸载时的尽力注销（辅助手段，服务端仍以活跃窗 GC 兜底）。 */
export function releaseLifecycleSession(
  sessionId: string,
  exitToken: string,
  identity: LifecycleRegistrationIdentity,
): Promise<{ released: boolean }> {
  return request('/api/lifecycle/unregister', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientProtocol: LIFECYCLE_CLIENT_PROTOCOL,
      sessionId,
      exitToken,
      windowKey: identity.windowKey,
      instanceId: identity.instanceId,
    }),
  })
}

export interface LifecyclePendingExit {
  requestId: string
  requestedByMe: boolean
}

export interface LifecycleHeartbeatView {
  ok: boolean
  phase: 'idle' | 'awaiting' | 'draining' | 'failed' | 'cancelled'
  pendingExit: LifecyclePendingExit | null
}

export function heartbeatLifecycle(sessionId: string, exitToken: string): Promise<LifecycleHeartbeatView> {
  return request('/api/lifecycle/heartbeat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, exitToken }),
  })
}

export type LifecycleExitPhase = 'idle' | 'awaiting' | 'draining' | 'failed' | 'cancelled'

export function requestLifecycleExit(sessionId: string, exitToken: string): Promise<{ phase: LifecycleExitPhase; requestId: string | null; remaining?: number }> {
  return request('/api/lifecycle/exit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, exitToken }),
  })
}

export function confirmLifecycleExit(sessionId: string, exitToken: string, requestId: string): Promise<{ phase: LifecycleExitPhase; requestId?: string; remaining?: number }> {
  return request('/api/lifecycle/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, exitToken, requestId }),
  })
}

export function cancelLifecycleExit(sessionId: string, exitToken: string, requestId: string): Promise<{ phase: LifecycleExitPhase }> {
  return request('/api/lifecycle/cancel-exit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, exitToken, requestId }),
  })
}

export interface LifecycleStatusView {
  phase: LifecycleExitPhase
  requestId?: string
  remaining?: number
  reason?: string
}

export function fetchLifecycleStatus(): Promise<LifecycleStatusView> {
  return request('/api/lifecycle/status')
}

// ===== 训练默认设置（TRAIN-01/M5-DEFAULTS）：四字段原子保存，默认只影响新训练 =====

export function fetchTrainingSettings(): Promise<TrainingSettingsView> {
  return request('/api/settings/training')
}

export function putTrainingSettings(input: { feesEnabled: boolean; tPlusOne: boolean; initialCash: number; adjustMode: 'forward' | 'raw'; commissionRate: number; minimumCommission: number; stampDutyRate: number; randomCooldownSessions: number }): Promise<TrainingSettingsView> {
  return request('/api/settings/training', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

export function searchStocks(q: string): Promise<{ items: Stock[]; total: number }> {
  return request(`/api/stocks?q=${encodeURIComponent(q)}`)
}

/** 范围预览：只返回日期元信息与指纹，不含任何未来 OHLC（TRAIN-02 冻结合同）。
 * 服务端响应形如 { preview: {...} }，此处解包并对缺字段失败。 */
export async function previewTrainingRange(input: { code: string; market: string; range: TrainingRangeRequest; adjustMode?: string }): Promise<TrainingRangePreview> {
  const payload = await request<{ preview?: TrainingRangePreview }>('/api/training-ranges/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!payload.preview || !payload.preview.previewId) {
    throw new Error('范围预览响应格式错误（缺少 preview 字段）')
  }
  return payload.preview
}

export function createTraining(input: { tier?: Tier; code: string; start_date?: string; initial_cash?: number; blind?: boolean; adjust_mode?: string; clock_mode?: 'close_only' | 'open_close'; orders_enabled?: boolean; range?: TrainingRangeRequest; previewId?: string }): Promise<{ training: TrainingMeta }> {
  return request<{ training: TrainingMeta }>('/api/trainings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }).then(notifyTrainingStarted)
}

/** 随机训练创建（M7-01 契约 §2.1；RF-04/RF2-01 增 window_months）：random_stock 时间窗二选一——
 * window_months（经典档位月数 1/3/6/12/24，窗口＝最近 N 个自然月、锚点＝本地数据末日）或
 * start_date/end_date（自定义范围，旧口径）；random_time 需 code；random_time/random_both 的
 * 时间窗二选一——window_months（N 个自然月跨度、起点随机）或 window_bars（自定义根数，缺省 250）；
 * code/start_date/end_date 与维度矛盾、window_months 与 window_bars 同给时 400。
 * 422 错误码：RANDOM_WINDOW_NOT_FIT（无可行窗口起点）/ RANDOM_STOCK_UNIVERSE_EMPTY（随机池为空）。 */
export interface RandomTrainingRequest {
  dimension: RandomDimension
  start_date?: string
  end_date?: string
  code?: string
  window_bars?: number
  /** RF-04/RF2-01 档位口径月数（1/3/6/12/24），与经典训练周期同长度口径；与 window_bars 互斥 */
  window_months?: number
  initial_cash?: number
  adjust_mode?: 'forward' | 'raw'
  clock_mode?: 'close_only' | 'open_close'
  orders_enabled?: boolean
  /** 涨停起点（随机模式可选条件）：只把起点定为涨停日 E 收盘；E 的次一交易日仅校验可交易性；
   * 时长仍由 window_months 或 window_bars 决定，start_date/end_date 仍拒绝（服务端 400） */
  limitUpStart?: boolean
}

export interface RandomCandidate {
  draftId: string
  dimension: Exclude<RandomDimension, 'random_time'>
  hideStock: boolean
  hideTime: boolean
  code: string | null
  name: string | null
  market: 'sh' | 'sz' | 'bj'
  marketLabel: string
  board: string
  boardLabel: string
  industryName: string | null
  startDate: string | null
  plannedEnd: string | null
  tierLabel: string
  limitUpStart: boolean
  notices: string[]
}

type RandomCreation = { pending: RandomCandidate } | { training: TrainingMeta }

export async function createRandomTraining(input: RandomTrainingRequest): Promise<RandomCreation> {
  const result = await request<RandomCreation>('/api/trainings/random', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  return 'training' in result ? notifyTrainingStarted(result) : result
}

function draftPath(id: string): string {
  return `/api/trainings/random/${encodeURIComponent(id)}`
}

export function fetchCandidateBars(id: string) {
  return request<{ bars: Bar[]; hasMore: boolean }>(draftPath(id) + '/bars', { cache: 'no-store' })
}

export function rerollCandidate(id: string) {
  return request<{ pending: RandomCandidate }>(draftPath(id) + '/reroll', { method: 'POST' })
}

export function confirmCandidate(id: string) {
  return request<{ training: TrainingMeta }>(draftPath(id) + '/confirm', { method: 'POST' }).then(notifyTrainingStarted)
}

export function discardCandidate(id: string) {
  return request<{ discarded: true }>(draftPath(id), { method: 'DELETE' })
}

export function fetchActiveTraining(signal?:AbortSignal): Promise<TrainingSnapshot | { training: null }> {
  return request('/api/trainings/active',signal?{signal}:undefined)
}

/** RF-05：按 id 读取训练快照（录像库标注真实标的与「随机模式」tag 用；404/失败由调用方降级） */
export function fetchTrainingSnapshot(id: number): Promise<TrainingSnapshot> {
  return request(`/api/trainings/${id}`)
}

export interface TrainingBarsPayload extends TrainingSnapshot {
  chartCostPrice: number | null
  timeframe: Timeframe
  bars: Bar[]
  /** 是否还有更早历史可动态加载 */
  hasMore: boolean
  /** 画线前复权基准（已发生权息累计仿射变换），与 bars 同次返回；旧服务端缺省（可选保持兼容） */
  drawingPriceBasis?: DrawingPriceBasis
}

export function fetchTrainingBars(id: number, tf: Timeframe, params?: { before?: string; count?: number; warmup?: number }): Promise<TrainingBarsPayload> {
  const search = new URLSearchParams({ tf })
  if (params?.before) search.set('before', params.before)
  if (params?.count) search.set('count', String(params.count))
  if (params?.warmup !== undefined) search.set('warmup', String(params.warmup))
  return request(`/api/trainings/${id}/bars?${search}`)
}

export function advanceTraining(id: number): Promise<{ snapshot: TrainingSnapshot; settled: boolean; bar: Bar | Pick<Bar, 'date' | 'open'> | null }> {
  return request(`/api/trainings/${id}/next`, { method: 'POST' })
}

/** One confirmed phase, not a prediction of how many trading days remain. */
export function advanceWeekPhase(info: TrainingMeta): Promise<{
  snapshot: TrainingSnapshot; settled: false; weekStop: 'more' | 'complete' | 'gap' | 'end'
}> {
  return request(`/api/trainings/${info.id}/next`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ week: { date: info.currentDate, phase: info.currentPhase, blindStep: info.blindStep } }),
  })
}

export function tradeTraining(id: number, input: { side: 'buy' | 'sell'; shares?: number; weightPct?: number }): Promise<{ snapshot: TrainingSnapshot; plan: { side: string; shares: number; amount: number; price: number; fee: number } }> {
  return request(`/api/trainings/${id}/trade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

export function settleTraining(id: number): Promise<TrainingSnapshot & { equityCurve: EquityPoint[] }> {
  return request(`/api/trainings/${id}/settle`, { method: 'POST' })
}

/** 放弃与结算同形返回完整快照（P0：只回 training 会让前端拼出混合坐标系的检查点） */
export function abandonTraining(id: number): Promise<TrainingSnapshot & { equityCurve: EquityPoint[] }> {
  return request(`/api/trainings/${id}/abandon`, { method: 'POST' })
}

export function placeTrainingOrder(id: number, input: { side: 'buy' | 'sell'; order_type: 'limit' | 'stop'; trigger_price: number; shares: number; reason?: string }): Promise<{ order: OrderView; snapshot: TrainingSnapshot }> {
  return request(`/api/trainings/${id}/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
}

export function cancelTrainingOrder(id: number, orderId: number): Promise<{ order: OrderView; snapshot: TrainingSnapshot }> {
  return request(`/api/trainings/${id}/orders/${orderId}/cancel`, { method: 'POST' })
}

export function retrainTraining(id: number): Promise<TrainingSnapshot> {
  return request(`/api/trainings/${id}/retrain`, { method: 'POST' })
}

export function fetchDrawings(id: number): Promise<{ drawings: Drawing[] }> {
  return request(`/api/trainings/${id}/drawings`)
}

export async function saveDrawings(id: number, drawings: Drawing[], keepalive = false): Promise<void> {
  await request(`/api/trainings/${id}/drawings`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(drawings), keepalive,
  })
}

export function fetchTradeNoteSeqs(trainingId: number): Promise<{ seqs: number[] }> {
  return request(`/api/trainings/${trainingId}/trade-note-seqs`)
}

export function fetchTradeNote(trainingId: number, seq: number): Promise<{ note: string; updatedAt: string | null }> {
  return request(`/api/trainings/${trainingId}/trades/${seq}/note`)
}

export function saveTradeNote(trainingId: number, seq: number, note: string): Promise<{ note: string; updatedAt: string }> {
  return request(`/api/trainings/${trainingId}/trades/${seq}/note`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note }),
  })
}

// ===== 结算历史与只读事实成绩单（M4-HISTORY-01；只读查询，运行中训练存在时服务端 409） =====

export type HistoryRangeMode = 'tier' | 'preset' | 'latest' | 'bars' | 'random'

/** 结算方式（不认证数据完整性）：complete=到期结算，early-settled=提前结算 */
export type HistoryClassification = 'complete' | 'early-settled'

export interface HistoryItem {
  id: number
  code: string
  name: string
  tier: TrainingTier
  rangeMode: HistoryRangeMode
  classification: HistoryClassification
  startDate: string
  settleDate: string | null
  initialCash: number
  finalEquity: number | null
  returnRate: number | null
  tradeCount: number
  integrity: 'ok' | 'unavailable'
  /** integrity=unavailable 时的中文原因 */
  integrityReason?: string
}

export interface HistoryListPayload {
  total: number
  limit: number
  offset: number
  items: HistoryItem[]
}

export interface HistoryFolder { id: number; name: string; trainingIds: number[] }
export type HistoryFolderAction =
  | { action: 'create'; name: string }
  | { action: 'rename'; folderId: number; name: string }
  | { action: 'delete'; folderId: number }
  | { action: 'add' | 'remove'; folderId: number; trainingId: number }

export function historyFolders(action?: HistoryFolderAction): Promise<{ folders: HistoryFolder[] }> {
  return request('/api/trainings/collections', action && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
  })
}

export function fetchTrainingHistory(params: { limit?: number; offset?: number; folderId?: number; q?: string } = {}): Promise<HistoryListPayload> {
  const search = new URLSearchParams()
  if (params.limit !== undefined) search.set('limit', String(params.limit))
  if (params.offset !== undefined) search.set('offset', String(params.offset))
  if (params.q) search.set('q', params.q)
  if (params.folderId !== undefined) search.set('folderId', String(params.folderId))
  const query = search.toString()
  return request(`/api/trainings/history${query ? `?${query}` : ''}`)
}

export function deleteTrainingHistory(ids: number | readonly number[]): Promise<{ deleted: number[] }> {
  if (typeof ids === 'number') {
    return request(`/api/trainings/${ids}`, { method: 'DELETE' })
  }
  return request('/api/trainings/history', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [...ids] }),
  })
}

export interface HistoryReportTraining {
  id: number
  tier: TrainingTier
  rangeMode: HistoryRangeMode
  code: string
  name: string
  market: string
  startDate: string
  plannedEnd: string
  settleDate: string
  classification: HistoryClassification
  adjustMode: 'forward' | 'raw'
  blind: boolean
  initialCash: number
  createdAt: string
  range?: {
    mode: 'preset' | 'latest' | 'bars' | 'random'
    requestedStart: string
    requestedEnd: string | null
    startDate: string
    endDate: string
    barCount: number
  }
}

export interface HistoryReportTrade {
  seq: number
  date: string
  side: 'buy' | 'sell'
  price: number
  shares: number
  amount: number
  fee: number
}

export interface HistoryReportPayload {
  training: HistoryReportTraining
  rules: TrainingRulesView
  finalEquity: number
  /** 比率；UI 层转百分比 */
  returnRate: number
  tradeCount: number
  trades: HistoryReportTrade[]
  equityCurve: EquityPoint[]
  drawings: Drawing[] | null
  drawingsStatus: 'ok' | 'unavailable'
  drawingsReason?: string
}

export function fetchTrainingReport(id: number): Promise<HistoryReportPayload> {
  return request(`/api/trainings/${id}/report`)
}

export interface EquityComparisonPayload {
  trainingId: number
  series: Array<{ date: string; user: number; sh000001?: number; sz399303?: number }>
  benchmarks: Record<string, { ok: boolean; reason?: string }>
}

export function fetchEquityComparison(id: number, benchmarks: string[] = []): Promise<EquityComparisonPayload> {
  const query = benchmarks.length ? `?benchmarks=${encodeURIComponent(benchmarks.join(','))}` : ''
  return request(`/api/trainings/${id}/equity-comparison${query}`)
}

// ===== 历史排行（旧称五档排行，M4-01）：1M/3M/6M/1Y/2Y 独立分组；放弃与自定义范围不入榜 =====

export type RankingClassification = 'complete' | 'early-settled'

export interface RankingItem {
  id: number
  code: string
  name: string
  tier: string
  classification: RankingClassification
  startDate: string
  settleDate: string | null
  /** 实际经历交易日数＝区间内持久权益点数（提前结算组展示） */
  actualDays: number
  initialCash: number
  finalEquity: number
  returnRate: number
  maxDrawdown: number
  tradeCount: number
  /** null＝该局无法给出此指标（零卖出/基准缺失/口径未冻结），UI 显示 "--"，不冒充 0 */
  winRate: number | null
  profitLossRatio: number | null
  benchmarkExcess: number | null
  /** benchmarkExcess 为 null 时给出中文原因（文件缺失/未覆盖等） */
  benchmarkExcessReason?: string
  /** RF-05：RANGE 训练的范围模式（preset/latest/bars/random）；'random' 供 UI 打「随机模式」tag */
  rangeMode?: string
}

export interface RankingGroups {
  tier: string
  view?: 'tier' | 'range' | 'industry' | 'stock'
  complete: RankingItem[]
  earlySettled: RankingItem[]
  rangeGroups?: Array<{ key: string; startDate: string; endDate: string; complete: RankingItem[]; earlySettled: RankingItem[] }>
  industry?: { status: 'ok' | 'unavailable'; reason?: string; entries?: Array<{ id: string; name: string; complete: RankingItem[]; earlySettled: RankingItem[] }> }
  stock?: { status: 'ok' | 'empty'; code: string; name?: string; complete: RankingItem[]; earlySettled: RankingItem[] }
  /** 行级不可认证而不入榜的局数（坏规则/legacy-raw/结算点缺失） */
  excludedUnavailable: number
  /** 基准数据整体状态：文件缺失/无 TDX 时整组超额置 null 并说明 */
  benchmark: { status: 'ok' | 'unavailable'; reason?: string }
}

export function fetchRankings(tier: string): Promise<RankingGroups> {
  return request(`/api/rankings?tier=${encodeURIComponent(tier)}`)
}

export function fetchRangeRankings(): Promise<RankingGroups> {
  return request('/api/rankings?view=range')
}

export function fetchIndustryRankings(industry?: string): Promise<RankingGroups> {
  const query = industry ? `&industry=${encodeURIComponent(industry)}` : ''
  return request(`/api/rankings?view=industry${query}`)
}

export function fetchStockRankings(code: string): Promise<RankingGroups> {
  return request(`/api/rankings?view=stock&code=${encodeURIComponent(code)}`)
}

// ===== 日线数据更新（R1：状态检查 + 触发更新） =====

export type DataState = 'idle' | 'running' | 'unchanged' | 'updated' | 'failed'

export interface DataSourceInfo {
  kind: 'tdx' | 'online' | 'none'
  name: string
  available: boolean
}

export interface DataRefreshResult {
  finishedAt: string
  outcome: 'unchanged' | 'updated' | 'failed'
  added: number
  removed: number
  revised: number
  message: string
}

/** 市场数据新鲜度（服务端 FRESH-01 纯模块按官方离线日历逐次重算） */
export type DataFreshnessState = 'current' | 'stale' | 'unknown'

export interface DataFreshness {
  state: DataFreshnessState
  expectedDate: string | null
  sourceMaxDate: string | null
  checkedAt: string
  reason: string
}

/** 注入协调器的交易日历来源元信息（离线官方资料，不联网） */
export interface DataCalendarInfo {
  id: string
  from: string
  through: string
  sourceUrl: string
  version: string
}

export interface DataStatus {
  state: DataState
  needsUpdate: boolean
  reason: string
  source: DataSourceInfo
  /** 隐私边界（SETUP-01）：只含可用性，不含本机路径 */
  tdx: { available: boolean }
  online: { configured: boolean; provider: string | null }
  sourceMaxDate: string | null
  lastCheckedAt: string | null
  lastResult: DataRefreshResult | null
  revisionWarning: string | null
  /** 市场新鲜度：绿色"已最新"只对应 current；unknown/stale 不得显示绿色 */
  freshness: DataFreshness
  /** null＝服务端未注入可信日历（freshness 必为 unknown） */
  calendar: DataCalendarInfo | null
}

export function fetchDataStatus(): Promise<DataStatus> {
  return request('/api/data/status')
}

export function postDataRefresh(): Promise<{ taskId: string; state: DataState; joined: boolean }> {
  return request('/api/data/refresh', { method: 'POST' })
}

// ===== M9-04B 公式指标（服务端 M9-04A 只读/CRUD 契约的前端镜像） =====

export interface FormulaView {
  /** Old libraries/recorded views without a version keep legacy evaluation. */
  dialect?: FormulaDialect
  id: number
  name: string
  description: string
  placement: 'main' | 'sub'
  source: string
  parameters?: FormulaParameterDefinition[]
  enabled: boolean
  builtin: boolean
  futureFunctions: string[]
  createdAt: string
  updatedAt: string
}

export interface FormulaValidationError {
  kind: 'lexer' | 'parser' | 'runtime'
  message: string
  line?: number
  column?: number
}

export type FormulaDiagnostic = import('./formula-engine/native').Diagnostic
export type FormulaValidationResult = { diagnostics?: FormulaDiagnostic[] } & (
  | { ok: true; futureFunctions: string[]; warnings: string[] }
  | { ok: false; error: FormulaValidationError; warnings: string[] }
)

export interface FormulaChartObservation {
  status:TrainingMeta['status']; blind:boolean; randomMode:RandomDimension|null; blindStep?: string
  currentDate:string|null; currentPhase:'open'|'close'; firstDate?:string; lastDate?:string; count?:number
}
export function formulaDisclosureOf(info: TrainingMeta): FormulaChartObservation {
  if (info.currentDate === null && !(info.blind && info.status === 'running' && info.blindStep)) {
    throw new Error('训练观察时点不可用，请刷新图表后再预览')
  }
  return { status: info.status, blind: info.blind, randomMode: info.random?.dimension ?? null,
    currentDate: info.currentDate, currentPhase: info.currentPhase, ...(info.blindStep ? { blindStep: info.blindStep } : {}) }
}
export interface FormulaPreviewContext {
  /** Browser-only disclosed OHLCV; never serialize it into a preview request. */
  bars:readonly Bar[]; hasFrozenHistory:boolean
  trainingId:number; timeframe:Timeframe; observation:FormulaChartObservation; hideDates:boolean
}
export interface FormulaOutputLine { name: string; style?: import('./formulaPlot').PlotStyle; data: Array<number | null> }

export interface FormulaDataSource { kind: 'training' | 'tdx'; note: string; timeframe: Timeframe; calculationBars: number }

/** V14-FORMULA-10：本机取不到的专有数据调用（按行提示；这些行整行留空，其余语句照常求值）。 */
export interface FormulaUnsupportedCall {
  name: string
  line: number | null
  column: number | null
  reason: string
  /**
   * V14-FORMULA-CTX-01：这一行为什么留空。
   * - unsupported：本机取不到的专有数据（既有口径）；
   * - runtime：本行运行期出错（未定义变量、类型不符、上下文缺数据等）；
   * - downstream：本行引用了上游出错行的结果，跟着留空。
   * 缺省按 unsupported 解释（兼容既有响应）。
   */
  kind?: 'unsupported' | 'runtime' | 'downstream'
  /** downstream 时：上游出错行号。 */
  upstreamLine?: number | null
}

export type FormulaEvaluationResult = {diagnostics?: FormulaDiagnostic[]; dependencies?:import('./formula-engine/capabilities').DependencyReport; unsupported?:FormulaUnsupportedCall[]} & (
  | {
      ok: true
      outputs: FormulaOutputLine[]
      drawings: import('./formulaPlot').PlotDrawing[]
      bars: Array<{ date: string; timestamp: number; plotTimestamp:number; up:boolean }>
      futureFunctions: string[]
      warnings: string[]
      dataSource: FormulaDataSource
    }
  | { ok: false; error: FormulaValidationError; warnings: string[]; dataSource: FormulaDataSource })

export interface FormulaInput {
  dialect?: FormulaDialect
  name: string
  description?: string
  placement: 'main' | 'sub'
  source: string
  parameters?: FormulaParameterDefinition[]
  enabled?: boolean
}

let formulaLibraryVersion = 0
let lastSuccessfulFormulaRead = 0
let pendingFormulaCreates = 0
const confirmedFormulaWrites = new Map<number, { version: number; formula: FormulaView | null }>()
const formulaWriteTails = shallowReactive(new Map<number, Promise<unknown>>())

/** A reopened editor must not take a new draft from a row with an unsettled write. */
export function hasPendingFormulaWrite(id: number): boolean {
  return formulaWriteTails.has(id)
}

function retireFormulaWrites(): void {
  // A held POST response has not revealed its ID yet. A reopen may have read,
  // then edited or deleted that ID, so keep its confirmation through the POST.
  if (pendingFormulaCreates > 0) return
  for (const [id, write] of confirmedFormulaWrites) {
    if (write.version <= lastSuccessfulFormulaRead) confirmedFormulaWrites.delete(id)
  }
}

function queueFormulaWrite<T>(id: number, write: () => Promise<T>): Promise<T> {
  // Keep order for one formula even if its editor closes and reopens.
  const previous = formulaWriteTails.get(id)
  const result = previous ? previous.then(write, write) : write()
  formulaWriteTails.set(id, result)
  const clear = () => {
    if (formulaWriteTails.get(id) === result) formulaWriteTails.delete(id)
  }
  void result.then(clear, clear)
  return result
}

function applyFormulaWrite(items: Map<number, FormulaView>, id: number, formula: FormulaView | null): void {
  if (formula) items.set(id, formula)
  else items.delete(id)
}

function confirmFormulaWrite(id: number, formula: FormulaView | null): void {
  confirmedFormulaWrites.set(id, { version: ++formulaLibraryVersion, formula })
  const items = new Map(formulaLibrary.value.map(item => [item.id, item]))
  applyFormulaWrite(items, id, formula)
  publishFormulaLibrary([...items.values()])
}

export async function fetchFormulas(): Promise<{ formulas: readonly FormulaView[] }> {
  const version = ++formulaLibraryVersion
  const payload = await request<{ formulas: FormulaView[] }>('/api/formulas')
  // Only a newer successful read can supersede an older read. Merge in confirmed
  // writes that this response may not contain, retaining unrelated formulas.
  if (version > lastSuccessfulFormulaRead) {
    const items = new Map(payload.formulas.map(item => [item.id, item]))
    for (const [id, write] of confirmedFormulaWrites) {
      if (write.version > version) applyFormulaWrite(items, id, write.formula)
    }
    lastSuccessfulFormulaRead = version
    retireFormulaWrites()
    publishFormulaLibrary([...items.values()])
  }
  return { formulas: formulaLibrary.value }
}

/** Page-local snapshot for offline replay; does not fetch or touch browser storage. */
export function getLoadedFormulaLibrary(): readonly FormulaView[] {
  return formulaLibrary.value
}

type FormulaWriteResponse = FormulaView & { warnings?: string[] }

export async function createFormula(input: FormulaInput): Promise<FormulaWriteResponse> {
  pendingFormulaCreates += 1
  try {
    const saved = await request<FormulaWriteResponse>('/api/formulas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const { warnings, ...formula } = saved
    if (!confirmedFormulaWrites.has(formula.id)) confirmFormulaWrite(formula.id, formula)
    return saved
  } finally {
    pendingFormulaCreates -= 1
    retireFormulaWrites()
  }
}

export function updateFormula(id: number, patch: Partial<FormulaInput> & { enabled?: boolean }): Promise<FormulaWriteResponse> {
  return queueFormulaWrite(id, async () => {
    const saved = await request<FormulaWriteResponse>('/api/formulas/' + id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    const { warnings, ...formula } = saved
    confirmFormulaWrite(id, formula)
    return saved
  })
}

export function deleteFormula(id: number): Promise<void> {
  return queueFormulaWrite(id, async () => {
    await request('/api/formulas/' + id, { method: 'DELETE' })
    confirmFormulaWrite(id, null)
  })
}

export function validateFormula(source: string, parameters?: FormulaParameterDefinition[], dialect?: FormulaDialect): Promise<FormulaValidationResult> {
  return request('/api/formulas/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, parameters, dialect }),
  })
}

export function evaluateFormula(input: {
  draftId?: number
  draftName?: string
  dialect?: FormulaDialect
  source?: string
  formulaId?: number
  parameters?: FormulaParameterDefinition[]
  parameterOverrides?: Record<string, number>
  trainingId?: number
  code?: string
  timeframe?: Timeframe
  observation?: FormulaChartObservation
  limit?: number
}): Promise<FormulaEvaluationResult> {
  return request('/api/formulas/evaluate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ limit: 120, ...input }),
  })
}

// ===== V14-PREVIEW-02 独立预览：与训练解耦的只读取数 =====

export interface IndependentKlineBar {
  date: string
  open: number
  high: number
  low: number
  close: number
  amount: number
  volume: number
}

export interface IndependentKlineResponse {
  code: string
  market: string
  symbol: string
  timeframe: Timeframe
  adjustmentMode: 'forward' | 'raw'
  independent: true
  totalBars: number
  returnedBars: number
  /** 窗口是否裁掉了全量（改名后不再与预览端的 truncated 同名） */
  windowTruncated: boolean
  bars: IndependentKlineBar[]
}

/** 独立预览行情：与训练无关的 OHLCV（用户 2026-12-06 拍板，训练进行中同样可用）。from/to 只支持日线（tf=1D）；周/月带 from/to 会被服务端 400 拒绝。 */
export function fetchIndependentKline(code: string, options: { timeframe?: Timeframe; from?: string; to?: string; adjust?: 'forward' | 'raw' } = {}): Promise<IndependentKlineResponse> {
  const query = new URLSearchParams({ scope: 'independent' })
  if (options.timeframe) query.set('tf', options.timeframe)
  if (options.from) query.set('from', options.from)
  if (options.to) query.set('to', options.to)
  if (options.adjust) query.set('adjust', options.adjust)
  return request<IndependentKlineResponse>('/api/kline/' + encodeURIComponent(code) + '?' + query.toString())
}

export interface FormulaPreviewAxis {
  dates: string[]
  count: number
  totalBars: number
  truncated: boolean
  firstDate: string | null
  lastDate: string | null
}

export interface FormulaPreviewDataSource {
  kind: 'tdx-independent'
  note: string
  timeframe: Timeframe
  totalBars: number
  returnedBars: number
  truncated: boolean
  /** 本次结果是否来自显式 limit 的独立窗口重算（暖机起点改变，数值与全历史口径不可直接比较） */
  windowed: boolean
}

export type FormulaPreviewResult = {
  diagnostics?: FormulaDiagnostic[]
  dependencies?: import('./formula-engine/capabilities').DependencyReport
  unsupported?: FormulaUnsupportedCall[]
  axis: FormulaPreviewAxis
  dataSource: FormulaPreviewDataSource
} & (
  | { ok: true; outputs: FormulaOutputLine[]; drawings: import('./formulaPlot').PlotDrawing[]; futureFunctions: string[]; warnings: string[] }
  | { ok: false; error: FormulaValidationError; warnings: string[] }
)

/** 独立预览求值：覆盖该证券全部历史（省略 limit 即全历史），只给日期轴与数值数组。 */
export function evaluateFormulaPreview(input: {
  draftId?: number
  draftName?: string
  dialect?: FormulaDialect
  source?: string
  formulaId?: number
  parameters?: FormulaParameterDefinition[]
  parameterOverrides?: Record<string, number>
  code: string
  timeframe?: Timeframe
  limit?: number
}): Promise<FormulaPreviewResult> {
  return request<FormulaPreviewResult>('/api/formulas/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

// ===== M9 公式证券上下文：只接受当前训练时点的响应 =====
export interface FormulaIndexBar { timestamp: number; open: number; high: number; low: number; close: number; volume: number; amount: number }
export interface FormulaObservation { trainingId: number; currentDate: string; currentPhase: 'open' | 'close' }
export interface FormulaContextPayload {
  code: string
  market?: string
  name: string
  industry: { name: string; blockCode?: string | null; indexCode?: string | null } | null
  /** 地域名（DYBLOCK）：本机板块成员表的现势归属。 */
  regionName?: string
  /** 概念名（GNBLOCK）：一只证券属多个概念板块时取定义顺序里的第一个。 */
  conceptName?: string
  /** 风格名（FGBLOCK）：口径同概念名。 */
  styleName?: string
  industryIndexBars: FormulaIndexBar[] | null
  observation: FormulaObservation
  reason?: string
}
export function fetchFormulaContext(trainingId: number): Promise<FormulaContextPayload> {
  return request('/api/formulas/context?trainingId=' + encodeURIComponent(trainingId))
}

// ===== V14-FORMULA-12 训练图公式数据源：本机财务值、板块名称与跨品种日线（按推进日截断、按会话偏移平移标签） =====
export interface FormulaChartSourceBar {
  /** 标签空间日期（随机训练下已按会话偏移平移，与主图同轴）。 */
  date: string
  open: number; high: number; low: number; close: number; volume: number; amount: number | null
}
export interface FormulaChartSourceSeries {
  symbol: string
  market?: string
  field: string
  /** null＝本机没有该品种日线；error＝市场不唯一等如实报错（训练器不猜市场）。 */
  bars: FormulaChartSourceBar[] | null
  error?: string
}
export interface FormulaChartSourcesPayload {
  contextMode: 'training' | 'masked'
  identity: { market: string; code: string } | null
  observation: { currentDate: string | null; currentPhase: string; blindStep?: string } | null
  dateOffsetDays: number | null
  finance: { id: number; value: number | null }[]
  blockNames: string[] | null
  crossSymbol: FormulaChartSourceSeries[]
  warnings: string[]
}

export function fetchFormulaChartSources(input: {
  trainingId: number
  observation?: FormulaChartObservation
  timeframe?: Timeframe
  sources: string[]
  financeIds?: number[]
  /** 只用于日线的已披露首日标签。提供时，同市场同证券只传一组完整 OHLCVA。 */
  chartFrom?: string
  /** 市值口径的价格基准：图表当前已加载行情的末根收盘价。 */
  price?: number
}): Promise<FormulaChartSourcesPayload> {
  return request<FormulaChartSourcesPayload>('/api/formulas/chart-sources', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

import type { FavoriteBook } from './trainingFavorites'

const favoritesUrl = '/api/settings/training-favorites'
export function fetchTrainingFavorites(): Promise<FavoriteBook> {
  return request(favoritesUrl)
}
export function saveTrainingFavorites(book: FavoriteBook): Promise<FavoriteBook> {
  return request(favoritesUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(book) })
}
