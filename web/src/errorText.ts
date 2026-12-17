// 用户可见错误的人话映射（V14-UI-FEEDBACK-01）。零依赖，供页面 catch 统一调用。
const FALLBACK_TEXT = '操作失败，请重试'
const NETWORK_TEXT = '无法连接本地服务，请确认训练器仍在运行'
const CJK = /[\u3400-\u9fff]/
const HTTP_FAILURE = /^请求失败（(\d{3})）$/

export const ERROR_CODE_TEXT: Record<string, string> = {
  HISTORY_ACTIVE_TRAINING: '当前有进行中的训练，结束当前训练后可查看历史',
  ACTIVE_TRAINING: '请先结束当前训练',
  RANGE_PREVIEW_STALE: '训练范围预览已过期，请重新生成范围预览',
  SERVER_DRAINING: '训练器正在退出，请稍后重试',
  CLIENT_UPGRADE_REQUIRED: '页面版本已过期，请刷新页面（F5）后重试',
  SESSION_TOKEN_INVALID: '页面会话已失效，请刷新页面后重试',
  LIFECYCLE_UNAVAILABLE: '当前运行方式不支持退出协调，请直接关闭窗口',
  CONTROL_BUSY: '已有一个重启流程在进行中，请稍候',
  CONTROL_CLOSING: '训练器正在关闭，请稍候',
  CONTROL_NOT_PREPARED: '重启尚未准备好，请先保存设置后再试',
  DRAIN_TIMEOUT: '等待其他页面确认超时，请稍后重试',
  SETUP_RESTART_UNAVAILABLE: '当前运行方式不支持自动重启，请手动重启训练器',
  SETUP_SOURCE_EXPLICIT: '行情目录由环境变量或配置文件指定，保存的选择不会生效',
  SETUP_SAVE_MISMATCH: '请先保存该目录，再执行生效',
  UPDATE_NOT_PACKAGED: '当前为开发/源码运行，请使用发布包更新',
  UPDATE_IN_PROGRESS: '更新已在进行中，请查看更新进度',
  UPDATE_NOT_AVAILABLE: '当前已是最新版本，无需更新',
  UPDATE_SOURCE_NO_DATA_DIR: '当前运行方式无法保存更新源设置',
  NOT_PARTICIPATING: '本页面不在本次退出协调范围内',
  LOCAL_HOST_REQUIRED: '训练器仅接受本机地址访问',
  LOCAL_ORIGIN_REQUIRED: '此请求不来自训练器页面，请从训练器页面重试',
  TDX_NOT_FOUND: '还没有连接通达信目录，请先选择通达信安装目录',
}

function messageOf(error: unknown): string {
  if (typeof error === 'string') return error
  if (error !== null && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return ''
}

export function errorCodeOf(error: unknown): string | undefined {
  if (typeof error === 'string') return ERROR_CODE_TEXT[error] !== undefined ? error : undefined
  if (error !== null && typeof error === 'object') {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && code.trim() !== '') return code.trim()
  }
  return undefined
}

export function isTechnicalMessage(message: string): boolean {
  const text = message.trim()
  if (text === '') return true
  return !CJK.test(text)
}

export function displayError(error: unknown, fallback: string): string {
  const safeFallback = fallback.trim() || FALLBACK_TEXT
  const code = errorCodeOf(error)
  const message = messageOf(error).trim()
  if (message !== '') {
    const http = HTTP_FAILURE.exec(message)
    if (http) {
      const status = Number(http[1])
      return status >= 500 ? '本地服务暂时不可用，请稍后重试（HTTP ' + status + '）' : safeFallback
    }
    if (CJK.test(message)) return message
    if (/^(?:failed to fetch|fetch failed|networkerror|load failed|network request failed)$/i.test(message)) return NETWORK_TEXT
    if (/^(?:aborterror|the operation was aborted)/i.test(message)) return safeFallback
  }
  if (code !== undefined && ERROR_CODE_TEXT[code]) return ERROR_CODE_TEXT[code]
  if (/tdx directory not found/i.test(message)) return ERROR_CODE_TEXT.TDX_NOT_FOUND
  return safeFallback
}
