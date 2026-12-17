import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

async function read(relative: string): Promise<string> {
  return readFile(new URL('../../' + relative, import.meta.url), 'utf8')
}

// V14-UI-FEEDBACK-01：业务接线契约。
// 关键错误必须留在页面 role=alert；训练态不弹 toast；确认框只走统一入口。
describe('V14-UI-FEEDBACK-01 usage contract', () => {
  it('routes the three native confirms through confirmAction', async () => {
    const history = await read('web/src/views/History.vue')
    const training = await read('web/src/views/Training.vue')
    const chart = await read('web/src/components/KlineChart.vue')
    for (const [name, source] of [['History', history], ['Training', training], ['KlineChart', chart]] as const) {
      expect(source, name + ' must import confirmAction').toMatch(/import \{ confirmAction \} from '\.\.\/confirm'/)
      expect(source, name + ' must not use window.confirm').not.toMatch(/window\.confirm/)
    }
    expect(history).toMatch(/confirmAction\(/)
    expect(training).toMatch(/confirmAction\(/)
    expect(chart).toMatch(/await confirmAction\(/)
  })

  it('confirms settings updates through the in-app dialog', async () => {
    const settings = await read('web/src/components/TrainingSettings.vue')
    expect(settings).toContain("import { confirmAction } from '../confirm'")
    expect(settings).not.toMatch(/window.confirm/)
    expect(settings).toContain('await confirmAction(')
    expect(settings).toContain("message: '将下载新版本并自动重启训练器，更新过程中请勿关闭窗口。确定继续？'")
  })

  it('keeps settings errors in alerts and sends transient success feedback to toasts', async () => {
    const settings = await read('web/src/components/TrainingSettings.vue')
    expect(settings).toContain("import { displayError } from '../errorText'")
    expect(settings).not.toMatch(/error instanceof Error\s*\?\s*error\.message/)
    expect(settings).toContain("checkErrorText.value = displayError(error, '无法连接更新服务，请稍后重试')")
    expect(settings).toContain("applyGuardMessage.value = displayError(error, '更新失败，请稍后重试')")
    expect(settings).toContain('role="alert"')
    expect(settings).toContain("import { showToast } from '../toast'")
    for (const message of [
      '已保存：新默认将应用于之后新建的训练，当前训练不受影响',
      '快捷键已保存',
      '已保存，重启训练器后生效',
      '已切换到新的通达信目录',
      '更新源已保存，下次检查更新生效',
      '已打开操作日志目录',
    ]) {
      expect(settings).toContain(`showToast('${message}')`)
    }
    expect(settings).toContain('showToast(DIAG_COPY_DONE_TEXT)')
  })

  it('never toasts from the training view or the chart', async () => {
    const training = await read('web/src/views/Training.vue')
    const chart = await read('web/src/components/KlineChart.vue')
    for (const [name, source] of [['Training', training], ['KlineChart', chart]] as const) {
      expect(source, name + ' must not import toast').not.toMatch(/from '\.\.\/toast'/)
      expect(source, name + ' must not call showToast').not.toMatch(/showToast\s*\(/)
    }
  })

  it('uses toast for transient operation feedback on history and recording export', async () => {
    const history = await read('web/src/views/History.vue')
    const library = await read('web/src/components/RecordingLibrary.vue')
    expect(history).toMatch(/import \{ showToast \} from '\.\.\/toast'/)
    expect(history).toMatch(/showToast\(.*已删除/)
    expect(history).toMatch(/showToast\('录像已导出'\)/)
    expect(library).toMatch(/import \{ showToast \} from '\.\.\/toast'/)
    expect(library).toMatch(/showToast\(/)
    expect(library).toMatch(/已导出/)
  })

  it('keeps critical errors in page alerts instead of toasts', async () => {
    for (const path of [
      'web/src/views/History.vue',
      'web/src/views/Training.vue',
      'web/src/components/KlineChart.vue',
      'web/src/components/FormulaStudio.vue',
    ]) {
      const source = await read(path)
      expect(source, path + ' must keep role=alert').toMatch(/role="alert"/)
    }
  })

  it('does not import toast/confirm stores from host components', async () => {
    for (const path of [
      'web/src/views/History.vue',
      'web/src/views/Training.vue',
      'web/src/components/KlineChart.vue',
      'web/src/components/FormulaStudio.vue',
      'web/src/components/RecordingLibrary.vue',
    ]) {
      const source = await read(path)
      expect(source, path + ' must use the single entry').not.toMatch(/from '.*(?:ToastHost|ConfirmDialogHost)\.vue'/)
    }
  })
})
