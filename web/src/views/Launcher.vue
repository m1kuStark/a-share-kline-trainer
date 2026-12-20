<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowUp } from 'lucide-vue-next'
import TrainingFavorites from '../components/TrainingFavorites.vue'
import type { Favorite, FavoriteConfig } from '../trainingFavorites'
import { ApiError, createRandomTraining, createTraining, fetchTrainingSettings, previewTrainingRange, searchStocks, type RandomCandidate, type RandomDimension, type RandomTrainingRequest, type Stock, type Tier, type TrainingRangePreview, type TrainingRangeRequest, type TrainingSettingsView } from '../api'
import { displayError } from '../errorText'
import { minusMonthsShanghai, shanghaiToday } from '../rangeDate'
import { dataOutcomeSeq, dataRefreshOutcome, dataSourceRevision, dataStatus, dataUpdating, refreshDataNow } from '../dataStatus'
import { lastSavedSettings, settingsSavedVersion } from '../settingsPanel'

// UPD-NOTIFY-01（v1.3.0）：主进程 boot 自动检查发现新版时 App 传入的通知（null＝无新版/
// 已处理——按钮不渲染，零打扰）；点击上抛 openUpdateSettings 由 App 打开设置并直入
// 「关于与更新」分栏。
const props = defineProps<{ fromCollection?: {item: Favorite; start: boolean}; guideDates?: boolean; updateNotice?: { latestVersion: string; releaseNotes: string | null } | null }>()
const emit = defineEmits<{
  created: [options: { enabled: boolean; params: Record<string, string | number | boolean | TrainingRangeRequest> }]
  pending: [candidate: RandomCandidate, options: { enabled: boolean; params: Record<string, unknown> }]
  openUpdateSettings: []
  ready: []
  consumed: []
}>()
const recordingEnabled = ref(true)
const clockMode = ref<'close_only' | 'open_close'>('close_only')
const ordersEnabled = ref(false)

// ===== M7-02 首页模式标签：经典模式（原表单）｜随机模式（复用同一面板，按维度显隐） =====
const mode = ref<'classic' | 'random'>('classic')
const randomDimension = ref<RandomDimension>('random_stock')
const windowBars = ref(250)
/** RF-04/RF2-01 随机训练周期档：默认 3M（与经典默认档一致）；
 * WINDOW_BARS＝自定义根数（random_time/random_both 旧口径）；RANGE＝自定义范围（random_stock 旧口径） */
const randomTier = ref<Tier | 'WINDOW_BARS' | 'RANGE'>('3M')
/** 涨停起点：随机模式可选条件（用户 2026-11-28/29 口径）。开启后由服务器选取涨停日 E 收盘
 * 作为唯一起点；E 的次一交易日仅校验可交易性。训练时长仍由下方训练周期决定。 */
const limitUpStart = ref(false)
const RANDOM_DIMENSIONS: Array<{ value: RandomDimension; label: string; hint: string }> = [
  { value: 'random_stock', label: '随机股票 · 我选时间段', hint: '选定时间段内由服务器随机选股，结算前隐藏股票名称与代码' },
  { value: 'random_time', label: '随机时间段 · 我选股票', hint: '由服务器在该股票历史中随机选一段行情，结算前隐藏真实日期（图表日期为偏移伪日期）' },
  { value: 'random_both', label: '全随机', hint: '股票与时间段都由服务器随机，双重隐藏，结算后揭晓' },
]
const dimensionHint = computed(() => RANDOM_DIMENSIONS.find(item => item.value === randomDimension.value)?.hint ?? '')
/** RF3-01 random_stock 档位（非自定义范围）起始日输入：完全照搬经典 preset start（同控件同行为，
 * 默认＝锚点回退档位月数、可改）；RANDOM-PANEL-LAYOUT（第八轮 W2）起位于维度条件输入槽内 */
const showRandomStockStart = computed(() => mode.value === 'random' && !limitUpStart.value && randomDimension.value === 'random_stock' && randomTier.value !== 'RANGE')
/** 经典 preset 起始日＋行内初始资金（原布局原样保留）；随机模式不再复用该拼行——
 * 随机维度条件输入进维度条件槽、初始资金恒为独立字段行（RANDOM-PANEL-LAYOUT） */
const classicPresetStart = computed(() => mode.value === 'classic' && tier.value !== 'RANGE')
/** 起始日输入在场（经典 preset 档或随机 random_stock 档）：dataStatus 锚点联动重算的闸门 */
const presetStartInputVisible = computed(() => classicPresetStart.value || showRandomStockStart.value)
/** RF-04/RF2-01 随机训练周期档位网格：三种随机维度全部复用经典五档（random_stock 另配「自定义范围」档） */
const showRandomPeriod = computed(() => mode.value === 'random')
/** 训练窗口长度（根数输入）：随机模式下仅「自定义根数」档显示 */
const showWindowBars = computed(() => showRandomPeriod.value && randomTier.value === 'WINDOW_BARS')

const pickedDimension = ref(false)
function setMode(next: 'classic' | 'random'): void {
  if (mode.value === next) return
  pickedDimension.value = false
  mode.value = next
  errorMessage.value = ''
  // RF3-01 切入随机模式若落在 random_stock 档位：起始日按档位重算（不沿用经典面板残留值）
  if (next === 'random' && randomDimension.value === 'random_stock' && randomTier.value !== 'RANGE') {
    startDate.value = minusMonthsShanghai(anchorDate.value, TIER_MONTHS[randomTier.value as Exclude<Tier, 'RANGE'>])
    startDateTouched.value = false
  }
}
function onDimensionClick(dimension: RandomDimension): void {
  pickedDimension.value = true
  randomDimension.value = dimension
  errorMessage.value = ''
  // RF2-01 档位状态跨维度归一：「自定义根数」档仅 random_time/random_both；「自定义范围」档仅 random_stock
  if (dimension === 'random_stock' && randomTier.value === 'WINDOW_BARS') randomTier.value = '3M'
  if (dimension !== 'random_stock' && randomTier.value === 'RANGE') randomTier.value = '3M'
  // RF3-01 进入 random_stock 档位维度：起始日按当前档位重算（与经典点击周期同式，不保留旧值）
  if (dimension === 'random_stock' && randomTier.value !== 'RANGE') {
    startDate.value = minusMonthsShanghai(anchorDate.value, TIER_MONTHS[randomTier.value as Exclude<Tier, 'RANGE'>])
    startDateTouched.value = false
  }
}

// ===== 股票选择（UI-03 用户反馈）：代码/名称双框联动 =====
// 任一框输入即清空另一框与已选股票（重新选择从两框空白开始）；所有匹配结果
// 都必须由用户点击确认，前缀与拼音首字母检索统一走下拉；匹配不到给行内提示。
const codeText = ref('')
const nameText = ref('')
const selected = ref<Stock | null>(null)
const stockInput = ref<HTMLInputElement | null>(null)
const startButton = ref<HTMLButtonElement | null>(null)
function focusSetup(): void {
  const target = !selected.value && stockInput.value ? stockInput.value : startButton.value
  target?.focus()
}

const suggestions = ref<Stock[]>([])
const matchHint = ref('')
const searching = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | null = null
let searchSeq = 0
const recheckingSelection = ref(false)
const selectionBusy = computed(() => !!selected.value && (mode.value === 'classic' || randomDimension.value === 'random_time')
  && (dataUpdating.value || recheckingSelection.value))

function clearOtherAndSelection(edited: 'code' | 'name'): void {
  if (edited === 'code') nameText.value = ''
  else codeText.value = ''
  selected.value = null
  matchHint.value = ''
}

function onCodeInput(): void {
  if (selected.value || nameText.value) clearOtherAndSelection('code')
  scheduleSearch('code')
}

function onNameInput(): void {
  if (selected.value || codeText.value) clearOtherAndSelection('name')
  scheduleSearch('name')
}

function scheduleSearch(field: 'code' | 'name'): void {
  recheckingSelection.value = false
  const seq = ++searchSeq
  const text = (field === 'code' ? codeText.value : nameText.value).trim()
  if (searchTimer) clearTimeout(searchTimer)
  if (!text) {
    suggestions.value = []
    matchHint.value = ''
    searching.value = false
    return
  }
  searching.value = true
  searchTimer = setTimeout(() => { void runSearch(text, seq) }, 250)
}

async function runSearch(text: string, seq: number): Promise<void> {
  try {
    const result = await searchStocks(text)
    if (seq !== searchSeq) return // 期间又有输入：过期响应丢弃
    // 精确命中也必须由用户点击确认，避免输入过程意外切换标的。
    suggestions.value = result.items.slice(0, 8)
    matchHint.value = result.items.length
      ? ''
      : '未匹配到股票：请检查代码/名称是否正确，或试试名称拼音首字母（如 GZMT）'
  } catch {
    if (seq !== searchSeq) return
    suggestions.value = []
    matchHint.value = '股票搜索失败，请重试'
  } finally {
    if (seq === searchSeq) searching.value = false
  }
}

function choose(stock: Stock): void {
  selected.value = stock
  codeText.value = stock.code
  nameText.value = stock.name
  suggestions.value = []
  matchHint.value = ''
  onRangeInputChanged() // 换股票使旧范围校验失效
}

// ===== 周期与起始日（UI-03 用户反馈）：选择周期＝从最新数据日回退对应长度 =====
const TIER_MONTHS: Record<Exclude<Tier, 'RANGE'>, number> = { '1M': 1, '3M': 3, '6M': 6, '1Y': 12, '2Y': 24 }
const tier = ref<Tier | 'RANGE'>('3M')
// 大盘或系统时钟可能比个股行情新。经典模式选股后按该股可用尾日倒推，手填日期不跟随。
const anchorDate = computed(() => (mode.value === 'classic' && selected.value?.lastDate) || dataStatus.value?.sourceMaxDate || shanghaiToday())
const startDate = ref(minusMonthsShanghai(anchorDate.value, TIER_MONTHS['3M']))
const startDateTouched = ref(false)
const initialCash = ref<number>(1_000_000)
const adjustMode = ref<'forward' | 'raw'>('forward')
const submitting = ref(false)
const errorMessage = ref('')

// 数据状态到达/变化后，手填过的起始日不覆盖；未动过则随最新锚点重算（选股、刷新不打扰）。
// RF3-01：random_stock 档位起始日输入与经典同行为（同一 startDate 状态与 touched 标记复用）
watch([dataStatus, anchorDate], () => {
  if (!presetStartInputVisible.value || startDateTouched.value) return
  const months = mode.value === 'classic'
    ? TIER_MONTHS[tier.value as Exclude<Tier, 'RANGE'>]
    : TIER_MONTHS[randomTier.value as Exclude<Tier, 'RANGE'>]
  startDate.value = minusMonthsShanghai(anchorDate.value, months)
})

// ===== 自定义范围：用户明确选择起止日期 =====
// 预设周期仍按自然月回退；自定义范围直接发送起止日期，服务端负责交易日对齐、
// 尾段覆盖和未来日期校验。任何范围输入变化使旧校验/在途校验失效（版本守卫）。
const rangeStart = ref(minusMonthsShanghai(anchorDate.value, 3))
const rangeEnd = ref(anchorDate.value)

// —— M5-DEFAULTS：默认资金/复权装配 ——
// 挂载读取最新设置作为表单初值；读取完成前不允许按旧默认偷偷创建（开始训练禁用）。
// 读取失败提供重试；迟到/重复响应不覆盖用户已编辑字段（按字段 dirty + 请求版本守卫）。
// 设置保存成功只更新未编辑字段；实际复权变化使范围预览与在途预览失效。
const defaultsState = ref<'loading' | 'ready' | 'error'>('loading')
watch(defaultsState, state => { if (state === 'ready') emit('ready') }, { immediate: true })
const defaultsError = ref('')
const initialCashDirty = ref(false)
const adjustModeDirty = ref(false)
const customNotice = ref('')
let defaultsRequestVersion = 0

async function loadDefaults(): Promise<void> {
  const version = ++defaultsRequestVersion
  defaultsState.value = 'loading'
  defaultsError.value = ''
  try {
    const view = await fetchTrainingSettings()
    if (version !== defaultsRequestVersion) return
    applyDefaults(view)
    defaultsState.value = 'ready'
  } catch (error) {
    if (version !== defaultsRequestVersion) return
    defaultsError.value = displayError(error, '无法读取训练默认设置')
    defaultsState.value = 'error'
  }
}

function applyDefaults(view: TrainingSettingsView): void {
  if (!initialCashDirty.value) initialCash.value = view.initialCash
  if (!adjustModeDirty.value) adjustMode.value = view.adjustMode
}

function retryDefaults(): void {
  void loadDefaults()
}

// 设置保存成功广播（F4 返修续）：递增读取版本使在途/迟到的 GET 全部作废（过期响应不得
// 覆盖保存后的新默认或表单），再应用保存结果到未手改字段；实际复权变化使预览失效；
// 已编辑字段保留并提示“本次使用自定义值”。
// F4-final（loading 收敛）：保存结果来自服务器成功往返，等价于拿到了最新默认——
// 作废在途初读后必须把完成所有权移交给保存结果：loading/error 一律收敛为 ready，
// 否则“初读在途→保存成功→旧 GET 被丢弃”会让开始训练永久禁用。
watch(settingsSavedVersion, () => {
  const saved = lastSavedSettings.value
  if (!saved) return
  defaultsRequestVersion += 1
  defaultsError.value = ''
  if (defaultsState.value !== 'ready') defaultsState.value = 'ready'
  let usedCustom = false
  if (!initialCashDirty.value) initialCash.value = saved.initialCash
  else usedCustom = true
  const adjustChanged = adjustMode.value !== saved.adjustMode
  if (!adjustModeDirty.value) {
    adjustMode.value = saved.adjustMode
    if (adjustChanged && tier.value === 'RANGE') onRangeInputChanged()
  } else {
    usedCustom = true
    if (adjustChanged && tier.value === 'RANGE') onRangeInputChanged()
  }
  customNotice.value = usedCustom ? '本次使用自定义值：已编辑字段保留你的输入' : ''
})

onMounted(() => {
  void loadDefaults()
})
const rangePreview = ref<{ request: TrainingRangeRequest; preview: TrainingRangePreview } | null>(null)
const previewing = ref(false)
const clampNotice = ref('')
let inputVersion = 0

function resetRangeDefaults(): void {
  rangeStart.value = minusMonthsShanghai(anchorDate.value, 3)
  rangeEnd.value = anchorDate.value
  rangePreview.value = null
  clampNotice.value = ''
}

function currentRangeRequest(): TrainingRangeRequest {
  // 服务端 preset 请求已支持显式 endDate；months=1 保持旧 range schema 兼容，
  // 实际窗口完全由用户给出的起止日期决定。
  return { mode: 'preset', startDate: rangeStart.value, months: 1, endDate: rangeEnd.value }
}

/** 任何范围输入（起点/终点/股票/复权）变化：旧校验与在途校验全部失效，旧的错误提示随之作废 */
function onRangeInputChanged(): void {
  inputVersion += 1
  confirmedRange.value = ''
  rangePreview.value = null
  clampNotice.value = ''
  errorMessage.value = ''
  // 返修 F5：失效在途预览时立即释放加载所有权——旧响应迟到被版本守卫丢弃，
  // 不得出现按钮永久“生成预览中/disabled”；新请求的加载态由新请求自己持有。
  previewing.value = false
}

function markAdjustMode(mode: 'forward' | 'raw'): void {
  adjustMode.value = mode
  adjustModeDirty.value = true
  onAdjustModeChanged()
}
function onAdjustModeChanged(): void {
  if (tier.value === 'RANGE') onRangeInputChanged()
}

async function generateRangePreview(): Promise<boolean> {
  if (mode.value !== 'classic' || tier.value !== 'RANGE' || !selected.value || previewing.value) return false
  if (!rangeStart.value || !rangeEnd.value || rangeEnd.value < rangeStart.value) return false
  const versionAtRequest = inputVersion
  const requestAtRequest = currentRangeRequest()
  previewing.value = true
  try {
    const preview = await previewTrainingRange({
      code: selected.value.code,
      market: selected.value.market,
      range: requestAtRequest,
      adjustMode: adjustMode.value,
    })
    if (versionAtRequest !== inputVersion ||
        JSON.stringify(currentRangeRequest()) !== JSON.stringify(requestAtRequest)) {
      return false
    }
    rangePreview.value = { request: requestAtRequest, preview }
    errorMessage.value = ''
    return true
  } catch (error) {
    if (versionAtRequest !== inputVersion) return false
    rangePreview.value = null
    if (versionAtRequest === inputVersion) errorMessage.value = displayError(error, '范围校验失败，请重试')
    return false
  } finally {
    if (versionAtRequest === inputVersion) previewing.value = false
  }
}

/** 当前输入是否有匹配的有效校验（请求内容逐字段一致） */
function hasMatchingPreview(request: TrainingRangeRequest): boolean {
  const held = rangePreview.value
  if (!held) return false
  return JSON.stringify(held.request) === JSON.stringify(request)
}

let previewTimer: ReturnType<typeof setTimeout> | null = null
/** 自动校验：经典自定义范围下选中股票且输入合法时防抖触发（UI-03：去掉意义不明的手动按钮）；
 *  随机模式不生成范围校验（窗口合法性由服务端随机池保证） */
function schedulePreviewGeneration(): void {
  if (mode.value !== 'classic' || tier.value !== 'RANGE' || !selected.value) return
  if (previewTimer) clearTimeout(previewTimer)
  previewTimer = setTimeout(() => {
    previewTimer = null
    if (hasMatchingPreview(currentRangeRequest())) return
    void generateRangePreview()
  }, 400)
}

watch([tier, rangeStart, rangeEnd, adjustMode, selected], () => {
  if (mode.value !== 'classic' || tier.value !== 'RANGE' || !selected.value) return
  if (hasMatchingPreview(currentRangeRequest())) return
  schedulePreviewGeneration()
})

// 开始训练守卫（DATA-05 收敛）：以 freshness 为准——stale/unknown 先弹"建议先更新"，
// current（官方离线日历判定已最新）零打扰直接创建。needsUpdate 仅为旧服务端兼容回退。
const showDataConfirm = ref(false)
let pendingInputs = ''
function confirmationKey(): string {
  return JSON.stringify([
    dataSourceRevision.value, inputVersion, mode.value, selected.value?.market, selected.value?.code,
    tier.value, startDate.value, rangeStart.value, rangeEnd.value, clockMode.value, adjustMode.value,
    initialCash.value, ordersEnabled.value, recordingEnabled.value, randomDimension.value,
    randomTier.value, windowBars.value, limitUpStart.value,
  ])
}
watch(confirmationKey, key => {
  if (showDataConfirm.value && pendingInputs !== key) {
    showDataConfirm.value = false
    errorMessage.value = '训练配置已变化，请重新核对后开始。'
  }
})
// 引导使用已有的起止日校验与 previewId，不用预设档的月份推断实际终点。
// 在日期确认之前不得提交；切到公式章再回来不丢已填写的区间。
const confirmedRange = ref('')
const randomDateConfirmed = ref(false)
// 同目录补行情后，个股末日可能变了而全市场截止日没动。不动用户手填日期，
// 只重读已确认的同一只股票；等待期间如果另有输入或切换了目录，忽略迟到的结果。
watch(dataOutcomeSeq, async () => {
  if (dataRefreshOutcome.value !== 'updated' && dataRefreshOutcome.value !== 'unchanged') return
  const previous = selected.value
  if (!previous) {
    if (codeText.value || nameText.value) scheduleSearch(codeText.value ? 'code' : 'name')
    return
  }
  const seq = ++searchSeq
  recheckingSelection.value = true
  try {
    const result = await searchStocks(previous.code)
    if (seq !== searchSeq || selected.value !== previous) return
    const next = result.items.find(item => item.code === previous.code && item.market === previous.market)
    if (next) {
      if (dataRefreshOutcome.value === 'updated' || next.lastDate !== previous.lastDate || next.name !== previous.name) choose(next)
    } else {
      clearOtherAndSelection('code')
      onRangeInputChanged()
      matchHint.value = '更新后未找到这只股票，请重新选择。'
    }
  } catch {
    if (seq !== searchSeq || selected.value !== previous) return
    clearOtherAndSelection('code')
    onRangeInputChanged()
    matchHint.value = '未能重读所选股票的最新日期，请重新选择。'
  } finally {
    if (seq === searchSeq) recheckingSelection.value = false
  }
})
watch(dataSourceRevision, () => {
  recheckingSelection.value = false
  if (searchTimer) clearTimeout(searchTimer)
  searchSeq++
  suggestions.value = []
  searching.value = false
  if (selected.value) nameText.value = ''
  selected.value = null
  matchHint.value = ''
  randomDateConfirmed.value = false
  showDataConfirm.value = false
  onRangeInputChanged()
  if (codeText.value || nameText.value) scheduleSearch(codeText.value ? 'code' : 'name')
})
watch([() => props.guideDates, mode, selected], () => {
  if (!props.guideDates || mode.value !== 'classic' || !selected.value || tier.value === 'RANGE') return
  rangeEnd.value = anchorDate.value
  rangeStart.value = startDateTouched.value ? startDate.value : minusMonthsShanghai(rangeEnd.value, TIER_MONTHS[tier.value])
  tier.value = 'RANGE'
  onRangeInputChanged()
})
watch([randomDimension, randomTier, startDate, rangeStart, rangeEnd], () => { randomDateConfirmed.value = false })
const guideDateStep = computed(() => {
  if (!props.guideDates) return null
  if (mode.value === 'random') {
    if (!pickedDimension.value || randomDimension.value !== 'random_stock' || limitUpStart.value || randomDateConfirmed.value) return null
    const valid = showRandomStockStart.value ? !!startDate.value : !!rangeStart.value && !!rangeEnd.value && rangeStart.value <= rangeEnd.value
    return { valid, caption: valid ? '选择练习日期，训练器会在这段时间内随机选股。' : '请填写有效的训练日期。' }
  }
  if (!selected.value || tier.value !== 'RANGE') return null
  const preview = rangePreview.value?.preview
  if (preview && confirmedRange.value === preview.previewId) return null
  const invalid = !rangeStart.value || !rangeEnd.value ? '请填写起始日和结束日。'
    : rangeEnd.value < rangeStart.value ? '结束日不能早于起始日。' : ''
  if (invalid || !preview) return { valid: false, caption: invalid || errorMessage.value || '正在核对个股日线，请稍候…' }
  return { valid: preview.barCount > 1, caption: `实际 ${preview.startDate} 至 ${preview.endDate}，共 ${preview.barCount} 根日线。` +
    (preview.barCount > 1 ? '可改起止日，核对后点「确认日期」。' : '请扩大区间，至少留一根可推进的日线。') }
})
function confirmGuideDates() {
  if (!guideDateStep.value?.valid) return
  if (mode.value === 'random') randomDateConfirmed.value = true
  else confirmedRange.value = rangePreview.value!.preview.previewId
}
defineExpose({ focusSetup, guideDateStep, confirmGuideDates, guideDimension: computed(() => mode.value === 'random' && !pickedDimension.value),
  guideReady: computed(() => (mode.value === 'random' && randomDimension.value !== 'random_time') || !!selected.value),
  guideError: computed(() => errorMessage.value), guideDialog: computed(() => showDataConfirm.value) })
const dataCutoff = computed(() => dataStatus.value?.sourceMaxDate ?? '未知')
const shouldSuggestDataUpdate = computed(() => {
  const status = dataStatus.value
  if (!status || dataUpdating.value) return false
  const freshness = status.freshness
  if (freshness) return freshness.state !== 'current'
  return status.needsUpdate
})

const tiers: Array<{ value: Tier | 'RANGE'; label: string }> = [
  { value: '1M', label: '1个月' },
  { value: '3M', label: '3个月' },
  { value: '6M', label: '6个月' },
  { value: '1Y', label: '1年' },
  { value: '2Y', label: '2年' },
  { value: 'RANGE', label: '自定义范围' },
]

/** RF-04 随机训练周期档位：完全复用经典五档（同 TIER_MONTHS 月数与同文案）＋「自定义根数」
 *  （window_bars 旧口径，兼容既有习惯与旧 API 载荷）。 */
const randomPeriodOptions: Array<{ value: Tier | 'WINDOW_BARS'; label: string }> = [
  ...tiers.filter((item): item is { value: Tier; label: string } => item.value !== 'RANGE'),
  { value: 'WINDOW_BARS', label: '自定义根数' },
]

/** RF2-01 random_stock 档位：同款经典五档＋「自定义范围」档（start_date/end_date 旧口径保留） */
const randomStockPeriodOptions: Array<{ value: Tier | 'RANGE'; label: string }> = [
  ...tiers.filter((item): item is { value: Tier; label: string } => item.value !== 'RANGE'),
  { value: 'RANGE', label: '自定义范围' },
]

/** 当前维度的档位选项与网格提示（档位文案与经典完全一致）。
 * 各种提示同格占位，按当前宽度的最长文案预留高度，避免换行引起公共控件位移。 */
const activeRandomPeriodOptions = computed(() => {
  if (limitUpStart.value && randomDimension.value === 'random_stock') {
    // 涨停起点 + random_stock：起点由事件决定，只保留自然月档；根数档与自定义范围不适用。
    return randomStockPeriodOptions.filter(item => item.value !== 'RANGE')
  }
  return randomDimension.value === 'random_stock' ? randomStockPeriodOptions : randomPeriodOptions
})
const randomPeriodHints = [
  '窗口＝所选档位的自然月数（自起始日起，默认锚点＝本地最新数据日）；「自定义范围」＝起止日期',
  '起点随机，窗口＝所选档位的自然月数；「自定义根数」＝按 K 线根数随机',
  '涨停起点只决定起点 E 收盘；窗口仍按所选档位的自然月数（或自定义根数）截取，E 之后可完整放下即可',
]
const randomPeriodHint = computed(() => limitUpStart.value
  ? randomPeriodHints[2]
  : randomDimension.value === 'random_stock'
    ? randomPeriodHints[0]
    : randomPeriodHints[1])

function onLimitUpStartChange(): void {
  errorMessage.value = ''
  if (limitUpStart.value && randomDimension.value === 'random_stock' && randomTier.value === 'RANGE') {
    randomTier.value = '3M'
  }
}

function onRandomTierClick(value: Tier | 'WINDOW_BARS' | 'RANGE'): void {
  randomTier.value = value
  errorMessage.value = ''
  if (mode.value === 'random' && randomDimension.value === 'random_stock') {
    if (value === 'RANGE') {
      // random_stock「自定义范围」档进场时重置默认区间（锚点回退 3 自然月，同经典 RANGE 习惯）
      resetRangeDefaults()
    } else {
      // RF3-01 档位点击＝按档位月数从锚点重算起始日并清除手填标记（与经典 onTierClick 同式）
      startDate.value = minusMonthsShanghai(anchorDate.value, TIER_MONTHS[value as Exclude<Tier, 'RANGE'>])
      startDateTouched.value = false
    }
  }
}

/** 预设点击＝从锚点（最新数据日）回退对应周期重新生成起始日；自定义则重置默认区间 */
function onTierClick(value: Tier | 'RANGE'): void {
  tier.value = value
  if (value === 'RANGE') {
    resetRangeDefaults()
  } else {
    startDate.value = minusMonthsShanghai(anchorDate.value, TIER_MONTHS[value])
    startDateTouched.value = false
  }
  onRangeInputChanged()
}

const applyingFavorite = ref(false)
const favoriteLocked = computed(() => !!props.fromCollection || applyingFavorite.value)
const favoriteConfig = computed<FavoriteConfig | null>(() => {
  const stock = selected.value
  const cash = Number(initialCash.value)
  const period = tier.value === 'RANGE'
    ? { tier: tier.value, start: rangeStart.value, end: rangeEnd.value }
    : { tier: tier.value, start: startDate.value }
  if (!stock || !period.start || (period.tier === 'RANGE' && (!period.end || period.end < period.start)) ||
      !Number.isFinite(cash) || cash <= 0) return null
  return { code: stock.code, market: stock.market, period, clock: clockMode.value, adjust: adjustMode.value, cash, ordersEnabled: ordersEnabled.value }
})

// Only the newly mounted launcher may consume a saved start, once. Never
// submit in the background if a user has already moved to another page.
onBeforeUnmount(() => { searchSeq++; inputVersion++ })
watch(defaultsState, state => {
  const request = props.fromCollection
  if (state === 'loading' || !request) return
  emit('consumed')
  if (state === 'ready' && !dataUpdating.value) void applyFavorite(request.item, request.start)
  else if (dataUpdating.value) errorMessage.value = '日线正在更新，请更新结束后重新选择开局配置。'
})
async function applyFavorite(item: Favorite, start: boolean) {
  if (showDataConfirm.value || applyingFavorite.value || submitting.value || props.guideDates || mode.value !== 'classic' ||
      defaultsState.value !== 'ready' || dataUpdating.value) return
  applyingFavorite.value = true
  const seq = ++searchSeq
  if (searchTimer) clearTimeout(searchTimer)
  if (previewTimer) clearTimeout(previewTimer)
  searching.value = false
  recheckingSelection.value = false
  suggestions.value = []
  clearOtherAndSelection('code')
  onRangeInputChanged()
  codeText.value = item.code
  initialCashDirty.value = adjustModeDirty.value = startDateTouched.value = true
  initialCash.value = item.cash
  adjustMode.value = item.adjust
  clockMode.value = item.clock
  ordersEnabled.value = item.ordersEnabled
  tier.value = item.period.tier
  if (item.period.tier === 'RANGE') {
    rangeStart.value = item.period.start
    rangeEnd.value = item.period.end
  } else startDate.value = item.period.start
  try {
    const result = await searchStocks(item.code)
    if (seq !== searchSeq || props.guideDates || dataUpdating.value) return
    const stock = result.items.find(s => s.code === item.code && s.market === item.market)
    if (!stock) {
      errorMessage.value = '当前行情未找到收藏的股票，请检查数据目录或重新选股。'
      return
    }
    choose(stock)
    if (!stock.lastDate || !stock.bars || item.period.start > stock.lastDate) {
      errorMessage.value = '收藏起始日超出当前个股行情范围，请核对数据和日期。'
      return
    }
    if (!start) return
    const version = inputVersion
    if (item.period.tier === 'RANGE') {
      if (!await generateRangePreview()) return
      const preview = rangePreview.value!.preview
      if (preview.startDate !== item.period.start || preview.endDate !== item.period.end || preview.barCount < 2) {
        errorMessage.value = '实际交易区间与收藏不符或日线不足，请核对范围后再开始训练。'
        return
      }
    } else {
      // 档位创建会向前对齐非交易日；预检覆盖和起点，仍按原档位创建，不能转成 RANGE。
      const preview = await previewTrainingRange({
        code: item.code, market: item.market, adjustMode: item.adjust,
        range: { mode: 'preset', startDate: item.period.start, months: TIER_MONTHS[item.period.tier] },
      })
      if (seq !== searchSeq || version !== inputVersion) return
      if (preview.startDate !== item.period.start || preview.barCount < 2) {
        errorMessage.value = '收藏起始日无日线或行情不足，请核对起始日后再开始训练。'
        return
      }
    }
    if (seq === searchSeq && version === inputVersion && !props.guideDates && !selectionBusy.value) await submit()
  } catch (error) {
    if (seq === searchSeq) errorMessage.value = displayError(error, '无法核对收藏，请检查行情和日期。')
  } finally {
    applyingFavorite.value = false
  }
}

async function submit(): Promise<void> {
  if (submitting.value) return
  // 守卫加在提交路径最前端：先等所选股票核对完毕，再判断是否建议更新日线。
  if (selectionBusy.value || showDataConfirm.value) return
  pendingInputs = confirmationKey()
  if (shouldSuggestDataUpdate.value) {
    showDataConfirm.value = true
    return
  }
  await performCreate()
}

async function performCreate(): Promise<void> {
  if (submitting.value || selectionBusy.value || guideDateStep.value) return
  errorMessage.value = ''
  if (mode.value === 'random') {
    await performRandomCreate()
    return
  }
  if (!selected.value) {
    errorMessage.value = '请先在搜索结果中点击选择一只股票'
    return
  }
  const cash = Number(initialCash.value)
  if (!Number.isFinite(cash) || cash <= 0) {
    errorMessage.value = '初始资金必须是正数（默认 1,000,000）'
    return
  }
  if (tier.value === 'RANGE') {
    if (!rangeStart.value) {
      errorMessage.value = '请选择范围起始日'
      return
    }
    if (!rangeEnd.value) {
      errorMessage.value = '请选择范围结束日'
      return
    }
    if (rangeEnd.value < rangeStart.value) {
      errorMessage.value = '结束日不能早于起始日，请调整日期范围'
      return
    }
    if (previewing.value) {
      errorMessage.value = '范围校验生成中，请稍候再点击「开始训练」'
      return
    }
    const request = currentRangeRequest()
    // 校验必须创建前可见供审阅：无匹配当前输入的校验时先生成并停下让用户确认
    if (!hasMatchingPreview(request)) {
      const ok = await generateRangePreview()
      if (!ok) {
        errorMessage.value = errorMessage.value || '范围校验失败，请重试'
        return
      }
      errorMessage.value = '已生成范围校验，请核对下方信息后再次点击「开始训练」'
      return
    }
    submitting.value = true
    try {
      const preview = rangePreview.value!.preview
      const params = {
        code: selected.value.code,
        initial_cash: cash,
        adjust_mode: adjustMode.value,
        clock_mode: clockMode.value,
        orders_enabled: ordersEnabled.value,
        range: request,
        previewId: preview.previewId,
      }
      await createTraining(params)
      emit('created', { enabled: recordingEnabled.value, params: { ...params, start_date: preview.startDate } })
    } catch (error) {
      if (error instanceof Error && /409|RANGE_PREVIEW_STALE|过期|预览/.test(error.message)) {
        onRangeInputChanged() // TTL/409：旧校验失效，自动重新生成
        schedulePreviewGeneration()
        errorMessage.value = '范围校验已失效，请核对下方最新校验信息后再次点击「开始训练」'
      } else {
        errorMessage.value = displayError(error, '创建失败')
      }
    } finally {
      submitting.value = false
    }
    return
  }
  if (!startDate.value) {
    errorMessage.value = '请选择起始日'
    return
  }
  submitting.value = true
  try {
    const params = {
      tier: tier.value,
      code: selected.value.code,
      start_date: startDate.value,
      initial_cash: cash,
      adjust_mode: adjustMode.value,
      clock_mode: clockMode.value,
      orders_enabled: ordersEnabled.value,
    }
    await createTraining(params)
    emit('created', { enabled: recordingEnabled.value, params })
  } catch (error) {
    errorMessage.value = displayError(error, '创建失败')
  } finally {
    submitting.value = false
  }
}

/** 弹窗主按钮【先更新数据】：触发 refresh、关弹窗、不开始训练 */
function confirmUpdateFirst(): void {
  showDataConfirm.value = false
  void refreshDataNow()
}

/** Only consume a still-visible confirmation for the exact inputs it showed. */
function consumeConfirmation(): boolean {
  if (!showDataConfirm.value) return false
  showDataConfirm.value = false
  if (pendingInputs !== confirmationKey() || dataUpdating.value || selectionBusy.value) {
    errorMessage.value = '训练配置或行情已变化，请重新核对后开始。'
    return false
  }
  return true
}
function confirmStartAnyway(): void {
  if (!consumeConfirmation()) return
  void performCreate()
}

// ===== M7-02 随机模式创建：POST /api/trainings/random（契约=M7-01 design.md §2.1；RF-04/RF2-01 增档位） =====
// 载荷按维度组装：random_stock=window_months＋start_date（RF3-01：档位＋用户起始日，窗口＝
// 起始日起 N 个自然月）或 start_date+end_date（自定义范围档，旧口径）；random_time=code+
// window_months（档位）或 window_bars（自定义根数）；random_both=window_months/window_bars
// （不带 code/起止日）；其余字段与经典同语义。
async function performRandomCreate(): Promise<void> {
  const cash = Number(initialCash.value)
  if (!Number.isFinite(cash) || cash <= 0) {
    errorMessage.value = '初始资金必须是正数（默认 1,000,000）'
    return
  }
  const params: RandomTrainingRequest = {
    dimension: randomDimension.value,
    ...(limitUpStart.value ? { limitUpStart: true } : {}),
    initial_cash: cash,
    adjust_mode: adjustMode.value,
    clock_mode: clockMode.value,
    orders_enabled: ordersEnabled.value,
  }
  if (randomDimension.value === 'random_stock' && !limitUpStart.value) {
    // RF2-01：档位网格默认路径发 window_months（窗口＝最近 N 个自然月，服务端以数据末日为锚）；
    // 「自定义范围」档发旧 start_date/end_date（起止日期口径保留）
    if (randomTier.value === 'RANGE') {
      if (!rangeStart.value) {
        errorMessage.value = '请选择范围起始日'
        return
      }
      if (!rangeEnd.value) {
        errorMessage.value = '请选择范围结束日'
        return
      }
      if (rangeEnd.value < rangeStart.value) {
        errorMessage.value = '结束日不能早于起始日，请调整日期范围'
        return
      }
      params.start_date = rangeStart.value
      params.end_date = rangeEnd.value
    } else if (randomTier.value !== 'WINDOW_BARS') {
      // RF3-01：档位＋起始日载荷（窗口＝用户起始日起 N 个自然月；起始日输入照搬经典 preset start）
      if (!startDate.value) {
        errorMessage.value = '请选择起始日'
        return
      }
      params.window_months = TIER_MONTHS[randomTier.value]
      params.start_date = startDate.value
    }
  }
  if (randomDimension.value === 'random_time') {
    if (!selected.value) {
      errorMessage.value = '请先在搜索结果中点击选择一只股票'
      return
    }
    params.code = selected.value.code
  }
  if (limitUpStart.value && randomDimension.value === 'random_stock') {
    // 涨停起点 + random_stock：起点由事件决定，训练时长取自然月档（RANGE 已在勾选时归一为 3M）。
    if (randomTier.value === 'RANGE' || randomTier.value === 'WINDOW_BARS') {
      errorMessage.value = '涨停起点只决定起点，训练时长请选择自然月档'
      return
    }
    params.window_months = TIER_MONTHS[randomTier.value]
  }
  if (randomDimension.value !== 'random_stock') {
    // RF-04：档位网格默认路径发 window_months（经典同口径月跨度）；「自定义根数」档发旧 window_bars。
    // 涨停起点只改变起点，时长口径与普通随机模式相同。
    if (randomTier.value === 'WINDOW_BARS') {
      const window = Math.floor(Number(windowBars.value))
      if (!Number.isSafeInteger(window) || window < 20 || window > 2000) {
        errorMessage.value = '训练窗口长度需为 20–2000 的整数（默认 250）'
        return
      }
      params.window_bars = window
    } else if (randomTier.value !== 'RANGE') {
      // 类型收窄防御：RANGE 档经 onDimensionClick 归一不会出现在 time/both 维度
      params.window_months = TIER_MONTHS[randomTier.value]
    }
  }
  submitting.value = true
  try {
    const options = { enabled: recordingEnabled.value, params: { ...params } }
    const result = await createRandomTraining(params)
    if ('pending' in result) emit('pending', result.pending, options)
    else emit('created', options)
  } catch (error) {
    errorMessage.value = randomCreateErrorMessage(error)
  } finally {
    submitting.value = false
  }
}

/** 两类 422 映射为人话提示（M7-02 简报决策 3，文案 proposed_default）；其余错误原样呈现服务端 message */
function randomCreateErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'RANDOM_WINDOW_NOT_FIT') return '该股票数据不足以容纳所选窗口，请缩短窗口或换股票'
    if (error.code === 'RANDOM_STOCK_UNIVERSE_EMPTY') return '本地数据中没有满足窗口的股票，请缩短窗口或更新数据'
  }
  return displayError(error, '创建失败')
}
</script>

<template>
  <div class="launcher">
    <header class="launcher-head" :inert="showDataConfirm">
      <div class="launcher-head-row">
        <h1>创建训练</h1>
        <!-- UPD-NOTIFY-01：首页左上角更新提示（boot 自动检查发现新版；点击跳转设置「关于与更新」） -->
        <button v-if="updateNotice" type="button" class="update-notice-btn" title="查看新版本介绍并更新" @click="emit('openUpdateSettings')"><ArrowUp :size="14" aria-hidden="true" /> 新版本 v{{ updateNotice.latestVersion }} 可更新</button>
      </div>
      <p>{{ mode === 'random'
        ? '随机选股可先看候选并重新随机。只随机时间段时直接开局。训练中隐藏对应信息，结束后揭晓。'
        : '选一只股票、一个周期档和一个起始日，从起始日向前盲走训练。创建后复权方式锁定，训练中不可切换。' }}</p>
    </header>

    <!-- M7-02 模式标签：经典模式（原表单）｜随机模式（复用同一面板，按维度显隐） -->
    <div class="mode-tabs" :inert="favoriteLocked || showDataConfirm" data-guide="mode" role="tablist" aria-label="训练模式">
      <button role="tab" :aria-selected="mode === 'classic'" :class="{ selected: mode === 'classic' }" @click="setMode('classic')">经典模式</button>
      <button role="tab" :aria-selected="mode === 'random'" :class="{ selected: mode === 'random' }" @click="setMode('random')">随机模式</button>
    </div>

    <section class="launcher-form" :inert="showDataConfirm" data-tour="launcher-form" aria-label="训练配置">
      <div class="launcher-workbench" :inert="favoriteLocked">
      <section class="launcher-subject" aria-labelledby="launcher-subject-title">
        <header class="configuration-heading">
          <h2 id="launcher-subject-title">标的与时间</h2>
          <span>确定这一局的练习范围</span>
          <TrainingFavorites v-if="mode === 'classic' && !guideDates" :config="favoriteConfig"
            :disabled="defaultsState !== 'ready' || submitting || applyingFavorite || dataUpdating || selectionBusy"
            @apply="applyFavorite" />
        </header>
      <!-- 经典选股器（表单顶部原位，RANDOM-PANEL-LAYOUT 零变化）；随机模式的选股输入
           （random_time）移入下方维度条件输入槽——选维度在前、填条件在后，贴合操作顺序 -->
      <div v-if="mode === 'classic'" class="form-field wide stock-field" data-guide="stock">
        <label>股票</label>
        <div class="stock-input-row">
          <input ref="stockInput" v-model="codeText" placeholder="股票代码，如 600519" aria-label="股票代码" @input="onCodeInput" />
          <input v-model="nameText" placeholder="股票名称，如 贵州茅台（可用拼音首字母 GZMT）" aria-label="股票名称" @input="onNameInput" />
          <div v-if="suggestions.length" class="suggestions">
            <button v-for="stock in suggestions" :key="stock.code" @click="choose(stock)">
              <strong>{{ stock.code }}</strong><span>{{ stock.name }}</span><small>{{ stock.market.toUpperCase() }}</small>
            </button>
          </div>
        </div>
        <small v-if="searching" class="form-hint" role="status">正在检索股票…</small>
        <small v-if="matchHint" class="form-hint">{{ matchHint }}</small>
        <small v-if="selected" class="form-hint">已选：{{ selected.name }}（{{ selected.code }}，数据截至 {{ selected.lastDate ?? 'N/A' }}）；重新选择请清空任一框</small>
        <small v-else-if="suggestions.length" class="form-hint">请点击下方检索结果确认股票</small>
      </div>

      <!-- 随机维度三选一（仅随机模式；选项文案 proposed_default，见 M7-02 design.md §三） -->
      <div v-if="mode === 'random'" class="form-field wide">
        <label>随机维度</label>
        <div class="tier-grid" role="group" data-guide="dimension" aria-label="随机维度">
          <button v-for="item in RANDOM_DIMENSIONS" :key="item.value" :class="{ selected: randomDimension === item.value }" @click="onDimensionClick(item.value)">{{ item.label }}</button>
        </div>
        <div class="stable-hint">
          <small class="form-hint">{{ dimensionHint }}</small>
          <span v-for="item in RANDOM_DIMENSIONS" :key="item.value" class="hint-sizing" aria-hidden="true">{{ item.hint }}</span>
        </div>
        <div class="rule-choice" data-testid="random-limit-up-start">
          <label class="recording-choice"><input v-model="limitUpStart" type="checkbox" @change="onLimitUpStartChange" />涨停起点（从涨停日收盘开始）</label>
          <small class="form-hint">勾选后由服务器选一档最近 5 年的涨停事件：涨停日 E 收盘封板，从 E 收盘开始；E 的次一交易日仅校验可交易性（不停牌、非收盘封板）。训练时长仍按下方训练周期（自然月档或自定义根数）截取，E 之后可完整放下即可。</small>
        </div>
      </div>

      <!-- RANDOM-PANEL-LAYOUT（第八轮 W2）维度条件输入槽：位于随机维度组正下方，三种维度的
           条件输入在此切换（time=股票检索、stock=起始日/起止日期、both=占位说明行）。三分支同构
           （label＋36px 控件＋单行 hint）⇒ 槽高天然一致，槽外公共设置纵向位置恒定不跳变；
           经典模式不经此槽（经典表单布局原样保留）。 -->
      <div v-if="mode === 'random'" class="dimension-slot" data-testid="random-dimension-slot">
        <!-- random_time：股票检索输入对（与经典选股器共用同一状态与联动；经典副本在表单顶部，
             两处实例互斥渲染，修改输入框/提示链时需同步两份） -->
        <div v-if="randomDimension === 'random_time'" class="form-field wide stock-field" data-guide="stock">
          <label>股票</label>
          <div class="stock-input-row">
            <input ref="stockInput" v-model="codeText" placeholder="股票代码，如 600519" aria-label="股票代码" @input="onCodeInput" />
            <input v-model="nameText" placeholder="股票名称，如 贵州茅台（可用拼音首字母 GZMT）" aria-label="股票名称" @input="onNameInput" />
            <div v-if="suggestions.length" class="suggestions">
              <button v-for="stock in suggestions" :key="stock.code" @click="choose(stock)">
                <strong>{{ stock.code }}</strong><span>{{ stock.name }}</span><small>{{ stock.market.toUpperCase() }}</small>
              </button>
            </div>
          </div>
          <small v-if="searching" class="form-hint" role="status">正在检索股票…</small>
          <small v-else-if="matchHint" class="form-hint">{{ matchHint }}</small>
          <small v-else-if="selected" class="form-hint">已选：{{ selected.name }}（{{ selected.code }}，数据截至 {{ selected.lastDate ?? 'N/A' }}）；重新选择请清空任一框</small>
          <small v-else-if="suggestions.length" class="form-hint">请点击下方检索结果确认股票</small>
          <small v-else class="form-hint">输入股票代码或名称（支持拼音首字母），点击检索结果确认选择</small>
        </div>
        <!-- 涨停起点 + random_stock：股票与起点都由服务器定，不再显示起始日/自定义范围 -->
        <div v-else-if="limitUpStart && randomDimension === 'random_stock'" class="form-field">
          <label>股票与时间段</label>
          <div class="dimension-slot-empty" data-testid="random-limit-up-stock-placeholder">涨停起点由服务器选股与起点，无需选择</div>
          <small class="form-hint">服务器在最近 5 年的涨停事件中选一只非北交所、非 ST 股票，从涨停日收盘开始；训练时长由下方训练周期决定</small>
        </div>
        <!-- random_stock：起始日输入（档位档，RF3-01 同款行为）｜起止日期对（「自定义范围」档） -->
        <template v-else-if="randomDimension === 'random_stock'">
          <div v-if="showRandomStockStart" class="form-field" data-guide="dates">
            <label>起始日</label>
            <input v-model="startDate" type="date" @input="startDateTouched = true" />
            <small class="form-hint">起始日默认从最新数据日回退所选档位时长；窗口为起始日起所选档位的自然月数，股票由服务器在窗口内随机选取</small>
          </div>
          <div v-else class="form-row" data-guide="dates">
            <div class="form-field">
              <label>起始日</label>
              <input v-model="rangeStart" type="date" @input="errorMessage = ''" />
              <small class="form-hint">随机股票在此时间段内由服务器选取；起始日自动对齐到前方最近的交易日</small>
            </div>
            <div class="form-field">
              <label>结束日</label>
              <input v-model="rangeEnd" type="date" @input="errorMessage = ''" />
              <small class="form-hint">数据需覆盖到结束日；窗口内至少包含 2 个交易日</small>
            </div>
          </div>
        </template>
        <!-- random_both：无需任何输入——占位说明行（文案 proposed_default，待用户确认） -->
        <div v-else class="form-field">
          <label>股票与时间段</label>
          <div class="dimension-slot-empty" data-testid="random-both-placeholder">股票与时间段均由服务器随机，无需选择</div>
          <small class="form-hint">创建后直接开始训练，结算时揭晓随机到的标的与时间区间</small>
        </div>
      </div>

      <div v-if="mode === 'classic'" class="form-field">
        <label>训练周期</label>
        <div class="tier-grid">
          <button v-for="item in tiers" :key="item.value" :class="{ selected: tier === item.value }" @click="onTierClick(item.value)">{{ item.label }}</button>
        </div>
      </div>

      <!-- 经典起始日＋行内初始资金（preset 档）／起止日期对（自定义范围档）：原布局原样保留。
           随机模式的维度条件输入已移入上方维度条件槽、初始资金走下方独立行，不再共用本行
           （RANDOM-PANEL-LAYOUT：经典模式布局零变化） -->
      <div v-if="mode === 'classic'" class="form-row" data-guide="dates">
        <div class="form-field">
          <label>起始日</label>
          <input v-if="tier !== 'RANGE'" v-model="startDate" type="date" @input="startDateTouched = true" />
          <input v-else v-model="rangeStart" type="date" @input="onRangeInputChanged()" />
          <small v-if="tier !== 'RANGE'" class="form-hint">选择周期后自动从最新数据日回退对应时长；手动修改保留到下次切换周期。起始日之前最多 840 根 K 线同屏显示</small>
          <small v-else class="form-hint">自定义起始日；默认从最新数据日回退 3 个自然月（月末自动对齐）</small>
        </div>
        <div v-if="tier !== 'RANGE'" class="form-field">
          <label>初始资金</label>
          <input v-model.number="initialCash" type="number" min="10000" step="10000" @input="initialCashDirty = true" />
        </div>
        <div v-else class="form-field">
          <label>结束日</label>
          <input v-model="rangeEnd" type="date" @input="onRangeInputChanged()" />
          <small class="form-hint">包含起止日期之间可用的交易日；不能选择未来日期</small>
        </div>
      </div>

      <!-- RF-04/RF2-01 随机训练周期（三种随机维度）：复用经典五档网格（同文案同月数口径）；
           random_time/random_both 加自定义根数档，random_stock 加自定义范围档（起止日期旧口径） -->
      <div v-if="showRandomPeriod" class="form-field">
        <label>训练周期</label>
        <div class="tier-grid">
          <button v-for="item in activeRandomPeriodOptions" :key="item.value" :class="{ selected: randomTier === item.value }" @click="onRandomTierClick(item.value)">{{ item.label }}</button>
        </div>
        <div class="stable-hint">
          <small class="form-hint">{{ randomPeriodHint }}</small>
          <span v-for="hint in randomPeriodHints" :key="hint" class="hint-sizing" aria-hidden="true">{{ hint }}</span>
        </div>
      </div>

      <!-- 训练窗口长度（仅随机「自定义根数」档；默认 250，范围 20–2000） -->
      <div v-if="showWindowBars" class="form-field">
        <label>训练窗口长度（交易日）</label>
        <input v-model.number="windowBars" type="number" min="20" max="2000" step="10" aria-label="训练窗口长度（交易日）" />
        <small class="form-hint">默认 250，范围 20–2000；需保证所选股票（或本地数据）历史足够长</small>
      </div>

      <!-- 初始资金独立行：随机模式恒独立（不再与起始日拼行换列）；经典仅「自定义范围」档走本行
           （经典 preset 档仍为上方行内初始资金，原布局保留）——RANDOM-PANEL-LAYOUT -->
      <div v-if="!classicPresetStart" class="form-field">
        <label>初始资金</label>
        <input v-model.number="initialCash" type="number" min="10000" step="10000" @input="initialCashDirty = true" />
      </div>

      <div v-if="mode === 'classic' && tier === 'RANGE'" class="form-field wide">
        <div v-if="clampNotice" class="form-hint clamp-notice">{{ clampNotice }}</div>
        <div v-if="rangePreview" class="form-hint">
          <strong>范围校验</strong>：请求 {{ rangePreview.request.startDate }} ~ {{ rangePreview.request.endDate }}；
          实际 {{ rangePreview.preview.startDate }} ~ {{ rangePreview.preview.endDate }}，共 {{ rangePreview.preview.barCount }} 根日线
          <span v-if="rangePreview.preview.notes.length">；{{ rangePreview.preview.notes.join('；') }}</span>
        </div>
        <div v-else-if="previewing" class="form-hint">范围校验生成中…</div>
      </div>

      </section>
      <section class="launcher-rules" aria-labelledby="launcher-rules-title">
        <header class="configuration-heading">
          <h2 id="launcher-rules-title">本局规则</h2>
          <span>创建后按以下设置训练</span>
        </header>
      <!-- 经典双盲遮蔽已从 V1 移除（股票由用户手动选定，隐藏名称无意义）；
           随机隐藏已由 M7 随机模式承接（服务端 API 级隐藏，见 POST /api/trainings/random） -->
      <div class="form-field">
        <label>复权方式（创建后锁定）</label>
        <div class="tier-grid">
          <button :class="{ selected: adjustMode === 'forward' }" @click="markAdjustMode('forward')">前复权</button>
          <button :class="{ selected: adjustMode === 'raw' }" @click="markAdjustMode('raw')">不复权</button>
        </div>
      </div>

      <div class="form-field">
        <label>训练时钟</label>
        <div class="tier-grid">
          <button :class="{ selected: clockMode === 'close_only' }" @click="clockMode = 'close_only'">仅收盘</button>
          <button :class="{ selected: clockMode === 'open_close' }" @click="clockMode = 'open_close'">开盘 + 收盘</button>
        </div>
        <small class="form-hint">开盘 + 收盘会把每个交易日拆成两个阶段；阶段和成交价在创建后锁定。</small>
      </div>
      <div class="rule-choice">
        <label class="recording-choice"><input v-model="ordersEnabled" type="checkbox" />启用条件单</label>
        <small class="form-hint rule-choice-hint" :class="{ 'is-placeholder': !ordersEnabled }" :aria-hidden="!ordersEnabled">本局最多一个待触发条件单，支持限价/止损，按日线 OHLC 近似撮合。</small>
      </div>
      <div class="rule-choice">
        <label class="recording-choice"><input v-model="recordingEnabled" type="checkbox" aria-label="记录操作" />记录操作</label>
        <small class="form-hint">建议保持开启，方便复盘、分享操作和排查问题。记录保存在本机浏览器，可随时暂停。</small>
      </div>
      </section>
      </div>
      <footer class="launcher-submit-region">
      <div class="launcher-submit-feedback" aria-live="polite">
      <p v-if="customNotice" class="form-hint" role="status">{{ customNotice }}</p>
      <p v-if="defaultsState === 'error'" class="error-text" role="alert">
        {{ defaultsError || '无法读取训练默认设置' }}
        <button class="ghost-button" @click="retryDefaults">重试读取</button>
      </p>
      <p v-if="defaultsState === 'loading'" class="form-hint">正在读取训练默认设置…</p>
      <p v-if="errorMessage" class="error-text" role="alert">{{ errorMessage }}</p>
      <p v-if="applyingFavorite && !submitting" class="form-hint" role="status">正在核对收藏的股票和日期…</p>
      <p v-if="!applyingFavorite && !customNotice && defaultsState === 'ready' && !errorMessage" class="form-hint">确认配置后开始。训练进度会保留在本机。</p>
      </div>
      <button ref="startButton" class="submit-button" data-tour="launcher-start" :disabled="favoriteLocked || submitting || selectionBusy || !!guideDateStep || defaultsState !== 'ready'" :title="selectionBusy ? '正在核对所选股票的最新日期' : defaultsState !== 'ready' ? '训练默认设置读取完成后可开始训练' : ''" @click="submit">{{ submitting ? '创建中…' : '开始训练' }}</button>
      </footer>
    </section>

    <!-- 建议先更新日线数据：复用结算面板的模态风格（settle-mask/settle-panel） -->
    <div v-if="showDataConfirm" class="settle-mask" role="dialog" aria-modal="true" aria-label="建议先更新日线数据" @click.self="showDataConfirm = false">
      <div class="settle-panel data-confirm-panel">
        <h2>建议先更新日线数据</h2>
        <p class="data-confirm-text">
          <template v-if="!dataStatus?.sourceMaxDate">尚未完成首次数据扫描，暂无法确认本地日线是否最新。建议先执行一次“更新日线”再开始训练，避免用缺失的最近行情练习。</template>
          <template v-else-if="dataStatus.freshness?.state === 'unknown'">本地日线数据截止 <strong>{{ dataCutoff }}</strong>，最新交易日待确认。建议先重新读取本地日线再开始训练，避免用缺失的最近行情练习。</template>
          <template v-else>本地日线数据截止 <strong>{{ dataCutoff }}</strong>，可能落后于最新交易日。建议先更新数据再开始训练，避免用缺失的最近行情练习。</template>
        </p>
        <div class="data-confirm-actions">
          <button class="primary-action" @click="confirmUpdateFirst">先更新数据</button>
          <button class="ghost-button" @click="confirmStartAnyway">仍要开始训练</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.launcher { width: 100%; max-width: 1440px; height: calc(100dvh - var(--topbar-h)); margin: 0 auto; padding: 30px 32px 24px; display: flex; flex-direction: column; min-height: 0; }
.launcher-head { flex: 0 0 auto; }
.launcher-head h1 { font-size: 25px; line-height: 1.35; letter-spacing: -.4px; }
.launcher-head p { margin-bottom: 20px; max-width: 880px; font-size: var(--font-size-md); line-height: 1.65; color: var(--text-secondary); }
.launcher-form { flex: 1; min-height: 0; padding: 0; gap: 0; grid-template-rows: minmax(0, 1fr) auto; border-radius: var(--radius-lg); overflow: hidden; }
.launcher-workbench { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(280px, 1fr); min-height: 0; }
.launcher-subject, .launcher-rules { display: flex; flex-direction: column; align-items: stretch; gap: 22px; min-width: 0; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; padding: 24px 26px; }
.launcher-rules { border-left: 1px solid var(--surface-border); background: var(--surface-background); }
.configuration-heading { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px 12px; padding-bottom: 15px; border-bottom: 1px solid var(--surface-border); }
.configuration-heading h2 { margin: 0; font-size: var(--font-size-lg); font-weight: var(--font-weight-semibold); }
.configuration-heading span { color: var(--text-muted); font-size: var(--font-size-xs); }
.launcher-form .form-field { gap: 8px; flex: 0 0 auto; }
.launcher-form .form-field label { color: var(--text-secondary); font-weight: var(--font-weight-medium); }
.launcher-form .form-field input { width: 100%; min-width: 0; }
.launcher-form .form-hint { line-height: 1.6; color: var(--text-muted); }
.stable-hint { display: grid; }
.stable-hint > * { grid-area: 1 / 1; font-size: var(--font-size-xs); line-height: 1.6; }
.stable-hint .hint-sizing { visibility: hidden; pointer-events: none; }
.launcher-form .form-row { align-items: start; gap: 18px; }
.launcher-form .tier-grid { gap: 6px; }
.launcher-form .tier-grid button { padding: 8px 12px; }
.launcher-form .stock-input-row { grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); }
.launcher-form .stock-field { min-height: 91px; }
.launcher-form .stock-field > .form-hint { margin: 0; }
.dimension-slot { min-height: 118px; flex: 0 0 118px; }
.dimension-slot .form-hint { display: block; }
.dimension-slot .stock-field { min-height: 0; }
.rule-choice { display: grid; gap: 8px; }
.rule-choice .recording-choice { display: flex; align-items: center; gap: 8px; margin: 0; font-size: var(--font-size-md); color: var(--text-primary); }
.rule-choice input { margin: 0; accent-color: var(--color-accent-fill); }
.launcher-form .form-field .rule-choice input[type="checkbox"] { width: 16px; height: 16px; flex: 0 0 auto; }
.rule-choice .form-hint { padding-left: 21px; }
.rule-choice-hint.is-placeholder { visibility: hidden; }
.launcher-submit-region { display: flex; align-items: center; justify-content: space-between; gap: 24px; border-top: 1px solid var(--surface-border); padding: 16px 26px; background: var(--surface-card); }
.launcher-submit-feedback { flex: 1; min-width: 0; max-height: 52px; overflow-y: auto; }
.launcher-submit-feedback p { margin: 0; line-height: 1.5; }
.launcher-submit-region .submit-button { flex: 0 0 210px; width: auto; margin: 0; height: 42px; border-radius: var(--radius-sm); }
.launcher-form button, .mode-tabs button { transition: background-color var(--motion-ui-fast, 120ms) var(--motion-ui-ease, ease), border-color var(--motion-ui-fast, 120ms) var(--motion-ui-ease, ease), color var(--motion-ui-fast, 120ms) var(--motion-ui-ease, ease); }
@media (max-width: 1180px), (max-height: 780px) {
  .launcher { padding: 20px 24px 16px; }
  .launcher-head h1 { font-size: 22px; }
  .launcher-head p { margin-bottom: 12px; }
  .launcher-subject, .launcher-rules { padding: 18px; gap: 18px; }
  .launcher-submit-region { padding: 12px 18px; }
  .launcher-form .tier-grid button { padding: 7px 9px; }
}
@media (max-width: 900px) {
  .launcher { height: auto; min-height: calc(100dvh - var(--topbar-h)); }
  .launcher-workbench { grid-template-columns: minmax(0, 1fr); }
  .launcher-subject, .launcher-rules { overflow: visible; }
  .launcher-rules { border-left: 0; border-top: 1px solid var(--surface-border); }
  .launcher-submit-region { position: sticky; bottom: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .launcher-form button, .mode-tabs button { transition: none; }
}
/* UPD-NOTIFY-01 首页左上角更新提示按钮：对齐顶栏 data-update-btn 胶囊风格（attention
   琥珀色实底，与既有「更新日线」醒目口径同色系；双主题同值，沿用 attention 先例） */
.launcher-head-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.update-notice-btn { height: 24px; padding: 0 12px; border-radius: 12px; border: 1px solid #b45309; background: #b45309; color: #ffffff; font-size: var(--font-size-sm); font-weight: 600; white-space: nowrap; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
.update-notice-btn:hover { filter: brightness(1.08); }
.update-notice-btn:focus-visible { outline: 2px solid #b45309; outline-offset: 2px; }
/* M7-02 模式标签：沿用训练页 timeframe-tabs 的下划线风格（双主题）。
   UIUX-B2：选中/焦点/暗色颜色并入全局下划线 tab 规则（styles.css 分组选择器），此处仅保留尺寸与容器线 */
.mode-tabs { display: flex; gap: 4px; margin-bottom: 10px; border-bottom: 1px solid var(--surface-border, #dfe5eb); }
.mode-tabs button { padding: 7px 16px; font-size: var(--font-size-lg); cursor: pointer; }
/* RANDOM-PANEL-LAYOUT 维度条件槽 random_both 占位说明行：与 .form-field input 同高（36px）同
   padding，使三分支槽高天然一致；虚线边框传达「此处无需输入」（dashed 先例＝.indicator-toggle.off）。
   颜色全部取既有语义 token（暗色随 token 层翻转），不新增自定义颜色字面量 */
.dimension-slot-empty {
  height: 36px;
  display: flex;
  align-items: center;
  padding: 0 12px;
  border: 1px dashed var(--surface-border, #d5dde7);
  border-radius: var(--radius-sm, 4px);
  color: var(--text-muted, #94a2b2);
  font-size: var(--font-size-sm);
  background: transparent;
}
</style>
