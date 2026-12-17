import { watchEffect, type Ref } from 'vue'
import { PETS, type PetId } from './pets'

// 选择页三张脸共用一次被动采样。眼睛不捕获指针，也不触发 Vue/图表的更新。
const faces = new Map<HTMLElement, { id: PetId; sockets: SVGGraphicsElement }>()
let frame = 0
let pointer: DOMPoint | null = null
function queue() { if (!frame) frame = requestAnimationFrame(draw) }
function move(event: PointerEvent) {
  pointer = event.pointerType === 'touch' ? null : new DOMPoint(event.clientX, event.clientY)
  queue()
}
function center() { pointer = null; queue() }
function draw() {
  frame = 0
  const updates = []
  for (const [face, { id, sockets }] of faces) {
    // 以未平移的眼眶为坐标系，含探探的旋转、歪头及卡片缩放，不用瞳孔自身反推。
    const m = pointer && sockets.getScreenCTM()
    const local = m && pointer?.matrixTransform(m.inverse())
    const spec = PETS[id]
    const x = local ? local.x - spec.x : 0, y = local ? local.y - spec.y : 0
    const gain = spec.travel / Math.max(48, Math.hypot(x, y))
    updates.push({ face, x: x * gain, y: y * gain })
  }
  for (const { face, x, y } of updates) {
    face.style.setProperty('--eye-x', `${x.toFixed(2)}px`)
    face.style.setProperty('--eye-y', `${y.toFixed(2)}px`)
  }
}
export function useKittenGaze(el: Ref<HTMLElement | null>, pet: () => PetId, enabled: () => boolean) {
  watchEffect(onCleanup => {
    const face = el.value, id = pet()
    if (!face || !enabled()) return
    const sockets = face.querySelector('.peeper')?.parentElement
    if (!(sockets instanceof SVGGraphicsElement)) return
    if (!faces.size) {
      window.addEventListener('pointermove', move, { capture: true, passive: true })
      window.addEventListener('blur', center)
      window.addEventListener('resize', queue)
      document.documentElement.addEventListener('pointerleave', center)
      document.addEventListener('visibilitychange', center)
    }
    faces.set(face, { id, sockets })
    const turn = (e: TransitionEvent) => { if (e.target instanceof Element && e.target.matches('.cranium')) queue() }
    face.addEventListener('transitionend', turn)
    queue()
    onCleanup(() => {
      face.removeEventListener('transitionend', turn)
      faces.delete(face)
      face.style.removeProperty('--eye-x')
      face.style.removeProperty('--eye-y')
      if (faces.size) return
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('blur', center)
      window.removeEventListener('resize', queue)
      document.documentElement.removeEventListener('pointerleave', center)
      document.removeEventListener('visibilitychange', center)
      cancelAnimationFrame(frame); frame = 0; pointer = null
    })
  }, { flush: 'post' })
}
