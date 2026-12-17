import { ref } from 'vue'

type Sample = Pick<PointerEvent, 'clientX' | 'clientY' | 'timeStamp'>
export type Lean = -1 | 0 | 1
const HOLD_MS = 300
const TRAVEL = 6 // CSS px；测离极值的距离，不累计鼠标微颤。

function turningPoint(start: number) {
  let peak = start, direction: Lean = 0
  return (position: number): Lean => {
    const delta = position - peak
    if (delta * direction > 0) peak = position
    else if (Math.abs(delta) >= TRAVEL) {
      peak = position
      const reversed = direction !== 0
      direction = delta > 0 ? 1 : -1
      if (reversed) return direction
    }
    return 0
  }
}

export function beginStroke(start: Sample, onTurn?: () => void) {
  const x = turningPoint(start.clientX), y = turningPoint(start.clientY)
  const moved = (p: Sample) => Math.hypot(p.clientX - start.clientX, p.clientY - start.clientY) >= TRAVEL
  let dragged = false, lean: Lean = 0
  return {
    move(p: Sample): Lean {
      dragged ||= moved(p)
      const horizontal = x(p.clientX), vertical = y(p.clientY)
      const turn = horizontal || vertical
      if (turn && p.timeStamp - start.timeStamp >= HOLD_MS) {
        lean = turn
        onTurn?.() // 从水平转到竖直仍可能同号；不能以姿态值变化代替手势事件。
      }
      return lean
    },
    isTap: (p: Sample) => !dragged && !moved(p) && p.timeStamp - start.timeStamp < HOLD_MS,
  }
}

// 仅由猫按钮开始并捕获这一根指针；图表上发起的拖动不进入手势识别。
export function usePetStroke(leave: () => void, stroke: (active: boolean) => void) {
  const pressed = ref(false), lean = ref<Lean>(0)
  let active: { button: HTMLElement; id: number; gesture: ReturnType<typeof beginStroke> } | null = null
  let allowClick = true
  function press(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0 || active) return
    const button = e.currentTarget as HTMLElement
    button.setPointerCapture(e.pointerId)
    active = { button, id: e.pointerId, gesture: beginStroke(e, () => stroke(true)) }
    pressed.value = true
    allowClick = false
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancel)
  }
  function move(e: PointerEvent) {
    if (!active || active.id !== e.pointerId) return
    lean.value = active.gesture.move(e)
  }
  function finish() {
    active = null
    if (lean.value) stroke(false)
    lean.value = 0
    pressed.value = false
    window.removeEventListener('blur', cancel)
    document.removeEventListener('visibilitychange', cancel)
  }
  function release(e: PointerEvent) {
    if (!active || active.id !== e.pointerId) return
    const inside = active.button.contains(document.elementFromPoint(e.clientX, e.clientY))
    allowClick = inside && active.gesture.isTap(e)
    finish() // pointerup 后浏览器自动释放捕获，随后仍可能派发一次 click。
    if (!inside || e.pointerType !== 'mouse') leave()
  }
  function cancel() {
    if (!active) return
    const { button, id } = active
    finish()
    if (button.hasPointerCapture(id)) button.releasePointerCapture(id)
    leave()
  }
  function lost(e: PointerEvent) {
    if (active?.id === e.pointerId) cancel()
  }
  return { pressed, lean, press, move, release, lost, cancel, isTap: (e: MouseEvent) => e.detail === 0 || allowClick }
}
