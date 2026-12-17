export type TourStepId = 'tdx-connect' | 'launcher-form' | 'training-advance' | 'training-trade' | 'training-draw' | 'training-end'
export type TourSegment = 'A' | 'B'
export interface TourStep {
  id: TourStepId
  index: number
  segment: TourSegment
  target: string
  targets: readonly string[]
  title: string
  body: string
  primaryLabel: string
  skipLabel: string | null
}

export const TOUR_TOTAL = 6
function step(index: number, id: TourStepId, title: string, body: string, ...secondary: string[]): TourStep {
  const targets = [id, ...secondary]
  return { id, index, target: targets[0], targets, segment: index <= 2 ? 'A' : 'B', title, body,
    primaryLabel: index === 1 ? '去连接' : '知道了', skipLabel: index <= 2 ? '跳过引导' : null }
}
export const TOUR_STEPS: readonly TourStep[] = [
  step(1, 'tdx-connect', '先连接通达信', '训练器只读本机通达信日线（vipdoc），不联网下载。选择包含 vipdoc 与 T0002 的安装目录。'),
  step(2, 'launcher-form', '选一局要练的行情', '经典模式输入代码或名称；随机模式由服务器选股或选时段，结算前隐藏答案。周期决定训练长度，起始日之前最多 840 根 K 线同屏。', 'launcher-start'),
  step(3, 'training-advance', '空格推进下一日', '按空格或点这个按钮。收盘模式逐日推进；开盘/收盘两段模式逐阶段推进，先只显示到当前阶段。'),
  step(4, 'training-trade', 'B 买、S 卖', '按 B 买入、S 卖出，也可以点右侧按钮。仓位按总权益或你选的百分比；买入按 100 股整手向下取整，T+1 才能卖。'),
  step(5, 'training-draw', '在图上标出判断', '点划线选工具，在图上画支撑、压力或趋势线。画线按训练保存，Del 删除选中，Ctrl+Z 撤销。'),
  step(6, 'training-end', '结算看成绩', '随时提前结算，或持有到计划结束日自动结算。结算后看最终权益、收益率、交易笔数和逐笔成交；已结算训练不会自动重开。', 'settle-report'),
]
export const A_SEGMENT_STEPS: readonly TourStep[] = TOUR_STEPS.filter(s => s.segment === 'A')
export const B_SEGMENT_STEPS: readonly TourStep[] = TOUR_STEPS.filter(s => s.segment === 'B')
export function tourStepByIndex(index: number): TourStep | null { return TOUR_STEPS.find(s => s.index === index) ?? null }
export function tourStepById(id: TourStepId): TourStep | null { return TOUR_STEPS.find(s => s.id === id) ?? null }
export function firstPendingIndex(done: readonly TourStepId[]): number | null { return TOUR_STEPS.find(s => !done.includes(s.id))?.index ?? null }
export function pendingStepIds(done: readonly TourStepId[]): TourStepId[] { return TOUR_STEPS.filter(s => !done.includes(s.id)).map(s => s.id) }
