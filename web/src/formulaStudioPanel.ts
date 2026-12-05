import { ref } from 'vue'

/**
 * 公式工作台的打开状态（M9-IDE-02）。
 *
 * 工作台是覆盖在整页之上的独立界面，侧边栏保持可见可点；训练页因此不会被卸载，
 * 训练进度、周期、图表位置都不受打开工作台影响。
 */
export const formulaStudioOpen = ref(false)
export const formulaStudioInitialId = ref<number | null>(null)

export function openFormulaStudio(initialFormulaId: number | null = null): void {
  formulaStudioInitialId.value = initialFormulaId
  formulaStudioOpen.value = true
}

export function closeFormulaStudio(): void {
  formulaStudioOpen.value = false
  formulaStudioInitialId.value = null
}

/** 侧边栏切换其它视图前先收起工作台，避免盖住新页面。 */
export function dismissFormulaStudio(): void {
  if (formulaStudioOpen.value) closeFormulaStudio()
}
