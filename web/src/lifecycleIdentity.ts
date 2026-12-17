// EXIT-SESSION-RACE-01：退出会话的窗口维度身份。
//
// 根因：服务端登记会话后，若页面在收到回包前刷新，服务端已登记的会话既没被页面持有，
// 也没进任何可回收的位置，退出协调把它当成"另一个页面"一直等待。
//
// 修复口径（客户端侧）：
//  1) 每个顶层窗口一把 windowKey（幂等键，只标识窗口，不承载权限）；
//  2) 每次文档加载一个 instanceId（标识这次文档），服务端据此判断注销是否仍属当前持有者；
//  3) 复制标签页会继承 sessionStorage：继承来的 windowKey 属于原窗口，必须识别为
//     "另一个窗口"并另起一把键，否则两个窗口共用一个会话，退出协调会把它们当成一个页面。
//     识别办法与录制续录同源：navigator.locks 的独占租约（跨标签唯一、随标签关闭释放）。
const WINDOW_KEY_STORAGE = 'trainer.lifecycle.windowKey'
const LOCK_NAME_PREFIX = 'trainer.lifecycle.window.'
// 刷新时旧文档的租约释放与新文档的租约申请之间可能相差毫秒级：抢不到时短暂重试，
// 避免把"同一窗口刷新"误判成"复制标签页"（误判会另起新键，留下幽灵会话）。
const LEASE_RETRY_DELAYS_MS = [60, 120, 200, 300, 400]

/** 顶层窗口幂等键：同窗口刷新不变，复制标签页另起一把。 */
export interface LifecycleWindowIdentity {
  windowKey: string
  instanceId: string
  /**
   * 本次加载是否独占该窗口身份。
   * false 表示这把键原属另一个仍存活的窗口（复制标签页继承了 sessionStorage）：
   * 继承来的会话属于原窗口，本窗口必须另起独立会话。
   */
  ownsWindow: boolean
  /**
   * 抢不到租约时的原键：上报服务端按原键回收/复用其残留会话。
   * 不再由客户端静默换键——那会让旧会话留在活跃集合里成为幽灵页面，退出协调会一直等它。
   */
  reclaimWindowKey?: string
}

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** 落盘服务端实际登记用的窗口键（服务端另发键时调用）。 */
export function writeStoredLifecycleWindowKey(key: string): void {
  writeStoredWindowKey(key)
}

function readStoredWindowKey(): string | null {
  try {
    const stored = sessionStorage.getItem(WINDOW_KEY_STORAGE)
    return stored && stored.length > 0 ? stored : null
  } catch {
    return null
  }
}

function writeStoredWindowKey(key: string): void {
  try {
    sessionStorage.setItem(WINDOW_KEY_STORAGE, key)
  } catch {
    /* 存储不可用时只用内存中的键：本次页面生命周期内仍然幂等 */
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}


/**
 * 锁提供者：生产用 navigator.locks；测试可注入"总是被占用"的假锁来触发抢不到租约的分支。
 * 注入点只影响测试，生产路径恒为 navigator.locks。
 */
export interface LifecycleLockProvider {
  request(name: string, options: { ifAvailable?: boolean }, callback: (lock: unknown | null) => unknown): Promise<unknown>
}

let lockProviderOverride: LifecycleLockProvider | null = null

/** 仅供测试注入锁占用；传 null 恢复默认 navigator.locks。 */
export function setLifecycleLockProvider(provider: LifecycleLockProvider | null): void {
  lockProviderOverride = provider
}

function currentLockProvider(): LifecycleLockProvider | null {
  if (lockProviderOverride) return lockProviderOverride
  if (typeof navigator === 'undefined' || !navigator.locks) return null
  return navigator.locks as unknown as LifecycleLockProvider
}

/** 尝试一次独占租约：拿到即持有到页面结束（页面销毁时浏览器自动释放）。 */
function tryAcquireWindowLease(key: string): Promise<boolean> {
  const provider = currentLockProvider()
  if (!provider) return Promise.resolve(true)
  const name = `${LOCK_NAME_PREFIX}${key}`
  return new Promise<boolean>(resolve => {
    let settled = false
    void provider.request(name, { ifAvailable: true }, lock => {
      if (!settled) {
        settled = true
        resolve(lock !== null)
      }
      // 持锁到页面结束：回调的 promise 悬空即保持租约（与 recordingLease 同口径）
      return new Promise<void>(() => {})
    }).catch(() => {
      if (settled) return
      settled = true
      resolve(true)
    })
  })
}

/**
 * 取得窗口租约。
 * 拿到＝本窗口是这把键的唯一持有者；拿不到＝另有存活标签页持有（复制标签页）。
 * 抢不到时按 LEASE_RETRY_DELAYS_MS 短暂重试：刷新场景下旧文档的租约正在释放。
 */
async function acquireWindowLease(key: string): Promise<boolean> {
  for (const delay of [0, ...LEASE_RETRY_DELAYS_MS]) {
    if (delay > 0) await sleep(delay)
    if (await tryAcquireWindowLease(key)) return true
  }
  return false
}

/**
 * 解析本窗口身份。
 * - 无既有键：新建并登记。
 * - 有既有键且本窗口能独占租约：沿用（同一窗口刷新）。
 * - 有既有键但租约被占（复制标签页继承了 sessionStorage，原窗口仍活着）：另起新键，
 *   使复制出来的标签页成为独立窗口，与原窗口各自登记、各自参与退出确认。
 */
export async function resolveLifecycleWindowIdentity(): Promise<LifecycleWindowIdentity> {
  const instanceId = randomId()
  const stored = readStoredWindowKey()
  if (stored && await acquireWindowLease(stored)) {
    return { windowKey: stored, instanceId, ownsWindow: true }
  }
  if (stored) {
    // 抢不到租约：原键属于另一个仍存活的窗口（复制标签页继承了 sessionStorage）。
    // 这里不静默换键——把原键交给服务端按"回收/复用"仲裁：服务端若发现原键的会话只是
    // "回包前就离开"的残留，就回收并复用它的会话 ID；原键仍被活窗口持有时，服务端另发一把键。
    // 无论哪种，本窗口都拿到独立且不残留幽灵会话的登记结果。
    return { windowKey: stored, instanceId, ownsWindow: false, reclaimWindowKey: stored }
  }
  const windowKey = randomId()
  writeStoredWindowKey(windowKey)
  await acquireWindowLease(windowKey)
  return { windowKey, instanceId, ownsWindow: true }
}
