import { ref } from 'vue'

/**
 * 公式工作台的打开状态（M9-IDE-02）。
 *
 * 工作台是覆盖在整页之上的独立界面，侧边栏保持可见可点；训练页因此不会被卸载，
 * 训练进度、周期、图表位置都不受打开工作台影响。
 */
export const formulaStudioOpen = ref(false)
export const formulaStudioInitialId = ref<number | null>(null)

/**
 * 训练进行中的锁定态（V14-FORMULA-LOCK-01，用户 2026-12-07 拍板）：
 * 训练过程中不能使用公式 IDE，只能在训练结束后或退出模拟训练模式之后使用。
 * 预览入口都在公式 IDE 内，随工作台一并关闭，不额外限制预览本身。
 */
export const FORMULA_STUDIO_TRAINING_LOCK_NOTICE = '训练进行中不能使用公式 IDE；训练结束后或退出模拟训练模式后才能使用公式 IDE。'
export const FORMULA_STUDIO_NOTICE_TIMEOUT_MS = 6000
export const formulaStudioLocked = ref(false)
export const formulaStudioNotice = ref('')
let formulaStudioNoticeTimer: ReturnType<typeof setTimeout> | undefined

export function dismissFormulaStudioNotice(): void {
  if (formulaStudioNoticeTimer !== undefined) clearTimeout(formulaStudioNoticeTimer)
  formulaStudioNoticeTimer = undefined
  formulaStudioNotice.value = ''
}

function showFormulaStudioNotice(): void {
  dismissFormulaStudioNotice()
  formulaStudioNotice.value = FORMULA_STUDIO_TRAINING_LOCK_NOTICE
  formulaStudioNoticeTimer = setTimeout(dismissFormulaStudioNotice, FORMULA_STUDIO_NOTICE_TIMEOUT_MS)
}

/**
 * 训练状态变化时由 App 同步：锁定时立即收起仍开着的工作台，
 * 解锁（训练结束或退出模拟训练模式）时清掉提示，不留残留禁用。
 */
export function setFormulaStudioLocked(locked: boolean): void {
  formulaStudioLocked.value = locked
  if (locked) {
    if (formulaStudioOpen.value) closeFormulaStudio()
  } else {
    dismissFormulaStudioNotice()
  }
}

/** 打开工作台；训练进行中拒绝打开并留下提示，返回是否真的打开。 */
export function openFormulaStudio(initialFormulaId: number | null = null): boolean {
  if (formulaStudioLocked.value) {
    formulaStudioInitialId.value = null
    showFormulaStudioNotice()
    return false
  }
  dismissFormulaStudioNotice()
  formulaStudioInitialId.value = initialFormulaId
  formulaStudioOpen.value = true
  return true
}

export function closeFormulaStudio(): void {
  dismissFormulaStudioNotice()
  formulaStudioOpen.value = false
  formulaStudioInitialId.value = null
}

/** 侧边栏切换其它视图前先收起工作台，避免盖住新页面。 */
export function dismissFormulaStudio(): void {
  if (formulaStudioOpen.value) closeFormulaStudio()
  else dismissFormulaStudioNotice()
}
