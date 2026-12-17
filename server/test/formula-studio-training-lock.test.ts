import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FORMULA_STUDIO_NOTICE_TIMEOUT_MS,
  FORMULA_STUDIO_TRAINING_LOCK_NOTICE,
  dismissFormulaStudio,
  dismissFormulaStudioNotice,
  closeFormulaStudio,
  formulaStudioInitialId,
  formulaStudioLocked,
  formulaStudioNotice,
  formulaStudioOpen,
  openFormulaStudio,
  setFormulaStudioLocked,
} from '../../web/src/formulaStudioPanel'

// V14-FORMULA-LOCK-01（用户 2026-12-07 拍板）：训练过程中不能使用公式 IDE，
// 只能训练结束后或退出模拟训练模式之后使用；预览入口随公式 IDE 一并关闭。
// 行为断言直接驱动真实的 web/src/formulaStudioPanel.ts 单例；接线断言锁住入口与锁定来源。

const webRoot = new URL('../../web/src/', import.meta.url)
const appPath = new URL('../../web/src/App.vue', import.meta.url)
const trainingPath = new URL('../../web/src/views/Training.vue', import.meta.url)
const settingsPath = new URL('../../web/src/components/TrainingSettings.vue', import.meta.url)

async function webSources(): Promise<string[]> {
  const root = fileURLToPath(webRoot)
  const names = await readdir(root, { recursive: true })
  return names
    .map(name => String(name).replace(/\\/g, '/'))
    .filter(name => /\.(ts|vue)$/.test(name))
    .sort()
}

describe('V14-FORMULA-LOCK-01 训练进行中禁用公式 IDE', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setFormulaStudioLocked(false)
    closeFormulaStudio()
  })
  afterEach(() => vi.useRealTimers())

  it('训练进行中拒绝打开公式 IDE 并给出明确提示', () => {
    setFormulaStudioLocked(true)
    expect(openFormulaStudio()).toBe(false)
    expect(formulaStudioOpen.value).toBe(false)
    expect(formulaStudioNotice.value).toBe(FORMULA_STUDIO_TRAINING_LOCK_NOTICE)
    expect(formulaStudioNotice.value).toContain('训练结束后或退出模拟训练模式后才能使用公式 IDE')
  })

  it('提示 6 秒后消失', () => {
    setFormulaStudioLocked(true)
    openFormulaStudio()
    expect(formulaStudioNotice.value).toBe(FORMULA_STUDIO_TRAINING_LOCK_NOTICE)
    vi.advanceTimersByTime(FORMULA_STUDIO_NOTICE_TIMEOUT_MS - 1)
    expect(formulaStudioNotice.value).toBe(FORMULA_STUDIO_TRAINING_LOCK_NOTICE)
    vi.advanceTimersByTime(1)
    expect(formulaStudioNotice.value).toBe('')
  })

  it('重复点击重新开始 6 秒计时', () => {
    setFormulaStudioLocked(true)
    openFormulaStudio()
    vi.advanceTimersByTime(FORMULA_STUDIO_NOTICE_TIMEOUT_MS - 1000)
    openFormulaStudio()
    vi.advanceTimersByTime(FORMULA_STUDIO_NOTICE_TIMEOUT_MS - 1)
    expect(formulaStudioNotice.value).toBe(FORMULA_STUDIO_TRAINING_LOCK_NOTICE)
    vi.advanceTimersByTime(1)
    expect(formulaStudioNotice.value).toBe('')
  })

  it('手动关闭提示并清理定时器', () => {
    setFormulaStudioLocked(true)
    openFormulaStudio()
    dismissFormulaStudioNotice()
    vi.advanceTimersByTime(FORMULA_STUDIO_NOTICE_TIMEOUT_MS)
    expect(formulaStudioNotice.value).toBe('')
  })

  it('其它侧边栏视图清理提示', () => {
    setFormulaStudioLocked(true)
    openFormulaStudio()
    dismissFormulaStudio()
    expect(formulaStudioNotice.value).toBe('')
  })

  it('训练进行中不留下草稿公式，也不渲染公式工作台', () => {
    setFormulaStudioLocked(true)
    expect(openFormulaStudio(42)).toBe(false)
    expect(formulaStudioOpen.value).toBe(false)
    expect(formulaStudioInitialId.value).toBeNull()
  })

  it('训练结束或退出模拟训练模式后恢复可用且不留残留禁用', () => {
    setFormulaStudioLocked(true)
    expect(openFormulaStudio()).toBe(false)
    setFormulaStudioLocked(false)
    expect(formulaStudioLocked.value).toBe(false)
    expect(formulaStudioNotice.value).toBe('')
    expect(openFormulaStudio()).toBe(true)
    expect(formulaStudioOpen.value).toBe(true)
    closeFormulaStudio()
    expect(formulaStudioOpen.value).toBe(false)
  })

  it('训练开始时若公式工作台仍开着，立即收起', () => {
    setFormulaStudioLocked(false)
    expect(openFormulaStudio()).toBe(true)
    expect(formulaStudioOpen.value).toBe(true)
    setFormulaStudioLocked(true)
    expect(formulaStudioOpen.value).toBe(false)
    expect(formulaStudioInitialId.value).toBeNull()
  })

  it('锁定只由训练状态为 running 决定，与当前视图无关', async () => {
    const app = await readFile(appPath, 'utf8')
    expect(app).toMatch(/const trainingInProgress = computed\(\(\) => snapshot\.value\?\.training\.status === 'running'\)/)
    expect(app).toMatch(/setFormulaStudioLocked\(trainingInProgress\.value\)/)
    expect(app).not.toMatch(/setFormulaStudioLocked\([^)]*view\.value/)
  })

  it('侧边栏公式入口在训练进行中不可用并带上提示', async () => {
    const app = await readFile(appPath, 'utf8')
    expect(app).toMatch(/:aria-disabled="formulaStudioLocked \? 'true' : 'false'"/)
    expect(app).toMatch(/:title="formulaStudioLocked \? FORMULA_STUDIO_TRAINING_LOCK_NOTICE : '公式工作台（写法与指标切换）'"/)
    expect(app).toMatch(/function onFormulaRailClick\(\): void \{[\s\S]*?openFormulaStudio\(\)/)
  })

  it('提示在页面上可见', async () => {
    const app = await readFile(appPath, 'utf8')
    expect(app).toMatch(/v-if="formulaStudioNotice"[^>]*role="alert"/)
    expect(app).toMatch(/\{\{ formulaStudioNotice \}\}/)
  })

  it('仓库里只有侧边栏一个打开公式 IDE 的入口', async () => {
    const callers: string[] = []
    for (const name of await webSources()) {
      if (name === 'formulaStudioPanel.ts') continue
      const source = await readFile(new URL(name, webRoot), 'utf8')
      if (/openFormulaStudio\(/.test(source)) callers.push(name)
    }
    expect(callers).toEqual(['App.vue'])
    const training = await readFile(trainingPath, 'utf8')
    const settings = await readFile(settingsPath, 'utf8')
    expect(training).not.toMatch(/openFormulaStudio|<FormulaStudio/)
    expect(settings).not.toMatch(/openFormulaStudio|<FormulaStudio|FormulaSettings/)
  })

  it('预览入口只存在于公式 IDE 内，训练中随 IDE 一并关闭', async () => {
    const app = await readFile(appPath, 'utf8')
    expect(app).toMatch(/<FormulaStudio v-if="formulaStudioOpen"/)
    expect(app).not.toMatch(/<FormulaPreviewWindow|<FormulaPlotPreview|<FormulaExportCompare/)
    const hosts: string[] = []
    for (const name of await webSources()) {
      const source = await readFile(new URL(name, webRoot), 'utf8')
      if (/<FormulaPreviewWindow|<FormulaPlotPreview|<FormulaExportCompare/.test(source)) hosts.push(name)
    }
    // FormulaSettings.vue 是无引用的历史组件，其预览按钮不可达；其余宿主都在公式 IDE 内。
    expect(hosts.sort()).toEqual(['components/FormulaExportCompare.vue', 'components/FormulaSettings.vue', 'components/FormulaStudio.vue'])
  })
})
