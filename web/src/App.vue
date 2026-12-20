<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch, watchEffect } from 'vue'
import { getActiveConfirm, subscribeConfirm, type ConfirmRequest } from './confirm'
import {
  applySetupChoice, cancelLifecycleExit, confirmLifecycleExit, createLifecycleSession, fetchActiveTraining,
  releaseLifecycleSession,
  fetchEnv, fetchLifecycleStatus, fetchRestartStatus, heartbeatLifecycle,
  inspectSetupRoot, requestLifecycleExit, saveSetupChoice, selectSetupDirectory,
} from './api'
import type { LifecyclePendingExit, LifecycleRegistrationIdentity, LifecycleSessionView, RandomCandidate, TrainingSnapshot } from './api'
import { applyThemeClass, theme, toggleTheme } from './theme'
import { detectUpdateChannel, versionLabel } from './updateFlow'
import { entriesUpTo, readSeenVersion, shouldAutoShowWhatsNew, visiblePending, writeSeenVersion, type WhatsNewEntry } from './whatsNew'
import { WHATS_NEW_ENTRIES } from './whats-new'
import { resolveLifecycleWindowIdentity, writeStoredLifecycleWindowKey, type LifecycleWindowIdentity } from './lifecycleIdentity'
import { cancelDataWatchers, checkDataStatus, dataSourceRevision, scanConnectedDirectory, dataRefreshError, dataStatus, dataUpdating, onDataActive, refreshDataNow, startStatusTicker, stopStatusTicker } from './dataStatus'
import { attentionHint } from './dataSourcePresentation'
import { closeTrainingSettings, openTrainingSettings, trainingSettingsOpen } from './settingsPanel'
import {
  FORMULA_STUDIO_TRAINING_LOCK_NOTICE, closeFormulaStudio, dismissFormulaStudio, dismissFormulaStudioNotice, formulaStudioInitialId, formulaStudioLocked,
  formulaStudioNotice, formulaStudioOpen, openFormulaStudio, setFormulaStudioLocked,
} from './formulaStudioPanel'
// MIG-INLINE-01 内置迁移向导开关（首启询问/设置页入口共用）
const migrationWizardOpen = ref(false)
function closeMigrationWizard(): void { migrationWizardOpen.value = false; tryStartOnboarding() }
function onMigrationCompleted(): void {
  migrationWizardOpen.value = false
  onboardingMigrationCompleted.value = true
  onboardingSeen.value = true
  writeOnboardingSeen(onboardingStorage())
  onboardingDecisionReady.value = true
  void checkDataStatus({ force: true })
}
import type { DesktopUpdatesApi } from './updateFlow'
import { ArrowUpCircle, ChartCandlestick, FolderHeart, Moon, Power, Settings, Sigma, Sun, Trophy, Video } from 'lucide-vue-next'
import { showToast } from './toast'
import type { Favorite } from './trainingFavorites'
import Launcher from './views/Launcher.vue'
import Training from './views/Training.vue'
import PendingTraining from './views/PendingTraining.vue'
import SessionReplay from './views/SessionReplay.vue'
import History from './views/History.vue'
import Rankings from './views/Rankings.vue'
import TrainingSettings from './components/TrainingSettings.vue'
import TipJar from './components/TipJar.vue'
import UpdateProgressStrip from './components/UpdateProgressStrip.vue'
import UpdateContentDialog from './components/UpdateContentDialog.vue'
import { appCompanionEnabled, appKittenMotion, currentPet, petChoice, runTdxApplyFlow } from './appSettings'
import CompanionPicker from './components/CompanionPicker.vue'
import { canInvite, createPetVoice } from './companion/pets'
import { GREETING_DELAY_MS, GREETING_SHOW_MS, QUOTE_SHOW_MS, startupGreeting, trainingLineDue, type CompanionBubble } from './companion'
import { companionSampleSignature, nextTradeCursor } from './companion/sample'
import { canPresentCompanion, COMPANION_SCENES, scoreCompanion, selectRecentTrade, type CompanionSceneId } from './companion/scoring'
import FormulaStudio from './components/FormulaStudio.vue'
import MigrationInlineWizard from './components/MigrationInlineWizard.vue'
import WhatsNewDialog from './components/WhatsNewDialog.vue'
import UsageHelpDialog from './components/UsageHelpDialog.vue'
import OnboardingTour from './components/OnboardingTour.vue'
import { defersWhatsNew, isOnboardingEligible, isVeteranUser, readOnboardingSeen, resolveFirstStepIndex, trainingKeyOf, writeOnboardingSeen, writeTourProgress, writeTrainingHints, type StorageLike } from './onboarding/onboardingState'
import { tourMotion } from './onboarding/tourMotion'
import RecordingLibrary from './components/RecordingLibrary.vue'
import { configureRecordingNamespace, listRecordingLibrary, importRecording as saveImportedRecording, loadLibraryRecording, removeLibraryRecordings, clearRecordingSource } from './recording/recordingRepository'
import type { RecordingLibraryItem, RecordingRemovalResult, RecordingSource } from './recording/recordingRepository'
import { readRecordingFile } from './recording/recordingFile'
import type { CompactRecordingFile } from './recording/compactTypes'

type View = 'loading' | 'launcher' | 'pending' | 'training' | 'library' | 'replay' | 'history' | 'rankings'
const view = ref<View>('loading')
type CreationOptions = { enabled: boolean; params: Record<string, unknown> }
const pendingStart = ref<{ candidate: RandomCandidate; options: CreationOptions } | null>(null)

function onPending(candidate: RandomCandidate, options: CreationOptions): void {
  if (view.value !== 'launcher') return
  navigationVersion++
  pendingStart.value = { candidate, options }
  view.value = 'pending'
}

function onConfirmed(): void {
  if (view.value === 'pending' && pendingStart.value) void onCreated(pendingStart.value.options)
}
function onboardingStorage(): StorageLike | null { try { return window.localStorage } catch { return null } }
const onboardingSeen = ref(readOnboardingSeen(onboardingStorage()))
const onboardingStep = ref<1 | 2 | null>(null)
// 引导页面不等于实操进度；只有真实开局才交接训练提示。
const guideChapter = ref<'training' | 'formula'>('training')
const guideStudio = ref<InstanceType<typeof FormulaStudio> | null>(null)
const guideAdvance = ref(false)
// Only a draft parked by chapter switching survives tour exit, never normal studio closes.
const parkedGuideDraft = ref(false)
// Release only after Vue reactivates the parked instance, not before KeepAlive looks it up.
watch(formulaStudioOpen, visible => { if (visible) parkedGuideDraft.value = false }, { flush: 'post' })
const introductionPage = ref<number | null>(null)
const launcher = ref<InstanceType<typeof Launcher> | null>(null)
const onboardingHistoryTotal = ref<number | null>(null)
const onboardingHistoryChecked = ref(false)
const onboardingRecordingsLoaded = ref(false)
const onboardingRecordingCount = ref<number | null>(null)
const onboardingMigrationCompleted = ref(false)
const onboardingReplayIndex = ref<number | null>(null)
const onboardingLauncherReady = ref(false)
const onboardingDecisionReady = ref(false)
const onboardingIdentityReady = ref(false)
const onboardingConfirm = ref<ConfirmRequest | null>(getActiveConfirm())
let onboardingFocusListener: (() => void) | null = null
let onboardingConfirmUnsubscribe: (() => void) | null = null
const trainingRef = ref<InstanceType<typeof Training> | null>(null)
const libraryBusy = ref(false)
const snapshot = ref<TrainingSnapshot | null>(null)

const companion = ref<CompanionBubble | null>(null)
const tipDialogOpen = ref(false), tipInteractionBusy = ref(false)
const companionEnabled = computed(() => !!currentPet.value && appCompanionEnabled.value)
const voice = computed(() => currentPet.value && createPetVoice(currentPet.value))
const sample = computed(() => view.value === 'training' ? trainingRef.value?.companionSample : undefined)
const sampleSignature = computed(() => companionSampleSignature(sample.value ?? null))
let greetingTimer: number | undefined, bubbleTimer: number | undefined, bubbleId = 0
let quoteSession: number | string | undefined, lastSampleSignature: string | null = null
let lastTradeSeq: number | null = null, lastAccountShares: number | null = null
let lastChatAt = -Infinity, quietAdvances = 0
let lastAt = -Infinity, lastScene: CompanionSceneId | null = null, lastSceneAt = -Infinity, shown = 0
function dismissCompanion(): void {
  window.clearTimeout(greetingTimer); window.clearTimeout(bubbleTimer)
  greetingTimer = bubbleTimer = undefined
  companion.value = null
}
function showCompanion(kind: CompanionBubble['kind'], text: string, duration: number, expression: CompanionBubble['expression'] = 'neutral'): void {
  dismissCompanion()
  companion.value = { kind, text, id: ++bubbleId, expression }
  bubbleTimer = window.setTimeout(dismissCompanion, duration)
}
function onCompanionAdvance(): void {
  if (!voice.value || !companionEnabled.value || companionDialogOpen.value || tipInteractionBusy.value || document.hidden) return
  if (companion.value && companion.value.kind !== 'greeting' && companion.value.kind !== 'training') return
  const now = performance.now()
  if (!trainingLineDue(now, Math.max(lastChatAt, lastAt), ++quietAdvances)) return
  lastChatAt = now; quietAdvances = 0
  showCompanion('training', voice.value('training'), 4800, 'calm')
}
function strokeCompanion(active: boolean): void {
  if (!active) {
    if (companion.value?.kind === 'stroke') dismissCompanion()
  } else if (!companionDialogOpen.value && companionEnabled.value && voice.value) {
    showCompanion('stroke', voice.value('stroke'), 2450, 'happy')
  }
}
function patCompanion() {
  if (!companionDialogOpen.value && companionEnabled.value && voice.value) {
    showCompanion('pat', voice.value('pat'), 3950, 'happy')
  }
}
onMounted(() => {
  if (companionEnabled.value) greetingTimer = window.setTimeout(() => {
    if (companionEnabled.value && voice.value && !companionDialogOpen.value && !tipInteractionBusy.value) {
      showCompanion('greeting', startupGreeting(new Date().getHours(), [voice.value('greeting')], () => 0), GREETING_SHOW_MS,
        Math.random() < .5 ? 'neutral' : 'happy')
    }
  }, GREETING_DELAY_MS)
})
onUnmounted(dismissCompanion)
watch([currentPet, appCompanionEnabled], dismissCompanion, { flush: 'sync' })
watch(view, (current, previous) => {
  // Keep the startup greeting through the initial loading-to-launcher transition.
  if (previous === 'pending') pendingStart.value = null
  if (previous === 'loading') return
  if (current !== 'training') dismissCompanion()
})
watch([sampleSignature, companionEnabled], ([signature, enabled]) => {
  if (!signature) return
  const value = sample.value
  if (!value) return
  const changed = signature !== lastSampleSignature
  const newSession = value.id !== quoteSession
  if (newSession) {
    lastChatAt = -Infinity; quietAdvances = 0
    quoteSession = value.id; lastAt = -Infinity; lastScene = null; lastSceneAt = -Infinity; shown = 0
    lastTradeSeq = nextTradeCursor(value.trades)
    lastAccountShares = value.account?.shares ?? null
    lastSampleSignature = signature
    // 首次挂载在训局时也保留启动问候；换局只撤掉上一局的互动和训练语录。
    if (companion.value && companion.value.kind !== 'greeting') dismissCompanion()
    return
  }
  if (!changed) { if (!enabled) dismissCompanion(); return }
  const now = performance.now()
  const recentTrade = selectRecentTrade(value.trades, lastTradeSeq, lastAccountShares, now)
  lastSampleSignature = signature
  lastTradeSeq = nextTradeCursor(value.trades)
  lastAccountShares = value.account?.shares ?? null
  if (!enabled) { dismissCompanion(); return }
  if (!value.running) {
    dismissCompanion()
    return
  }
  const result = scoreCompanion({ ...value, recentTrade, now })
  if (!canPresentCompanion(result, { enabled, trainingRunning: value.running, dialogOpen: companionDialogOpen.value,
    hovering: tipInteractionBusy.value || companion.value?.kind === 'pat', now, lastAt, lastScene, lastSceneAt, shown })) return
  const scene = COMPANION_SCENES.find(item => item.id === result.hitScene)!
  const text = voice.value?.(scene.id)
  if (!text) return
  lastAt = now; quietAdvances = 0; lastScene = scene.id; lastSceneAt = now; shown++
  // 保留默认不限次数；测试/未来产品配置可传显式 maxPerSession。
  showCompanion('companion', text, QUOTE_SHOW_MS, scene.expression)
}, { flush: 'post' })
const env = ref<Awaited<ReturnType<typeof fetchEnv>> | null>(null)
const envError = ref('')
const recordingOptions = ref<{ enabled: boolean; params?: Record<string, unknown> }>({ enabled: true })
const replay = shallowRef<CompactRecordingFile | null>(null)
// REC-HIST-LINK：从历史行打开的回放关闭时回历史而非录像库；historyReplayError 把
// openRecording 的失败信息带回历史页呈现（历史视图没有录像库的错误区域）。
const replayReturnView = ref<'library' | 'history'>('library')
const historyReplayError = ref('')
const recentRecordings = ref<RecordingLibraryItem[]>([])
const recordingError = ref('')
/** 结束训练时的非阻断保存提示（P0-2）：页面已回到首页，仍要如实交代一次 */
const trainingEndNotice = ref('')
/** 打不开的那份录像（P1-2）：录像库据此提供「修复后导出」 */
const recordingRepairItem = shallowRef<RecordingLibraryItem | null>(null)
const recordingBusy = ref(false)
const recordingNamespaceReady = ref(false)
let recordingLoadVersion = 0
// Startup refresh is asynchronous. A user can navigate before it finishes;
// keep the late response from overwriting that explicit navigation.
let navigationVersion = 0
const activeTrainingKey = computed(() => snapshot.value?.training.status === 'running'
  ? `${snapshot.value.training.id}.${snapshot.value.training.createdAt}` : null)
const activeRecordingIds = computed(() => recentRecordings.value
  .filter(item => item.source === 'local' && item.trainingKey === activeTrainingKey.value)
  .map(item => item.sessionId))
async function loadRecordings(): Promise<void> {
  const version = ++recordingLoadVersion
  try {
    if (!recordingNamespaceReady.value) {
      await reloadEnv()
      if (!recordingNamespaceReady.value) {
        if (!onboardingRecordingsLoaded.value) { onboardingRecordingCount.value = 0; onboardingRecordingsLoaded.value = true }
        return
      }
    }
    const items = await listRecordingLibrary()
    if (version === recordingLoadVersion) {
      recentRecordings.value = items
      recordingError.value = ''
      if (!onboardingRecordingsLoaded.value) { onboardingRecordingCount.value = items.length; onboardingRecordingsLoaded.value = true }
    }
  }
  catch (error) {
    if (version === recordingLoadVersion) {
      recordingError.value = error instanceof Error ? error.message : '无法读取录像库'
      if (!onboardingRecordingsLoaded.value) { onboardingRecordingCount.value = 0; onboardingRecordingsLoaded.value = true }
    }
  }
}
watch(view, value => {
  if (recordingNamespaceReady.value && (value === 'launcher' || value === 'library')) void loadRecordings()
})
watch(recordingNamespaceReady, ready => {
  if (ready && (view.value === 'launcher' || view.value === 'library')) void loadRecordings()
})
async function showLibrary(): Promise<void> {
  if (libraryBusy.value) return
  const previousView = view.value
  navigationVersion++
  libraryBusy.value = true
  // Commit navigation immediately when Training is not mounted. This keeps
  // the library responsive during startup/IndexedDB migration.
  if (previousView !== 'training') view.value = 'library'
  try {
    if (!recordingNamespaceReady.value) {
      await reloadEnv()
      if (!recordingNamespaceReady.value) {
        if (!onboardingRecordingsLoaded.value) { onboardingRecordingCount.value = 0; onboardingRecordingsLoaded.value = true }
        return
      }
    }
    // The view watcher may have attempted the list before reloadEnv finished;
    // retry after namespace installation so the first library view is useful.
    await loadRecordings()
    // Keep Training mounted until its pending drawing/recording writes are
    // flushed. Setting the view before this check would unmount it and make
    // prepareForLibrary unavailable.
    if (previousView === 'training') {
      if (!await trainingRef.value?.prepareForLibrary()) return
    }
    replay.value = null
    view.value = 'library'
  } finally { libraryBusy.value = false }
}
// 历史训练（M4-HISTORY-01）：与录像库同一条离开协议（prepareForLibrary 先落盘画线与录制），
// 不新增停录或卸载当前 Training 的旁路；运行中进入历史由服务端 409 守卫并给出说明。
const historyDetails = ref(false)
const launchRequest = shallowRef<{item: Favorite; start: boolean}>()
watch(view, next => { if (next !== 'launcher') launchRequest.value = undefined }, { flush: 'sync' })
async function loadSavedStart(item: Favorite, start: boolean) {
  if (view.value !== 'history') return
  const version = ++navigationVersion
  try {
    const current = await fetchActiveTraining()
    if (version !== navigationVersion || view.value !== 'history') return
    // Settlement pins the old chart in ?training=. Leave that link intact
    // for read-only review, but never let it override an explicit new start.
    const url = new URL(location.href)
    if (url.searchParams.has('training')) {
      url.searchParams.delete('training')
      history.replaceState(history.state, '', url)
    }
    if (current.training) { await returnToTraining(); return }
    snapshot.value = null
    launchRequest.value = { item, start }
    view.value = 'launcher'
  } catch { if (version === navigationVersion) showToast('暂时无法核对当前训练，请稍后重试') }
}
async function showHistory(details = false): Promise<void> {
  navigationVersion++
  if (view.value === 'training') {
    if (!await trainingRef.value?.prepareForLibrary()) return
  }
  historyReplayError.value = ''
  historyDetails.value = details
  view.value = 'history'
}
// 历史排行（旧称五档排行，M4-01）：同一条离开协议；运行中训练存在时由服务端 409 守卫并说明。
async function showRankings(): Promise<void> {
  navigationVersion++
  if (view.value === 'training') {
    if (!await trainingRef.value?.prepareForLibrary()) return
  }
  view.value = 'rankings'
}
async function returnToTraining(): Promise<void> {
  if (view.value === 'training') return
  navigationVersion++
  replay.value = null
  view.value = 'loading'
  await refresh()
}
async function onCreated(options: CreationOptions): Promise<void> {
  const onboardingHandoff = onboardingStep.value === 2
  guideAdvance.value = onboardingHandoff && introductionPage.value === 2
  onboardingReplayIndex.value = null
  trainingEndNotice.value = ''
  recordingOptions.value = options
  if (onboardingHandoff) {
    writeOnboardingSeen(onboardingStorage())
    onboardingSeen.value = true
    writeTrainingHints(onboardingStorage(), 'pending')
    introductionPage.value = null
    onboardingStep.value = null
    onboardingDecisionReady.value = true
    autoWhatsNewConsidered.value = true
  }
  await refresh()
  if (onboardingHandoff && snapshot.value?.training.status === 'running') {
    const trainingKey = trainingKeyOf(snapshot.value.training)
    writeTourProgress(onboardingStorage(), { trainingKey, done: ['tdx-connect', 'launcher-form'], skipped: false })
  }
  if (recordingNamespaceReady.value) await loadRecordings()
}
async function importRecording(file: File): Promise<void> {
  if (recordingBusy.value) return
  recordingBusy.value = true
  recordingError.value = ''
  try {
    // The library shell can render before the initial env request completes;
    // finish namespace setup before accepting an import from that first view.
    if (!recordingNamespaceReady.value) {
      await reloadEnv()
      if (!recordingNamespaceReady.value) throw new Error('录像库尚未完成初始化，请稍后重试')
    }
    const item = await saveImportedRecording(await readRecordingFile(file), file.name)
    recentRecordings.value = [item, ...recentRecordings.value.filter(row => row.sessionId !== item.sessionId)]
    await openRecording(item.sessionId, item)
  } catch (error) { recordingError.value = error instanceof Error ? error.message : '无法导入录制文件' }
  finally { recordingBusy.value = false }
}
async function openRecording(id: string, knownItem?: RecordingLibraryItem): Promise<void> {
  const version = ++navigationVersion
  const source = view.value
  recordingError.value = ''
  recordingRepairItem.value = null
  try {
    const item = knownItem ?? recentRecordings.value.find(row => row.sessionId === id)
    if (!item) throw new Error('找不到这份录像')
    const file = await loadLibraryRecording(item)
    if (version !== navigationVersion || view.value !== source) return
    if (!file) throw new Error('找不到这份录像')
    replay.value = file
    if (source === 'history') replayReturnView.value = 'history'
    else replayReturnView.value = 'library'
    view.value = 'replay'
  } catch (error) {
    if (version !== navigationVersion || view.value !== source) return
    recordingError.value = error instanceof Error ? error.message : '无法打开录制'
    // V14-ABANDON-FIX-01（P1-2）：校验拒绝的录像不再只能干瞪眼——记下目标供录像库修复后导出。
    recordingRepairItem.value = knownItem ?? recentRecordings.value.find(row => row.sessionId === id) ?? null
  }
}
/** 修复后导出完成：清掉打开失败的提示，重新读一遍列表（库内原件未被改写） */
function onRecordingRepaired(): void {
  recordingError.value = ''
  recordingRepairItem.value = null
  void loadRecordings()
}
// REC-HIST-LINK：历史行的「播放录像」入口——复用 openRecording（直传已知条目不重查），
// 关闭回放时返回历史页；打开失败经 historyReplayError 在历史页内呈现。
async function replayRecordingFromHistory(item: RecordingLibraryItem): Promise<void> {
  const version = navigationVersion + 1
  historyReplayError.value = ''
  await openRecording(item.sessionId, item)
  if (version === navigationVersion && view.value === 'history') historyReplayError.value = recordingError.value || '无法打开本局录像'
}
function closeReplay(): void {
  view.value = replayReturnView.value
  replay.value = null
  replayReturnView.value = 'library'
}
async function removeRecordings(action: () => Promise<RecordingRemovalResult>): Promise<void> {
  if (recordingBusy.value) return
  recordingBusy.value = true
  recordingError.value = ''
  try {
    const result = await action()
    await loadRecordings()
    if (result.failed.length) recordingError.value = [...new Set(result.failed.map(failure => failure.reason))].join('；')
  } catch (error) { recordingError.value = error instanceof Error ? error.message : '无法删除录像' }
  finally { recordingBusy.value = false }
}
async function removeRecording(id: string): Promise<void> {
  const item = recentRecordings.value.find(row => row.sessionId === id)
  if (item) await removeRecordings(() => removeLibraryRecordings([item], activeTrainingKey.value))
}
async function clearRecordings(source: RecordingSource): Promise<void> {
  await removeRecordings(() => clearRecordingSource(source, activeTrainingKey.value))
}

watchEffect(() => applyThemeClass())

async function refresh(options: { preserveNavigation?: boolean } = {}): Promise<void> {
  const requestedNavigationVersion = navigationVersion
  if (!recordingNamespaceReady.value) {
    await reloadEnv()
    if (!recordingNamespaceReady.value) return
  }
  try {
    const requested = new URL(location.href).searchParams.get('training')
    const result = requested && /^[1-9]\d*$/.test(requested)
      ? await fetch(`/api/trainings/${requested}`).then(async response => { if (!response.ok) throw new Error('训练不存在'); return await response.json() as TrainingSnapshot })
      : await fetchActiveTraining()
    if (requestedNavigationVersion !== navigationVersion) return
    // The first refresh runs while the shell is already interactive. Preserve
    // a rail navigation made before the async request completed.
    if (options.preserveNavigation && view.value !== 'loading') return
    if ('training' in result && result.training === null) {
      snapshot.value = null
      view.value = 'launcher'
    } else {
      snapshot.value = result as TrainingSnapshot
      view.value = 'training'
    }
    whatsNewTrainingReady.value = true
  } catch (error) {
    // A failed late refresh must obey the same navigation guard as a
    // successful response; otherwise a transient startup/network error can
    // still replace an explicitly opened library or replay view.
    if (requestedNavigationVersion !== navigationVersion) return
    envError.value = error instanceof Error ? error.message : '无法连接本地服务'
    view.value = 'launcher'
  }
}

// ===== 日线数据状态接线 =====
// 启动立即检查一次；focus / visibilitychange→visible 交给 store 的 60s 节流；
// 隐藏时不检查不轮询（store 内部守卫）。卸载时监听器成对移除＋轮询清理。
function onDataFocus(): void {
  onDataActive()
}
function onDataVisibilityChange(): void {
  if (document.visibilityState === 'visible') onDataActive()
  else stopStatusTicker()
}

// 首页顶栏"更新日线"控件状态机（DATA-05）：绿色"已最新"只对应官方离线日历判定的
// freshness.current；unknown 一律显示"数据截至…最新交易日待确认"，不得绿色；
// stale 提示先去通达信完成盘后下载、再回来重新读取本地日线（不联网）。
// needsUpdate 是兼容提示，不再驱动界面断言"已最新"。
const dataWidgetState = computed<'legacy' | 'ok' | 'running' | 'failed' | 'attention' | 'unavailable' | 'unknown'>(() => {
  const status = dataStatus.value
  if (!status) return 'legacy'
  if (dataUpdating.value) return 'running'
  if (!status.tdx.available && !status.online.configured) return 'unavailable'
  if (status.state === 'failed' || status.lastResult?.outcome === 'failed') return 'failed'
  const freshness = status.freshness
  if (!freshness) return 'legacy'
  if (freshness.state === 'current') return 'ok'
  if (freshness.state === 'stale') return 'attention'
  return 'unknown'
})
const dataCutoffText = computed(() => dataStatus.value?.sourceMaxDate ?? env.value?.dataCutoff ?? 'N/A')
// stale 的可行动提示（文案决策在 dataSourcePresentation.attentionHint）：普通形态引导先去
// 通达信下载盘后日线再回来重读；目录被启动方式显式钉死（env/explicit-config，如验收包
// 冻结样本）时改为说明根因——应用内更新不了也换不了，不再误导用户去下载。
const attentionTitle = computed(() => attentionHint(env.value?.tdx?.source, dataStatus.value?.freshness?.reason))
// 常驻手动入口：ok/unknown 状态下始终提供"重新读取本地日线"（attention/failed 已有主按钮）
const showManualReread = computed(() => dataWidgetState.value === 'ok' || dataWidgetState.value === 'unknown')
function updateData(): void {
  void refreshDataNow()
}

// 醒目按钮的摇晃重触发：入场由 CSS 播 3 次，此后每约 12s 换 key 重挂载重播（尊重 prefers-reduced-motion）
const shakeTick = ref(0)
let shakeTimer: ReturnType<typeof setInterval> | undefined
watch(dataWidgetState, state => {
  if (shakeTimer !== undefined) { clearInterval(shakeTimer); shakeTimer = undefined }
  if (state === 'attention') shakeTimer = setInterval(() => { shakeTick.value++ }, 12_000)
}, { immediate: true })

// ===== 通达信连接：用户点击顶栏后直接选择目录并连接 =====
// 不自动发现安装目录、不查询进程线索；只校验所选目录，桌面版保存后即时连接。
const wizardBusy = ref(false)
const wizardError = ref('')
const wizardNote = ref('')
const wizardChosenRoot = ref('')
const wizardApplying = ref(false)
const disconnected = computed(() => env.value?.tdx?.connected === false)
// PORT-01（REL-LAUNCH-UX-01 增量）：默认端口被系统保留/占用时启动器自动改用邻近端口；
// 页面常驻提示实际端口（数字来自 /api/env，无路径）。浏览器录像按访问地址存放，
// 端口变化后旧录像要回到原地址查看——提示里如实说明，并给出固定端口的方法。
const portFallbackNote = computed(() => {
  const launcherInfo = env.value?.launcher
  if (!launcherInfo || launcherInfo.fallbackFrom === null || launcherInfo.fallbackFrom === undefined) return ''
  const cause = launcherInfo.fallbackReason === 'reserved' ? '被系统保留（Windows 端口排除段）' : '被其他程序占用'
  return `本次服务运行在端口 ${launcherInfo.port}：默认端口 ${launcherInfo.fallbackFrom} ${cause}，已自动改用可用端口。`
    + `训练数据不受影响；浏览器历史录像按访问地址存放，端口变化后需回到原地址查看。`
    + `如需固定端口，请在 trainer.config.json 设置 port。`
})
async function reloadEnv(): Promise<void> {
  const revision = dataSourceRevision.value
  try {
    const next = await fetchEnv()
    if (revision !== dataSourceRevision.value) return
    configureRecordingNamespace(next.recordingNamespace)
    recordingNamespaceReady.value = true
    env.value = next
    envError.value = ''
  } catch (error) {
    if (revision === dataSourceRevision.value) envError.value = error instanceof Error ? error.message : '无法连接本地服务'
  }
}
// SETUP-PASTE-01（Issue #8-B，用户 2026-11-07 拍板）：连接通达信弹层同时提供「手动输入/粘贴路径」
// 与原生浏览两条入口；仍遵守 SETUP-01 边界（只校验用户确认的单个目录、不自动发现、保存前必须通过检查）。
const connectDialogOpen = ref(false)
const connectPathInput = ref('')
const connectPathChecking = ref(false)
const connectPathError = ref('')
const connectPathNote = ref('')
watch(connectPathInput, () => { wizardChosenRoot.value = '' }, { flush: 'sync' })
function openWizard(): void {
  wizardChosenRoot.value = ''
  wizardError.value = ''
  wizardNote.value = ''
  connectPathError.value = ''
  connectPathNote.value = ''
  connectDialogOpen.value = true
}
function closeConnectDialog(): void {
  if (wizardBusy.value || connectPathChecking.value) return
  connectDialogOpen.value = false
  connectPathInput.value = ''
  connectPathError.value = ''
  connectPathNote.value = ''
}
async function checkConnectPath(): Promise<void> {
  const root = connectPathInput.value.trim()
  if (!root) { connectPathError.value = '请输入通达信安装根目录（包含 vipdoc 与 T0002）'; return }
  if (connectPathChecking.value || wizardBusy.value) return
  wizardChosenRoot.value = ''
  connectPathChecking.value = true
  connectPathError.value = ''
  connectPathNote.value = ''
  try {
    const result = await inspectSetupRoot(root)
    if (!(result.check.recognized && result.check.readable)) {
      connectPathError.value = result.check.problems.join('；') || '该目录不符合通达信数据目录要求，请核对路径'
      return
    }
    wizardChosenRoot.value = result.check.root
    connectPathNote.value = `路径可用：${result.check.root}（点击「保存并连接」应用）`
  } catch (error) {
    connectPathError.value = error instanceof Error ? error.message : '检查路径失败'
  } finally {
    connectPathChecking.value = false
  }
}
async function saveConnectPath(): Promise<void> {
  if (wizardBusy.value) return
  if (!wizardChosenRoot.value) { connectPathError.value = '请先检查路径并通过校验，再保存并连接'; return }
  connectDialogOpen.value = false
  await saveAndApplyWizard()
}
async function browseWizardFolder(): Promise<void> {
  connectDialogOpen.value = false
  if (wizardBusy.value) return
  wizardBusy.value = true
  wizardError.value = ''
  try {
    const picked = await selectSetupDirectory()
    if (picked.status === 'selected' && picked.path) {
      const result = await inspectSetupRoot(picked.path)
      if (!(result.check.recognized && result.check.readable)) {
        wizardError.value = result.check.problems.join('；') || '所选目录不符合通达信数据目录要求，请重新选择'
        return
      }
      wizardChosenRoot.value = result.check.root
      wizardBusy.value = false
      await saveAndApplyWizard()
      return
    }
    if (picked.status !== 'cancelled') {
      wizardError.value = picked.reason ?? `目录选择不可用（${picked.status}）`
    }
  } catch (error) {
    wizardError.value = error instanceof Error ? error.message : '目录选择失败'
  } finally { wizardBusy.value = false }
}
async function saveAndApplyWizard(): Promise<void> {
  const root = wizardChosenRoot.value
  if (!root || wizardBusy.value) return
  wizardBusy.value = true
  wizardApplying.value = true
  wizardError.value = ''
  wizardNote.value = ''
  try {
    const result = await runTdxApplyFlow(root, {
      saveChoice: saveSetupChoice, applyChoice: applySetupChoice, fetchStatus: fetchRestartStatus,
      wait: ms => new Promise(resolve => setTimeout(resolve, ms)), newAttemptId: () => crypto.randomUUID(),
    })
    if (result.kind === 'ready') {
      await scanConnectedDirectory()
      await reloadEnv()
      await checkDataStatus({ force: true, manual: true })
      wizardNote.value = '已切换到新的通达信目录。'
    } else if (result.kind === 'saved-only') {
      wizardNote.value = `已保存选择。${result.reason ?? '尚未切换。'}`
    } else if (result.kind === 'restart-failed') {
      wizardError.value = result.reason ?? `重启未完成（${result.phase}），保存的选择已回滚`
      await reloadEnv()
    } else if (result.kind === 'timeout') {
      wizardError.value = '重启确认超时：服务可能仍在切换，请稍后刷新页面查看连接状态'
      await reloadEnv()
    } else {
      wizardError.value = result.message
    }
  } catch (error) {
    wizardError.value = error instanceof Error ? error.message : '保存或生效失败'
    await reloadEnv()
  } finally {
    wizardApplying.value = false
    wizardBusy.value = false
  }
}
// ===== 保存并退出训练器（REL-LAUNCH-UX-01） =====
// 退出不结算、不放弃训练：先冲刷本页画线/录像保存，再经同源受保护协议协调其他
// 页面确认，最后服务端排空、关闭 Fastify 与 SQLite 后进程自然退出；页面轮询到
// 端口不可达才显示"已退出"。任何拒绝、超时或失败都如实呈现，绝不静默强制结束。
// TDX-RECONNECT-01：设置分栏切换通达信目录生效后，由 TrainingSettings
// emit('tdx-connected') 通知此处刷新连接状态（数据状态由分栏经共享 store 直接刷新）。
async function onTdxConnected(): Promise<void> {
  wizardError.value = wizardNote.value = ''
  await reloadEnv()
}
type ExitFlowStep = 'closed' | 'confirm' | 'saving' | 'coordinating' | 'exiting' | 'exited' | 'failed'
const exitFlow = ref<ExitFlowStep>('closed')
const exitReason = ref('')
const exitRemaining = ref(0)
const exitRequestId = ref<string | null>(null)
const pendingExitRequest = ref<LifecyclePendingExit | null>(null)
const lifecycle = ref<LifecycleSessionView | null>(null)
const LIFECYCLE_STORAGE_KEY = 'trainer.lifecycle.session'
// EXIT-SESSION-RACE-01：本窗口的登记身份（幂等键 + 文档实例标识）。
let lifecycleIdentity: LifecycleWindowIdentity | null = null
let heartbeatTimer: ReturnType<typeof setInterval> | undefined
let exitPollTimer: ReturnType<typeof setTimeout> | undefined
const exitModalOpen = computed(() => exitFlow.value !== 'closed')

function startHeartbeat(): void {
  stopHeartbeat()
  const interval = lifecycle.value?.heartbeatIntervalMs ?? 15_000
  heartbeatTimer = setInterval(() => { void beatOnce() }, interval)
}
function stopHeartbeat(): void {
  if (heartbeatTimer !== undefined) { clearInterval(heartbeatTimer); heartbeatTimer = undefined }
}
async function beatOnce(): Promise<void> {
  const session = lifecycle.value
  if (!session || exitFlow.value === 'exited') return
  try {
    const result = await heartbeatLifecycle(session.sessionId, session.exitToken)
    if (result.pendingExit && exitFlow.value === 'closed') {
      pendingExitRequest.value = result.pendingExit
    }
  } catch {
    // 会话可能因服务重启失效：重建一次；网络抖动则下次心跳自然重试。
    // 重建同样带窗口身份：服务重启后原会话已失效，但窗口身份不变，
    // 服务端按身份重建/接管，不会在活跃集合里堆出多余会话。
    try {
      const identity = lifecycleIdentity ?? await resolveLifecycleWindowIdentity()
      lifecycleIdentity = identity
      const fresh = await createLifecycleSession(registrationPayload(identity))
      lifecycle.value = fresh
      applyEffectiveWindowKey(identity, fresh)
      sessionStorage.setItem(LIFECYCLE_STORAGE_KEY, JSON.stringify({ sessionId: fresh.sessionId, exitToken: fresh.exitToken }))
    } catch { /* 服务暂不可达（可能正在退出），停心跳避免无意义重试 */
      if (exitFlow.value === 'exiting') return
      stopHeartbeat()
    }
  }
}
async function ensureLifecycleSession(): Promise<LifecycleSessionView | null> {
  if (lifecycle.value) return lifecycle.value
  // EXIT-SESSION-RACE-01：登记一律带窗口身份（幂等键 + 文档实例标识）。
  // 同一窗口刷新后再次登记命中服务端幂等 → 复用同一会话：服务端不会因为
  // "旧文档没收到回包"而多出一个幽灵会话，退出协调不必等一个永远不会来的页面。
  // 不再沿用 sessionStorage 里的旧会话：那份会话可能已被别的窗口接管
  // （复制标签页继承了 sessionStorage），沿用它会让两个窗口共用一个会话。
  lifecycleIdentity ??= await resolveLifecycleWindowIdentity()
  try {
    const fresh = await createLifecycleSession(registrationPayload(lifecycleIdentity))
    lifecycle.value = fresh
    applyEffectiveWindowKey(lifecycleIdentity, fresh)
    sessionStorage.setItem(LIFECYCLE_STORAGE_KEY, JSON.stringify({ sessionId: fresh.sessionId, exitToken: fresh.exitToken }))
    startHeartbeat()
    // 登记后立即跳一次心跳：新打开/刷新的页面必须在秒级发现其他页面
    // 发起的退出请求，而不是等满第一个 15s 周期
    void beatOnce()
    return fresh
  } catch { /* 生命周期未启用/服务不可达：退出入口降级为提示 */ return null }
}

/** 登记载荷：持租约说明本窗口是这把键的唯一持有者；没持租约则把原键交给服务端仲裁回收。 */
function registrationPayload(identity: LifecycleWindowIdentity): LifecycleRegistrationIdentity {
  return {
    windowKey: identity.windowKey,
    instanceId: identity.instanceId,
    leaseHeld: identity.ownsWindow,
    ...(identity.reclaimWindowKey ? { reclaimWindowKey: identity.reclaimWindowKey } : {}),
  }
}

/**
 * 落盘服务端实际登记用的窗口键：抢不到租约时服务端可能另发一把键，
 * 客户端必须沿用它，否则下次刷新会拿旧键登记，又留下一个幽灵会话。
 */
function applyEffectiveWindowKey(identity: LifecycleWindowIdentity, session: LifecycleSessionView): void {
  if (!session.windowKey || session.windowKey === identity.windowKey) return
  lifecycleIdentity = { ...identity, windowKey: session.windowKey, ownsWindow: true }
  writeStoredLifecycleWindowKey(session.windowKey)
}

/** 页面卸载时尽力注销本窗口会话（辅助手段；服务端仍以活跃窗 GC 兜底）。 */
function releaseLifecycleSessionOnUnload(): void {
  const session = lifecycle.value
  const identity = lifecycleIdentity
  if (!session || !identity) return
  void releaseLifecycleSession(session.sessionId, session.exitToken, identity).catch(() => {
    /* 尽力而为：注销失败不影响退出协调，服务端按活跃窗回收 */
  })
}
function openExitFlow(): void {
  exitReason.value = ''
  exitFlow.value = 'confirm'
}
function closeExitFlow(): void {
  if (exitFlow.value === 'exiting' || exitFlow.value === 'exited') return
  exitFlow.value = 'closed'
}
async function cancelExitCoordination(): Promise<void> {
  const session = lifecycle.value
  const requestId = exitRequestId.value
  if (session && requestId && exitFlow.value === 'coordinating') {
    try { await cancelLifecycleExit(session.sessionId, session.exitToken, requestId) } catch { /* 服务已不可达时由下一次心跳恢复 */ }
  }
  pendingExitRequest.value = null
  exitRequestId.value = null
  exitRemaining.value = 0
  exitFlow.value = 'closed'
}
/**
 * 冲刷本页待保存内容：训练页复用 prepareForLibrary（画线冲刷＋录像冲刷）。
 * 返回降级出来的保存提示（P0-2）：保存失败不再等于「不许退出」，调用方必须给出不保存的出口。
 */
async function flushLocalSaves(): Promise<string> {
  if (view.value !== 'training' || !trainingRef.value) return ''
  const ok = await trainingRef.value.prepareForLibrary()
  if (!ok) throw new Error('训练页正在写入（加载中、录像准备中或画线取点中），请稍候再退出')
  return trainingRef.value.saveWarning?.() ?? ''
}
/**
 * 保存并退出（REL-LAUNCH-UX-01）；skipSaves=true ＝「放弃未保存内容并退出」（P0-3）。
 * 保存失败只呈现一次并给出口，绝不成为唯一死路。
 */
async function beginExit(skipSaves = false): Promise<void> {
  const session = await ensureLifecycleSession()
  if (!session) {
    exitReason.value = '当前运行方式未启用退出协调（服务端生命周期不可用）'
    exitFlow.value = 'failed'
    return
  }
  exitFlow.value = 'saving'
  exitReason.value = ''
  if (!skipSaves) {
    try {
      const warning = await flushLocalSaves()
      if (warning) {
        exitReason.value = `${warning}（可选择「放弃未保存内容并退出」）`
        exitFlow.value = 'failed'
        return
      }
    } catch (error) {
      exitReason.value = error instanceof Error ? error.message : '保存失败'
      exitFlow.value = 'failed'
      return
    }
  }
  try {
    const result = await requestLifecycleExit(session.sessionId, session.exitToken)
    if (result.phase === 'draining') {
      enterExiting()
      return
    }
    exitRequestId.value = result.requestId
    exitRemaining.value = result.remaining ?? 0
    exitFlow.value = 'coordinating'
    scheduleExitPoll()
  } catch (error) {
    exitReason.value = error instanceof Error ? error.message : '退出请求失败'
    exitFlow.value = 'failed'
  }
}
function enterExiting(): void {
  exitFlow.value = 'exiting'
  scheduleExitPoll()
}
/** 排空/退出轮询：轮询失败时用 /api/health 复核，端口确实不可达才算"已退出"。 */
function scheduleExitPoll(): void {
  if (exitPollTimer !== undefined) clearTimeout(exitPollTimer)
  exitPollTimer = setTimeout(() => { void pollExitOnce() }, 800)
}
async function pollExitOnce(): Promise<void> {
  if (exitFlow.value !== 'coordinating' && exitFlow.value !== 'exiting') return
  try {
    const status = await fetchLifecycleStatus()
    if (status.phase === 'draining') { enterExiting(); return }
    if (status.phase === 'awaiting') {
      exitRemaining.value = status.remaining ?? 0
      scheduleExitPoll()
      return
    }
    exitReason.value = status.reason ?? `退出未完成（${status.phase}），服务未停止`
    exitFlow.value = 'failed'
  } catch {
    // 状态接口不可达：复核健康端点，确实失联才宣告已退出
    try {
      await fetch('/api/health', { signal: AbortSignal.timeout(2_000) })
      scheduleExitPoll()
    } catch {
      exitFlow.value = 'exited'
      stopHeartbeat()
    }
  }
}
async function confirmPendingExit(): Promise<void> {
  const session = lifecycle.value
  const request = pendingExitRequest.value
  if (!session || !request) return
  pendingExitRequest.value = null
  exitRequestId.value = request.requestId
  exitFlow.value = 'saving'
  try {
    await flushLocalSaves()
  } catch (error) {
    exitReason.value = error instanceof Error ? error.message : '保存失败'
    exitFlow.value = 'failed'
    return
  }
  try {
    const result = await confirmLifecycleExit(session.sessionId, session.exitToken, request.requestId)
    if (result.phase === 'draining') enterExiting()
    else { exitRemaining.value = result.remaining ?? 0; exitFlow.value = 'coordinating'; scheduleExitPoll() }
  } catch (error) {
    exitReason.value = error instanceof Error ? error.message : '确认退出失败'
    exitFlow.value = 'failed'
  }
}
async function refusePendingExit(): Promise<void> {
  const session = lifecycle.value
  const request = pendingExitRequest.value
  if (!session || !request) return
  pendingExitRequest.value = null
  try { await cancelLifecycleExit(session.sessionId, session.exitToken, request.requestId) } catch { /* 拒绝语义不依赖回执 */ }
}

onMounted(async () => {
  const startupNavigationVersion = navigationVersion
  window.addEventListener('focus', onDataFocus)
  onboardingConfirmUnsubscribe = subscribeConfirm(request => { onboardingConfirm.value = request })
  document.addEventListener('visibilitychange', onDataVisibilityChange)
  void checkDataStatus({ force: true })
  void loadCurrentVersion().finally(() => { versionSettled.value = true })
  // EXIT-SESSION-RACE-01：页面离开时尽力注销本窗口会话（辅助手段，服务端另有活跃窗 GC 兜底）
  window.addEventListener('pagehide', releaseLifecycleSessionOnUnload)
  startStatusTicker()
  // MIG-INLINE-01 首启迁移询问（用户拍板：弹一次可跳过；不扫描磁盘）：桌面形态＋本机库无训练
  // ＋未选过「不再提示」→ 打开内置迁移向导。检测失败静默不打扰（设置页有常驻入口）。
  // 真机实测教训（2026-10-25）：必须打真实存在的 /api/trainings/history（HistoryListPayload.total）；
  // 早前写成不存在的 /api/trainings 被 e2e mock 掩盖（404 静默吞→弹窗永不出现）。
  const desktopMigration = !!(window as unknown as { desktopMigration?: unknown }).desktopMigration
  let migrationNotDismissed = false
  try { migrationNotDismissed = desktopMigration && !localStorage.getItem('mig-inline-dismissed') } catch { /* 存储不可用时跳过自动迁移询问 */ }
  try {
    const response = await fetch('/api/trainings/history?limit=1')
    if (response.ok) {
      const history = await response.json() as { total?: number }
      onboardingHistoryTotal.value = typeof history.total === 'number' ? history.total : null
      if (migrationNotDismissed && history.total === 0) migrationWizardOpen.value = true
    }
  } catch { /* 未确认历史不启动自动引导 */ }
  finally { onboardingHistoryChecked.value = true; tryStartOnboarding() }
  // UPD-NOTIFY-01：App 级订阅 boot 更新通知（同步建立即可——仍远早于主进程 did-finish-load
  // 补投；放在数据状态检查之后，不挤占 R1「启动即 force 检查」的既有契约位）
  desktopNoticeUnsubscribe = desktopUpdatesHolder.desktopUpdates?.onUpdateEvent(event => {
    const notice = parseUpdateNoticeEvent(event)
    if (notice) updateNotice.value = notice
  }) ?? null
  await reloadEnv()
  if (navigationVersion !== startupNavigationVersion) return
  // 退出协调会话：env 可达后注册并开始心跳（不可达时在退出流程内降级提示）
  void ensureLifecycleSession().finally(() => { onboardingIdentityReady.value = true; tryStartOnboarding() })
  await refresh({ preserveNavigation: true })
})
onUnmounted(() => {
  window.removeEventListener('focus', onDataFocus)
  document.removeEventListener('visibilitychange', onDataVisibilityChange)
  window.removeEventListener('pagehide', releaseLifecycleSessionOnUnload)
  desktopNoticeUnsubscribe?.()
  onboardingConfirmUnsubscribe?.()
  if (onboardingFocusListener) window.removeEventListener('focus', onboardingFocusListener)
  cancelDataWatchers()
  if (shakeTimer !== undefined) { clearInterval(shakeTimer); shakeTimer = undefined }
  stopHeartbeat()
  if (exitPollTimer !== undefined) clearTimeout(exitPollTimer)
  dismissFormulaStudioNotice()
})

// ===== 设置模态壳；背景 inert，关闭后还焦点，Training/录像保持挂载。 =====
const settingsButton = ref<HTMLElement | null>(null)
const requestedSettingsSection = ref<'defaults' | 'about'>('defaults')
async function returnFocusToSettingsTrigger(): Promise<void> {
  await nextTick() // 等 inert 解除后再还焦点，否则 inert 容器内的元素不可聚焦
  if (trainingSettingsOpen.value || onboardingTourVisible.value) return
  settingsButton.value?.focus()
}
function onSettingsToggle(): void {
  if (trainingSettingsOpen.value) {
    onSettingsClose()
  } else {
    requestedSettingsSection.value = 'defaults'
    openTrainingSettings()
  }
}
function onSettingsClose(): void {
  closeTrainingSettings()
  requestedSettingsSection.value = 'defaults'
  void returnFocusToSettingsTrigger()
}

// ===== M9-IDE-02 公式工作台：侧边栏专用入口，整页覆盖在当前视图之上（侧边栏仍可用）。 =====
// 工作台不改 view，训练页因此保持挂载；切到其它侧边栏页面前先收起工作台。
const formulaRailButton = ref<HTMLElement | null>(null)
const formulaChartContext = computed(() => view.value === 'training' && snapshot.value ? (trainingRef.value?.formulaPreviewContext ?? null) : undefined)
// V14-FORMULA-LOCK-01：训练进行中禁用公式 IDE；只看训练状态，与当前视图无关。
const trainingInProgress = computed(() => snapshot.value?.training.status === 'running')
const currentVersion = ref<string | null>(null)
const versionSettled = ref(false)
const whatsNewTrainingReady = ref(false)
const whatsNewMode = ref<'auto' | 'history' | null>(null)
const whatsNewLastSeen = ref<string | null>(null)
const whatsNewEntries = ref<WhatsNewEntry[]>([])
const usageHelpOpen = ref(false)
const updateContentOpen = ref(false)
const autoWhatsNewConsidered = ref(false)
const desktopUpdatesHolder = window as unknown as { desktopUpdates?: DesktopUpdatesApi }
const guideObscured = computed(() => connectDialogOpen.value || trainingSettingsOpen.value || migrationWizardOpen.value || !!whatsNewMode.value || usageHelpOpen.value || updateContentOpen.value || exitModalOpen.value || !!pendingExitRequest.value || wizardBusy.value || wizardApplying.value || !!onboardingConfirm.value || tipDialogOpen.value)
const onboardingModalOpen = computed(() => guideObscured.value || formulaStudioOpen.value)
// 等待首屏判定与正在引导是两件事。新版本先决定是否弹窗；已主动打开的引导不被打断。
const onboardingAWaiting = computed(() => onboardingStep.value !== null || onboardingReplayIndex.value !== null)
const firstScreenReady = computed(() => versionSettled.value && whatsNewTrainingReady.value &&
  (!currentVersion.value || autoWhatsNewConsidered.value) && !whatsNewMode.value)
const onboardingTourMode = computed(() => onboardingReplayIndex.value === null ? 'first-run' : 'replay')
const onboardingTourIndex = computed(() => onboardingReplayIndex.value ?? introductionPage.value)
// 已连接数据的新用户在点击「开始训练」之前选猫；未连接的先完成目录设置。
// 老用户等本次更新提示判定完毕，不在训练、其他弹层或副窗口里打断。
const petPrompt = computed(() => canInvite({
  choice: petChoice.value, version: currentVersion.value,
  ready: env.value?.tdx?.connected === true && onboardingDecisionReady.value && versionSettled.value &&
    firstScreenReady.value && onboardingLauncherReady.value && (onboardingStep.value === 2 || !onboardingAWaiting.value),
  launcher: view.value === 'launcher' && lifecycleIdentity?.ownsWindow !== false,
  busy: trainingInProgress.value || onboardingModalOpen.value || onboardingReplayIndex.value !== null,
}))
const onboardingTourVisible = computed(() => !petPrompt.value && onboardingTourIndex.value !== null &&
  !guideObscured.value && !launcher.value?.guideDialog && !trainingInProgress.value && view.value === 'launcher' &&
  (!formulaStudioOpen.value || (guideChapter.value === 'formula' && guideStudio.value?.guideStage !== 'previewing')))
const companionDialogOpen = computed(() => onboardingModalOpen.value || petPrompt.value || onboardingTourVisible.value)
watch(companionDialogOpen, open => { if (open) dismissCompanion() }, { flush: 'sync' })
function retryOnboardingAfterFocus(): void {
  if (onboardingFocusListener) window.removeEventListener('focus', onboardingFocusListener)
  onboardingFocusListener = null
  tryStartOnboarding()
}
function tryStartOnboarding(): void {
  if (onboardingDecisionReady.value || !onboardingHistoryChecked.value || !onboardingRecordingsLoaded.value || !onboardingIdentityReady.value) return
  if (onboardingSeen.value || readOnboardingSeen(onboardingStorage())) { onboardingSeen.value = true; onboardingDecisionReady.value = true; return }
  if (onboardingHistoryTotal.value === null || onboardingRecordingCount.value === null) { onboardingDecisionReady.value = true; return }
  if (isVeteranUser({ historyTotal: onboardingHistoryTotal.value, recordingCount: onboardingRecordingCount.value, migrationCompleted: onboardingMigrationCompleted.value })) {
    writeOnboardingSeen(onboardingStorage()); onboardingSeen.value = true; onboardingDecisionReady.value = true; return
  }
  if (lifecycleIdentity?.ownsWindow === false) { onboardingDecisionReady.value = true; return }
  if (!firstScreenReady.value || !env.value || migrationWizardOpen.value || trainingInProgress.value || view.value !== 'launcher' || !onboardingLauncherReady.value || onboardingModalOpen.value) return
  const focused = document.hasFocus?.() ?? true
  if (!focused) {
    if (!onboardingFocusListener) { onboardingFocusListener = retryOnboardingAfterFocus; window.addEventListener('focus', onboardingFocusListener, { once: true }) }
    return
  }
  const eligible = isOnboardingEligible({ seen: false, historyTotal: onboardingHistoryTotal.value, recordingCount: onboardingRecordingCount.value, migrationOpen: migrationWizardOpen.value, migrationCompleted: onboardingMigrationCompleted.value, trainingRunning: trainingInProgress.value, inLauncher: view.value === 'launcher', modalOpen: onboardingModalOpen.value, envReady: !!env.value, windowFocused: focused })
  if (eligible) {
    onboardingStep.value = resolveFirstStepIndex(env.value.tdx.connected === true)
    introductionPage.value = 1
  }
  onboardingDecisionReady.value = true
}
watch([firstScreenReady, onboardingHistoryChecked, onboardingRecordingsLoaded, onboardingIdentityReady, env, view, trainingInProgress, onboardingLauncherReady, onboardingModalOpen, onboardingSeen], tryStartOnboarding)
watch(() => env.value?.tdx.connected, connected => {
  if (connected === true && onboardingStep.value === 1) {
    onboardingStep.value = 2
    introductionPage.value = 2
  }
})
function onOnboardingLauncherReady(): void { onboardingLauncherReady.value = true; tryStartOnboarding() }

async function loadCurrentVersion(): Promise<void> {
  try {
    const response = await fetch('/api/health')
    if (!response.ok) return
    const health = await response.json() as { currentVersion?: string | null }
    currentVersion.value = typeof health.currentVersion === 'string' && health.currentVersion.trim() ? health.currentVersion : null
  } catch {
    currentVersion.value = null
  }
}

function browserSeenVersion(): string | null {
  try { return readSeenVersion(window.localStorage) } catch { return null }
}

function openWhatsNewHistory(): void {
  if (trainingInProgress.value || !currentVersion.value) return
  autoWhatsNewConsidered.value = true
  whatsNewLastSeen.value = browserSeenVersion()
  whatsNewEntries.value = entriesUpTo(WHATS_NEW_ENTRIES, currentVersion.value)
  whatsNewMode.value = 'history'
}

function openUsageHelp(): void {
  if (!trainingInProgress.value) usageHelpOpen.value = true
}

function closeWhatsNew(): void {
  if (currentVersion.value) {
    try { writeSeenVersion(window.localStorage, currentVersion.value) } catch { /* unavailable browser storage */ }
  }
  whatsNewMode.value = null
}

function closeUsageHelp(): void { usageHelpOpen.value = false }
function skipOnboarding(): void {
  writeOnboardingSeen(onboardingStorage())
  writeTrainingHints(onboardingStorage(), 'done')
  onboardingSeen.value = true
  introductionPage.value = null
  onboardingStep.value = null
  onboardingDecisionReady.value = true
}
function focusLauncherForm(): void {
  introductionPage.value = onboardingReplayIndex.value = null
  void nextTick(() => launcher.value?.focusSetup())
}
function onOnboardingPrimary(): void {
  if (!env.value?.tdx.connected) return openWizard()
  if (onboardingReplayIndex.value !== null) onboardingReplayIndex.value = 2
  else introductionPage.value = 2
}
function closeOnboardingTour(): void {
  if (onboardingReplayIndex.value !== null) onboardingReplayIndex.value = null
  else skipOnboarding()
}
function switchGuideChapter(chapter: 'training' | 'formula'): void {
  if (trainingInProgress.value || guideChapter.value === chapter) return
  if (chapter === 'training' && formulaStudioOpen.value) {
    parkedGuideDraft.value = guideStudio.value?.dirty === true
    closeFormulaStudio()
  }
  guideChapter.value = chapter
}
async function openOnboardingReplay(): Promise<void> {
  if (trainingInProgress.value) return
  onSettingsClose()
  if (view.value === 'training') {
    // 结算留页仍在图表，普通「返回训练」是空操作。先交接画线与录像，再回到启动页。
    const version = ++navigationVersion
    try {
      const warning = await flushLocalSaves()
      if (version !== navigationVersion || trainingInProgress.value) return
      if (warning) { trainingEndNotice.value = warning; return }
    } catch (error) {
      trainingEndNotice.value = error instanceof Error ? error.message : '请先完成当前操作，再重看引导'
      return
    }
    history.replaceState(null, '', location.pathname)
    recordingOptions.value = { enabled: true }
    view.value = 'loading'
  }
  if (view.value !== 'launcher') await returnToTraining()
  if (view.value !== 'launcher' || trainingInProgress.value) return
  guideChapter.value = formulaStudioOpen.value ? 'formula' : 'training'
  onboardingReplayIndex.value = 1
}

watch([currentVersion, whatsNewTrainingReady, trainingInProgress, onboardingAWaiting, onboardingModalOpen, view], ([version]) => {
  if (!whatsNewTrainingReady.value) return
  if (onboardingModalOpen.value || view.value !== 'launcher') return
  if (!version || trainingInProgress.value || autoWhatsNewConsidered.value || defersWhatsNew({ onboardingPending: onboardingAWaiting.value })) return
  autoWhatsNewConsidered.value = true
  const lastSeen = browserSeenVersion()
  if (!shouldAutoShowWhatsNew({
    entries: WHATS_NEW_ENTRIES,
    lastSeen,
    current: version,
    trainingInProgress: trainingInProgress.value,
    desktopChannel: detectUpdateChannel(desktopUpdatesHolder.desktopUpdates) === 'desktop',
  })) return
  whatsNewLastSeen.value = lastSeen
  whatsNewEntries.value = visiblePending(WHATS_NEW_ENTRIES, lastSeen, version)
  whatsNewMode.value = 'auto'
}, { immediate: true })

watchEffect(() => { setFormulaStudioLocked(trainingInProgress.value) })
function onFormulaRailClick(): void {
  if (formulaStudioOpen.value) onFormulaStudioClose()
  else openFormulaStudio()
}
function onFormulaStudioClose(): void {
  closeFormulaStudio()
  void nextTick(() => {
    const button = formulaRailButton.value
    if (!button) return
    button.focus({ preventScroll: true })
    // 关闭时焦点仍可能在被卸载的工作台内，浏览器随后的焦点修复会把焦点移回 body；
    // 下一帧再确认一次，保证焦点回到侧栏入口。
    requestAnimationFrame(() => {
      if (formulaRailButton.value === button && document.activeElement !== button) {
        button.focus({ preventScroll: true })
      }
    })
  })
}
function railNavigate(action: () => unknown): void {
  dismissFormulaStudio()
  void action()
}

// ===== UPD-NOTIFY-01（v1.3.0）首页更新提示：主进程 boot 自动检查发现新版 → 事件通知 =====
// 事件面 = 既有 desktopUpdates.onUpdateEvent（无新 IPC 面）；订阅建在 App 级——Launcher
// 可能尚未挂载（启动 loading 态）而 boot 通知只投递一次（did-finish-load 后补投）。
// 简单内存态（不持久化）：点击处理后本次会话视为已处理，不再打扰；无通知/检查失败
// 则状态恒为 null——首页零打扰。
interface UpdateNoticeInfo { latestVersion: string, releaseNotes: string | null }
const updateNotice = ref<UpdateNoticeInfo | null>(null)
const updateNoticeHandled = ref(false)

const updateEntryAvailable = computed(() => updateNotice.value !== null && !updateNoticeHandled.value)
const updateEntryTitle = computed(() => updateEntryAvailable.value
  ? '新版本 v' + updateNotice.value!.latestVersion + ' 可更新，点击查看更新内容'
  : '关于与更新：检查并安装新版本')
let desktopNoticeUnsubscribe: (() => void) | null = null

/** boot 检查通知事件 → 首页提示载荷；其余更新事件（下载进度等）由设置面板自管，这里忽略 */
function parseUpdateNoticeEvent(event: unknown): UpdateNoticeInfo | null {
  if (typeof event !== 'object' || event === null) return null
  const candidate = event as { type?: unknown, version?: unknown, releaseNotes?: unknown }
  if (candidate.type !== 'update-available-notice' || typeof candidate.version !== 'string' || candidate.version === '') return null
  return { latestVersion: candidate.version, releaseNotes: typeof candidate.releaseNotes === 'string' ? candidate.releaseNotes : null }
}

/** 首页提示点击：本次会话视为已处理（按钮收起），打开设置并直入「关于与更新」 */
function onLauncherUpdateNotice(): void {
  updateNoticeHandled.value = true
  requestedSettingsSection.value = 'about'
  openTrainingSettings()
}
function onUpdateEntryClick(): void {
  if (updateEntryAvailable.value) {
    updateContentOpen.value = true
    return
  }
  requestedSettingsSection.value = 'about'
  openTrainingSettings()
}
function onUpdateContentUpdate(): void {
  updateContentOpen.value = false
  onLauncherUpdateNotice()
}
function onUpdateContentLater(): void {
  updateContentOpen.value = false
  updateNoticeHandled.value = true
}
function onUpdateContentWhatsNew(): void {
  updateContentOpen.value = false
  openWhatsNewHistory()
}
function onProgressOpenSettings(): void {
  updateContentOpen.value = false
  requestedSettingsSection.value = 'about'
  openTrainingSettings()
}
function onTrainingEnded(notice?: string): void {
  writeTrainingHints(onboardingStorage(), 'done')
  // 结束流程不再因保存失败拦人（P0-2），降级提示改在这里如实交代一次。
  trainingEndNotice.value = typeof notice === 'string' ? notice : ''
  recordingOptions.value = { enabled: true }
  history.replaceState(null, '', location.pathname)
  void refresh()
}
// 留在结算图表时不会重新加载页面。侧栏公式入口也要看到同一局已结束，不能沿用开局状态。
function onStaySettled(next: TrainingSnapshot): void {
  if (snapshot.value?.training.id === next.training.id && next.training.status === 'settled') snapshot.value = next
}
function onTrainingRetrained(next: TrainingSnapshot): void {
  snapshot.value = next
  view.value = 'training'
}
</script>

<template>
  <div class="app-shell" :data-view="view">
    <aside class="rail" aria-label="主导航" :inert="trainingSettingsOpen">
      <div class="brand-mark">K</div>
      <nav>
        <button class="rail-item" :class="{ active: !formulaStudioOpen && (view === 'training' || view === 'launcher' || view === 'pending') }" :aria-current="!formulaStudioOpen && (view === 'training' || view === 'launcher' || view === 'pending') ? 'page' : undefined" title="训练" @click="railNavigate(returnToTraining)"><ChartCandlestick aria-hidden="true" /><span>训练</span></button>
        <button class="rail-item" :class="{ active: !formulaStudioOpen && view === 'rankings' }" :aria-current="!formulaStudioOpen && view === 'rankings' ? 'page' : undefined" title="历史排行" aria-label="历史排行" @click="railNavigate(showRankings)"><Trophy aria-hidden="true" /><span>排行</span></button>
        <button class="rail-item" :class="{ active: !formulaStudioOpen && view === 'history' }" :aria-current="!formulaStudioOpen && view === 'history' ? 'page' : undefined" title="收藏" aria-label="收藏" @click="railNavigate(showHistory)"><FolderHeart aria-hidden="true" /><span>收藏</span></button>
        <button class="rail-item" data-tour="replay-entry" :class="{ active: !formulaStudioOpen && (view === 'library' || view === 'replay') }" :aria-current="!formulaStudioOpen && (view === 'library' || view === 'replay') ? 'page' : undefined" title="训练录像" aria-label="训练录像" :disabled="libraryBusy" @click="railNavigate(showLibrary)"><Video aria-hidden="true" /><span>录像</span></button>
        <button ref="formulaRailButton" data-guide="entry" class="rail-item" :class="{ active: formulaStudioOpen, locked: formulaStudioLocked }" :aria-current="formulaStudioOpen ? 'page' : undefined" :aria-pressed="formulaStudioOpen ? 'true' : 'false'" :aria-disabled="formulaStudioLocked ? 'true' : 'false'" :title="formulaStudioLocked ? FORMULA_STUDIO_TRAINING_LOCK_NOTICE : '公式工作台（写法与指标切换）'" aria-label="公式工作台" @click="onFormulaRailClick"><Sigma aria-hidden="true" /><span>公式</span></button>
      </nav>
      <button class="rail-item" title="保存并退出训练器" aria-label="保存并退出训练器" :disabled="wizardBusy || wizardApplying || exitFlow !== 'closed'" @click="openExitFlow"><Power aria-hidden="true" /><span>退出</span></button>
      <div class="rail-footer">
        <button class="rail-item update-entry" :class="{ 'has-update': updateEntryAvailable }" :title="updateEntryTitle" :aria-label="updateEntryTitle" @click="onUpdateEntryClick"><ArrowUpCircle aria-hidden="true" /><span>更新</span><span v-if="updateEntryAvailable" class="update-entry-dot" aria-hidden="true"></span></button>
        <TipJar :companion="companion" :kitten-motion-enabled="appKittenMotion" :kitten-panel-open="companionDialogOpen" @pat="patCompanion" @stroke="strokeCompanion" :session-key="view + ':' + (snapshot?.training.id ?? 'none')" @dismiss-companion="dismissCompanion"
          @dialog-change="tipDialogOpen = $event" @interaction-change="tipInteractionBusy = $event" />
        <button ref="settingsButton" class="rail-item" :class="{ active: trainingSettingsOpen }" title="训练默认设置" aria-label="训练默认设置" @click="onSettingsToggle"><Settings aria-hidden="true" /><span>设置</span></button>
      </div>
    </aside>

    <main class="workspace" :inert="trainingSettingsOpen || formulaStudioOpen">
      <header class="topbar" @keydown.space.stop>
        <div class="product-heading">
          <div class="product-name">A股 K线训练器</div>
          <span v-if="currentVersion" class="product-version">{{ versionLabel(currentVersion) }}</span>
          <div v-if="view === 'launcher'" class="workspace-title">创建训练</div>
          <div v-else-if="view === 'pending'" class="workspace-title">随机候选</div>
        </div>
        <div class="top-actions">
          <div id="training-recording-controls"></div>
          <button class="theme-toggle" :title="theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'" :aria-label="theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'" @click="toggleTheme">
            <Sun v-if="theme === 'dark'" :size="14" /><Moon v-else :size="14" />
          </button>
          <!-- 首页右上角"更新日线"控件（各状态见 dataWidgetState） -->
          <template v-if="view === 'launcher'">
            <span v-if="dataWidgetState === 'ok'" class="data-status-ok" role="status">
              <span class="connection-dot"></span>数据已最新 · 截止 {{ dataCutoffText }}
            </span>
            <button v-else-if="dataWidgetState === 'running'" class="data-update-btn running" disabled>更新中<span class="data-ellipsis" aria-hidden="true"><i></i><i></i><i></i></span></button>
            <button v-else-if="dataWidgetState === 'failed'" class="data-update-btn failed" :title="dataStatus?.reason || '更新失败，点击重试'" @click="updateData">更新失败 · 点击重试</button>
            <button v-else-if="dataWidgetState === 'attention'" :key="shakeTick" class="data-update-btn attention shake" :title="attentionTitle" @click="updateData">更新日线</button>
            <button v-else-if="dataWidgetState === 'unavailable'" class="data-update-btn unavailable" data-tour="tdx-connect" title="未检测到通达信数据目录，点击选择通达信文件夹" @click="openWizard">连接通达信</button>
            <span v-else-if="dataWidgetState === 'unknown'" class="data-status-unknown" role="status" :title="dataStatus?.freshness?.reason || ''">
              数据截至 {{ dataCutoffText }}，最新交易日待确认
            </span>
            <template v-else>
              <span class="connection-dot" :class="{ offline: !env?.tdx?.connected }"></span>
              <span class="connection-text">{{ env?.tdx?.connected ? `TDX · 截止 ${env.dataCutoff ?? 'N/A'}` : 'TDX 未连接' }}</span>
              <button v-if="disconnected" class="data-reread-btn" data-tour="tdx-connect" title="重新连接数据：选择通达信目录" @click="openWizard">连接通达信</button>
            </template>
            <!-- 常驻手动入口：重新读取本地日线（仅扫描本地通达信日线文件，不联网下载） -->
            <button v-if="showManualReread" class="data-reread-btn" title="重新扫描本地通达信日线文件（不联网）" @click="updateData">重新读取</button>
            <span v-if="dataWidgetState === 'attention'" class="data-status-note">截止 {{ dataCutoffText }}</span>
            <span v-if="dataRefreshError" class="data-refresh-error" role="alert">{{ dataRefreshError }}</span>
            <details v-if="dataStatus?.revisionWarning" class="revision-warning">
              <summary title="数据修订警示（点击展开）">修订警示</summary>
              <p>{{ dataStatus.revisionWarning }}</p>
            </details>
          </template>
          <template v-else>
            <span class="connection-dot" :class="{ offline: !env?.tdx?.connected }"></span>
            <span class="connection-text">{{ view === 'pending' ? '候选确认' : env?.tdx?.connected ? `TDX · 截止 ${env.dataCutoff ?? 'N/A'}` : 'TDX 未连接' }}</span>
          </template>
        </div>
      </header>

      <!-- PORT-01：默认端口不可用自动改用邻近端口时的常驻提示（所有视图可见） -->
      <div v-if="portFallbackNote" class="port-fallback-note" role="status">{{ portFallbackNote }}</div>

      <div v-if="envError && view !== 'replay'" class="env-error">{{ envError }} <button class="data-reread-btn" @click="() => refresh()">重新连接</button></div>

      <div v-if="wizardBusy" class="picker-blocker" role="dialog" aria-modal="true" aria-label="通达信目录选择">
        <div class="picker-blocker-panel">
          <h2>{{ wizardApplying ? '正在切换通达信目录' : '正在打开通达信目录选择器' }}</h2>
          <p>{{ wizardApplying ? '正在校验并应用目录，请稍候。' : '请在前置的 Windows 目录选择器中选择通达信根目录；取消选择后可继续使用训练器。' }}</p>
          <span class="picker-blocker-hint">训练器当前页面已锁定，避免在目录选择期间误触退出。</span>
        </div>
      </div>

      <!-- SETUP-PASTE-01：连接通达信弹层（手动粘贴路径 / 原生浏览 两条入口） -->
      <div v-if="connectDialogOpen" class="connect-dialog" role="dialog" aria-modal="true" aria-label="连接通达信" @click.self="closeConnectDialog">
        <div class="connect-dialog-panel">
          <header class="connect-dialog-head">
            <h2>连接通达信</h2>
            <button type="button" class="ghost-button" aria-label="关闭连接通达信弹层" title="关闭" :disabled="wizardBusy || connectPathChecking" @click="closeConnectDialog">✕</button>
          </header>
          <p class="connect-dialog-note">训练器不会自动发现或扫描安装目录。请手动输入/粘贴，或用 Windows 目录选择器浏览；目录须包含 vipdoc 与 T0002。</p>
          <label class="connect-dialog-label" for="connect-path-input">通达信安装根目录</label>
          <input id="connect-path-input" v-model="connectPathInput" type="text" spellcheck="false" placeholder="可直接粘贴路径，例如 D:\new_tdx" aria-label="通达信安装根目录" :disabled="wizardBusy || connectPathChecking" @input="connectPathError = ''; connectPathNote = ''" @keydown.enter.prevent="checkConnectPath" />
          <p v-if="connectPathError" class="connect-dialog-error" role="alert">{{ connectPathError }}</p>
          <p v-else-if="connectPathNote" class="connect-dialog-ok" role="status">{{ connectPathNote }}</p>
          <div class="connect-dialog-actions">
            <button type="button" class="ghost-button" :disabled="wizardBusy || connectPathChecking" @click="checkConnectPath">{{ connectPathChecking ? '检查中…' : '检查路径' }}</button>
            <button type="button" class="advance-button" :disabled="wizardBusy || connectPathChecking || !wizardChosenRoot" @click="saveConnectPath">保存并连接</button>
          </div>
          <div class="connect-dialog-divider"><span>或</span></div>
          <button type="button" class="ghost-button connect-dialog-browse" :disabled="wizardBusy || connectPathChecking" @click="browseWizardFolder">浏览文件夹…（Windows 目录选择器）</button>
          <p class="connect-dialog-hint">保存并连接后会自动读取本地日线。取消不会更改当前连接。</p>
        </div>
      </div>

      <template v-if="view === 'launcher'">
        <p v-if="wizardError" class="setup-connection-error" role="alert">{{ wizardError }} <button class="data-reread-btn" @click="openWizard">重新选择目录</button></p>
        <p v-if="wizardNote" class="setup-connection-note" role="status">{{ wizardNote }}</p>
        <Launcher ref="launcher" :from-collection="launchRequest" @consumed="launchRequest = undefined" :guide-dates="onboardingTourIndex === 2 && guideChapter === 'training'" :update-notice="updateNotice && !updateNoticeHandled ? updateNotice : null" @created="onCreated" @pending="onPending" @ready="onOnboardingLauncherReady" @open-update-settings="onLauncherUpdateNotice" />
      </template>
      <PendingTraining v-else-if="view === 'pending' && pendingStart" :initial="pendingStart.candidate" @confirmed="onConfirmed" />
      <RecordingLibrary v-else-if="view === 'library'" :items="recentRecordings" :busy="recordingBusy || libraryBusy || !recordingNamespaceReady" :initializing="!recordingNamespaceReady" :error="recordingError" :active-session-ids="activeRecordingIds" :repair-item="recordingRepairItem" @replay="openRecording" @import="importRecording" @remove="removeRecording" @clear="clearRecordings" @repaired="onRecordingRepaired" @close="returnToTraining" />
      <SessionReplay v-else-if="view === 'replay' && replay" :recording="replay" @close="closeReplay" />
      <History v-else-if="view === 'history'" v-model:details="historyDetails" :recordings-ready="recordingNamespaceReady" :initialization-error="envError" @retry-env="reloadEnv" @apply="loadSavedStart" :replay-error="historyReplayError" @create="returnToTraining" @replay-recording="replayRecordingFromHistory" />
      <Rankings v-else-if="view === 'rankings'" @create="returnToTraining" />
      <Training :guide-advance="guideAdvance" v-else-if="view === 'training' && snapshot" ref="trainingRef" :key="snapshot.training.id" :snapshot="snapshot" :recording-options="recordingOptions" @companion-advance="onCompanionAdvance" @ended="onTrainingEnded" @stay-settled="onStaySettled" @open-history="showHistory(true)" @retrained="onTrainingRetrained" />
      <div v-else class="boot-loading">正在连接本地服务…</div>
    </main>

    <UpdateProgressStrip :settings-open="trainingSettingsOpen" @open-settings="onProgressOpenSettings" />
    <UpdateContentDialog v-if="updateContentOpen && updateNotice" :latest-version="updateNotice.latestVersion" :release-notes="updateNotice.releaseNotes" :whats-new-enabled="!trainingInProgress" @update="onUpdateContentUpdate" @later="onUpdateContentLater" @open-whats-new="onUpdateContentWhatsNew" />
    <!-- V14-FORMULA-LOCK-01：训练进行中点公式入口时的提示；训练结束或退出模拟训练模式后自动消失。 -->
    <div v-if="formulaStudioNotice" class="formula-studio-lock-notice" role="alert">
      <span>{{ formulaStudioNotice }}</span>
      <button type="button" aria-label="关闭提示" title="关闭提示" @click="dismissFormulaStudioNotice">×</button>
    </div>

    <!-- V14-ABANDON-FIX-01（P0-2）：结束训练已不再被保存失败卡住，降级提示只在这里如实交代一次。 -->
    <p v-if="trainingEndNotice" class="training-end-notice" role="status">
      <span>{{ trainingEndNotice }}</span>
      <button type="button" @click="trainingEndNotice = ''">知道了</button>
    </p>

    <!-- M9-IDE-02 公式工作台：整页覆盖而非悬浮小窗；不改 view，训练页保持挂载，侧边栏仍可用。 -->
    <!-- 仅引导切章暂存本次编辑器，不写用户公式库；正常关闭/进入训练仍卸载。 -->
    <KeepAlive :include="parkedGuideDraft || (onboardingTourIndex !== null && !trainingInProgress) ? 'FormulaStudio' : []">
    <FormulaStudio v-if="formulaStudioOpen" ref="guideStudio" :chart-context="formulaChartContext" :initial-formula-id="formulaStudioInitialId" :export-allowed="view === 'launcher' && snapshot === null" @close="onFormulaStudioClose" />
    </KeepAlive>

    <!-- 共用设置模态壳挂在 main 之外，避免卸载训练；背景 inert，关闭后还焦点到设置按钮。 -->
    <CompanionPicker v-if="petPrompt" initial />
    <TrainingSettings v-if="trainingSettingsOpen" :initial-section="requestedSettingsSection" :seeded-update-notice="requestedSettingsSection === 'about' ? updateNotice : null" :training-in-progress="trainingInProgress" @tdx-connected="onTdxConnected" @open-migration="migrationWizardOpen = true" @open-whats-new="openWhatsNewHistory" @open-usage-help="openUsageHelp" @open-onboarding-tour="openOnboardingReplay" @close="onSettingsClose" />
    <WhatsNewDialog v-if="whatsNewMode" :entries="whatsNewEntries" :mode="whatsNewMode" :current-version="currentVersion" :last-seen="whatsNewLastSeen" @close="closeWhatsNew" />
    <UsageHelpDialog v-if="usageHelpOpen" @close="closeUsageHelp" />
    <OnboardingTour v-if="onboardingTourVisible" :step-index="onboardingTourIndex ?? 1" :mode="onboardingTourMode" :connected="env?.tdx.connected === true" :motion="tourMotion" @fill="focusLauncherForm" @primary="onOnboardingPrimary" @skip="skipOnboarding" @close="closeOnboardingTour" :chapter="guideChapter" :dimension="launcher?.guideDimension" :ready="launcher?.guideReady" :dates="launcher?.guideDateStep" @dates-confirmed="launcher?.confirmGuideDates()" :problem="launcher?.guideError"
      :studio-step="formulaStudioOpen ? guideStudio?.guideStage : undefined" :invalid="guideStudio?.guideInvalid" :preview-failed="guideStudio?.guideFailed"
      @chapter="switchGuideChapter" />
    <MigrationInlineWizard :open="migrationWizardOpen" @close="closeMigrationWizard" @completed="onMigrationCompleted" />

    <!-- 保存并退出训练器（REL-LAUNCH-UX-01）：保存→协调→排空→端口不可达才算已退出 -->
    <div v-if="exitModalOpen" class="exit-overlay" role="dialog" aria-modal="true" aria-label="退出训练器">
      <div class="exit-panel">
        <template v-if="exitFlow === 'confirm'">
          <h2>保存并退出训练器？</h2>
          <p>未结算的训练进度会保留，不会自动结算或放弃。退出前会等待画线、录像等保存完成；保存失败时可选择不保存退出。</p>
          <div class="exit-actions">
            <button class="exit-primary" @click="beginExit()">保存并退出</button>
            <button class="exit-secondary" @click="beginExit(true)">放弃未保存内容并退出</button>
            <button class="exit-secondary" @click="closeExitFlow">取消</button>
          </div>
        </template>
        <template v-else-if="exitFlow === 'saving'">
          <h2>正在保存…</h2>
          <p>正在等待画线、录像与在途请求保存完成。</p>
        </template>
        <template v-else-if="exitFlow === 'coordinating'">
          <h2>等待其他页面确认…</h2>
          <p>检测到还有 {{ exitRemaining }} 个页面打开。请在其他训练器页面上确认"保存并退出"；若有页面拒绝或未响应，本次退出会自动取消，服务不会停止。</p>
          <div class="exit-actions">
            <button class="exit-secondary" @click="cancelExitCoordination">后台等待</button>
          </div>
        </template>
        <template v-else-if="exitFlow === 'exiting'">
          <h2>正在退出…</h2>
          <p>正在关闭数据写入并等待服务退出（端口、数据库与本机录像保持不变）。</p>
        </template>
        <template v-else-if="exitFlow === 'failed'">
          <h2>退出未完成</h2>
          <p class="exit-error" role="alert">{{ exitReason }}</p>
          <p>服务仍在运行，已保存的内容不会丢失；未保存的部分可以选择放弃后直接退出。</p>
          <div class="exit-actions">
            <button class="exit-primary" @click="beginExit()">重试</button>
            <button class="exit-secondary" @click="beginExit(true)">放弃未保存内容并退出</button>
            <button class="exit-secondary" @click="closeExitFlow">取消</button>
          </div>
        </template>
      </div>
    </div>

    <!-- 其他页面发来的退出请求：确认保存或拒绝（拒绝后发起方会收到取消结果） -->
    <div v-if="pendingExitRequest && !exitModalOpen" class="exit-overlay" role="alertdialog" aria-modal="true" aria-label="另一页面请求退出">
      <div class="exit-panel">
        <h2>另一页面请求退出训练器</h2>
        <p>请先确认本页面的画线、录像已保存，再确认退出；选择拒绝则服务继续运行。</p>
        <div class="exit-actions">
          <button class="exit-primary" @click="confirmPendingExit">保存并退出</button>
          <button class="exit-secondary" @click="refusePendingExit">拒绝</button>
        </div>
      </div>
    </div>

    <!-- 已退出：服务已停止、端口已释放；此页只剩本地内容，可安全关闭 -->
    <div v-if="exitFlow === 'exited'" class="exit-exited-screen" :class="{ 'dark-exited': theme === 'dark' }">
      <div class="exit-exited-panel">
        <h2>训练器已退出</h2>
        <p>服务已正常关闭，端口已释放；训练进度、数据库与本机录像都已保留。</p>
        <p>本页面已与后台断开，可以关闭此标签页。下次双击 Start.cmd 即可继续使用。</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* M6-04：KDJ 开关迁至训练页周期按钮行（Training.vue .indicator-toggles），顶栏按钮与样式移除 */
/* REL-LAUNCH-UX-01 保存并退出：遮罩/面板/已退出页（双主题） */
.product-version { color: var(--text-secondary); font-size: var(--font-size-xs); font-variant-numeric: tabular-nums; white-space: nowrap; }
.exit-overlay { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); display: flex; align-items: center; justify-content: center; z-index: 90; }
.exit-panel { background: var(--surface-background, #fff); color: var(--text-primary, #1e293b); border-radius: 10px; padding: 22px 24px; width: min(440px, calc(100vw - 40px)); box-shadow: 0 18px 48px rgba(15, 23, 42, 0.25); }
.exit-panel h2 { margin: 0 0 10px; font-size: 17px; }
.exit-panel p { margin: 6px 0; font-size: var(--font-size-md); line-height: 1.6; color: var(--text-secondary, #475569); }
.exit-panel .exit-error { color: #a03030; font-weight: 600; }
:global(body.dark .exit-panel .exit-error) { color: #e0a0a0; }
.exit-actions { display: flex; gap: 10px; margin-top: 16px; }
.exit-primary { border: 1px solid #1f7a93; background: #1f7a93; color: #fff; border-radius: 4px; padding: 7px 16px; cursor: pointer; }
.exit-primary:hover { filter: brightness(1.08); }
.exit-secondary { border: 1px solid var(--surface-border, #dfe5eb); background: transparent; color: inherit; border-radius: 4px; padding: 7px 16px; cursor: pointer; }
.exit-exited-screen { position: fixed; inset: 0; background: var(--surface-background, #f6f8fa); color: var(--text-primary, #1e293b); display: flex; align-items: center; justify-content: center; z-index: 100; }
.exit-exited-panel { text-align: center; max-width: 560px; padding: 24px; }
.exit-exited-panel h2 { margin: 0 0 12px; font-size: 20px; color: var(--text-primary, #1e293b); }
.exit-exited-panel p { margin: 6px 0; font-size: var(--font-size-md); line-height: 1.7; color: var(--text-secondary, #475569); }
.exit-exited-screen.dark-exited { background: #202020; color: #e4e4e4; }
.exit-exited-screen.dark-exited .exit-exited-panel h2 { color: #e4e4e4; }
.exit-exited-screen.dark-exited .exit-exited-panel p { color: #b8b8b8; }
.picker-blocker { position: fixed; inset: 0; z-index: 120; display: grid; place-items: center; background: rgba(15, 23, 42, .48); }
.picker-blocker-panel { width: min(440px, calc(100vw - 40px)); padding: 22px 24px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 8px; background: var(--surface-background, #fff); color: var(--text-primary, #1c2733); box-shadow: 0 18px 48px rgba(0, 0, 0, .25); }
.picker-blocker-panel h2 { margin: 0 0 10px; font-size: 17px; }
.picker-blocker-panel p { margin: 6px 0; line-height: 1.6; color: var(--text-secondary, #51637a); }
.picker-blocker-hint { display: block; margin-top: 12px; color: var(--text-muted, #7b8794); font-size: var(--font-size-sm); }
/* SETUP-PASTE-01：连接通达信弹层（手动粘贴路径 / 目录选择器） */
.connect-dialog { position: fixed; inset: 0; z-index: 121; display: grid; place-items: center; background: rgba(15, 23, 42, .48); }
.connect-dialog-panel { width: min(520px, calc(100vw - 40px)); max-height: calc(100vh - 40px); overflow: auto; padding: 20px 22px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 10px; background: var(--surface-background, #fff); color: var(--text-primary, #25364b); box-shadow: 0 18px 48px #0006; }
.connect-dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.connect-dialog-head h2 { margin: 0; font-size: 17px; }
.connect-dialog-note { margin: 8px 0 14px; font-size: var(--font-size-sm); line-height: 1.6; color: var(--text-secondary, #51637a); }
.connect-dialog-label { display: block; margin-bottom: 6px; font-size: var(--font-size-md); font-weight: 600; }
.connect-dialog input[type="text"] { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid var(--surface-border, #d8e0e8); border-radius: 5px; background: transparent; color: inherit; font-family: inherit; }
.connect-dialog-error { margin: 8px 0 0; font-size: var(--font-size-sm); color: #d24b4b; line-height: 1.5; overflow-wrap: anywhere; }
.connect-dialog-ok { margin: 8px 0 0; font-size: var(--font-size-sm); color: #2e7c8c; line-height: 1.5; overflow-wrap: anywhere; }
.connect-dialog-actions { display: flex; gap: 10px; margin-top: 12px; }
.connect-dialog-divider { display: flex; align-items: center; gap: 10px; margin: 16px 0 12px; color: var(--text-muted, #7b8794); font-size: var(--font-size-sm); }
.connect-dialog-divider::before, .connect-dialog-divider::after { content: ""; flex: 1; border-top: 1px solid var(--surface-border, #dfe5eb); }
.connect-dialog-browse { width: 100%; }
.connect-dialog-hint { margin: 12px 0 0; font-size: var(--font-size-xs); color: var(--text-muted, #7b8794); line-height: 1.6; }
:global(body.dark .connect-dialog) { background: rgba(0, 0, 0, .68); }
:global(body.dark .connect-dialog-panel) { background: #1b1b1b; border-color: #383838; color: #e5e7eb; }
:global(body.dark .connect-dialog input[type="text"]) { border-color: #383838; }
:global(body.dark .picker-blocker){ background: rgba(0, 0, 0, .68); }

/* SETUP-01 首次接入向导：跟随训练器面板风格（双主题，不引外部样式） */
.setup-wizard { margin: 10px 28px 0; padding: 14px 16px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 8px; font-size: var(--font-size-sm); }
.setup-wizard-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.setup-wizard-head h2 { margin: 0; font-size: 15px; }
.setup-wizard-sub { margin: 4px 0 8px; color: #64748b; }
:global(body.dark .setup-wizard-sub){ color: #94a3b8; }
.setup-wizard-close { border: none; background: transparent; color: inherit; font-size: var(--font-size-md); cursor: pointer; padding: 2px 6px; }
.setup-wizard-error { border: 1px solid #e5b4b4; background: #fdf1f1; color: #a03030; border-radius: 4px; padding: 6px 10px; margin: 6px 0; }
:global(body.dark .setup-wizard-error){ border-color: #6b2c2c; background: #2c1414; color: #e0a0a0; }
.setup-wizard-note { margin: 4px 0; color: #2b8b99; }
:global(body.dark .setup-wizard-note){ color: #7ec8d8; }
.setup-wizard-found, .setup-wizard-candidate { display: flex; align-items: center; gap: 12px; border: 1px solid #bfe0d2; background: #f2faf6; border-radius: 6px; padding: 10px 12px; margin: 6px 0; }
:global(body.dark .setup-wizard-found), :global(body.dark .setup-wizard-candidate){ border-color: #2b5c49; background: #14271f; }
.setup-wizard-ok-dot { width: 8px; height: 8px; border-radius: 50%; background: #1f9d61; flex: none; }
.setup-wizard-found-text, .setup-wizard-candidate-text { display: grid; gap: 2px; flex: 1; min-width: 0; }
.setup-wizard-path { color: #64748b; word-break: break-all; font-variant-numeric: tabular-nums; }
:global(body.dark .setup-wizard-path){ color: #94a3b8; }
.setup-wizard-primary { border: 1px solid #1f7a93; background: #1f7a93; color: #fff; border-radius: 4px; padding: 6px 14px; cursor: pointer; white-space: nowrap; }
.setup-wizard-primary:disabled { opacity: 0.55; cursor: default; }
.setup-wizard-secondary { border: 1px solid #94bec5; background: transparent; color: #1c6076; border-radius: 4px; padding: 6px 12px; cursor: pointer; }
.setup-wizard-secondary:disabled { opacity: 0.55; cursor: default; }
:global(body.dark .setup-wizard-secondary){ border-color: var(--surface-border); color: var(--text-secondary, #cbd5e1); }
.setup-wizard-link { border: none; background: transparent; color: #2b8b99; cursor: pointer; padding: 2px 0; font-size: var(--font-size-sm); }
:global(body.dark .setup-wizard-link){ color: #7ec8d8; }
.setup-wizard-actions { display: flex; gap: 10px; flex-wrap: wrap; margin: 8px 0; }
.setup-wizard-manual { display: flex; gap: 8px; margin: 8px 0; }
.setup-wizard-manual input { flex: 1; min-width: 0; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 4px; padding: 6px 8px; background: transparent; color: inherit; font-size: var(--font-size-sm); }
.setup-wizard-problems { margin: 6px 0; padding-left: 18px; color: #a03030; display: grid; gap: 2px; }
:global(body.dark .setup-wizard-problems){ color: #e0a0a0; }
.setup-wizard-suggestions { display: grid; gap: 6px; margin: 8px 0; }
.setup-wizard-suggestion { text-align: left; border: 1px solid var(--surface-border, #dfe5eb); background: transparent; color: inherit; border-radius: 4px; padding: 8px 10px; cursor: pointer; word-break: break-all; }
.setup-wizard-suggestion:hover { border-color: #94bec5; }
.setup-wizard-offline-hint { margin-top: 10px; }

/* DATA-05：unknown 状态与常驻"重新读取"入口的顶栏样式（双主题；styles.css 未动） */
.data-status-unknown { display: inline-flex; align-items: center; gap: 5px; color: #8a6d1d; font-size: var(--font-size-xs); white-space: nowrap; font-variant-numeric: tabular-nums; }
/* PORT-01：默认端口不可用自动改用邻近端口的常驻提示（双主题；信息级样式，非错误） */
.port-fallback-note { margin: 12px 30px 0; padding: 8px 14px; background: #eef6fb; border: 1px solid #bcd8e8; color: #1c6076; font-size: var(--font-size-sm); border-radius: 4px; }
:global(body.dark .port-fallback-note){ background: #1b2833; border-color: #2f4a5c; color: #9ec5da; }
:global(body.dark .data-status-unknown){ color: #d9b45c; }
.data-reread-btn { height: 22px; padding: 0 8px; border-radius: 3px; border: 1px solid #d8e0e8; background: transparent; color: #51637a; font-size: var(--font-size-xs); white-space: nowrap; cursor: pointer; }
.data-reread-btn:hover { border-color: #94bec5; color: #1c6076; }
:global(body.dark .data-reread-btn){ border-color: var(--surface-border); color: var(--text-secondary); }
:global(body.dark .data-reread-btn:hover){ border-color: #969696; color: #ffffff; }

/* V14-FORMULA-LOCK-01：训练进行中禁用公式 IDE 的入口态与提示条（双主题） */
.rail-item.locked { opacity: .55; cursor: not-allowed; }
.formula-studio-lock-notice { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 95; display: flex; align-items: center; gap: 10px; margin: 0; padding: 8px 10px 8px 14px; max-width: min(600px, calc(100vw - 40px)); border: 1px solid var(--surface-border, #dfe5eb); border-radius: 6px; background: var(--surface-background, #fff); color: var(--text-primary, #1e293b); font-size: var(--font-size-sm); line-height: 1.5; box-shadow: 0 8px 24px rgba(15, 23, 42, .18); }
.formula-studio-lock-notice button { flex: 0 0 24px; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: inherit; font-size: 18px; line-height: 1; }
.formula-studio-lock-notice button:hover { background: var(--surface-hover); }
.formula-studio-lock-notice button:focus-visible { outline: 2px solid var(--focus-ring-color); outline-offset: 1px; }
:global(body.dark .formula-studio-lock-notice) { background: #1b1b1b; border-color: #383838; color: #e5e7eb; }

/* V14-ABANDON-FIX-01（P0-2）：结束训练后的非阻断保存提示；不遮罩、不拦点击（双主题） */
.training-end-notice { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 95; display: flex; align-items: center; gap: 10px; margin: 0; padding: 8px 12px; max-width: min(680px, calc(100vw - 40px)); border: 1px solid var(--surface-border, #dfe5eb); border-radius: 6px; background: var(--surface-background, #fff); color: var(--text-primary, #1e293b); font-size: var(--font-size-sm); line-height: 1.5; box-shadow: 0 8px 24px rgba(15, 23, 42, .18); }
.training-end-notice button { flex: none; border: 1px solid var(--surface-border, #dfe5eb); background: transparent; color: inherit; border-radius: 4px; padding: 2px 8px; cursor: pointer; font-size: var(--font-size-sm); }
:global(body.dark .training-end-notice) { background: #1b1b1b; border-color: #383838; color: #e5e7eb; }

.recording-library { margin: 10px 28px 0; padding: 10px 14px; border: 1px solid var(--surface-border, #dfe5eb); border-radius: 8px; font-size: var(--font-size-sm); }
.recording-import { display: inline-flex; position: relative; align-items: center; border: 1px solid #94bec5; padding: 8px 12px; border-radius: 4px; cursor: pointer; color: #2b8b99; }
.recording-import input { position: absolute; opacity: 0; inset: 0; width: 100%; height: 100%; cursor: pointer; }
.recording-import:focus-within { outline: 2px solid #2b8b99; outline-offset: 2px; }
.recording-library-page { overflow-y: auto; max-height: calc(100dvh - 58px); padding: 20px; }
.recording-library-page header { display: flex; align-items: center; justify-content: space-between; gap: 20px; }
.recording-library-page h1 { margin: 0; font-size: 22px; }
.recording-library-page h2 { margin-top: 24px; font-size: var(--font-size-xl); }
.recording-history-list { display: grid; gap: 8px; }
.recording-store-note { margin: 6px 0 0; color: var(--text-secondary, #6b7c8d); font-size: var(--font-size-sm); line-height: 1.5; }
.recording-history-item { display: flex; justify-content: space-between; gap: 12px; border: 1px solid var(--surface-border, #dfe5eb); padding: 14px; background: transparent; color: inherit; text-align: left; }

/* V14-UPDATE-GLOBAL-01：侧栏常驻更新入口与新版提示红点。 */
.update-entry { position: relative; }
.update-entry.has-update { color: var(--color-accent); }
.update-entry-dot { position: absolute; top: 7px; right: 9px; width: 6px; height: 6px; box-sizing: border-box; border: 1px solid var(--material-nav-bg); border-radius: 50%; background: #d24b4b; }
:global(body.dark .update-entry.has-update) { color: var(--color-accent); }
:global(body.dark .update-entry-dot) { border-color: var(--material-nav-bg); background: #e0a0a0; }
</style>
