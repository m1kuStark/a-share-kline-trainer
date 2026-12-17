import type { FxManifestEntry } from '../fx'
import type { CharacterFxEffect } from './host'

export type KittenExpression = 'neutral' | 'happy' | 'thanks' | 'concerned' | 'excited' | 'calm'
export const KITTEN_FX_MANIFEST: FxManifestEntry = {
  id: 'kitten-companion', host: 'character', scope: 'session-overlay', switchKey: 'trainer_kitten_motion',
  summary: '侧栏小花猫的登场、呼吸、眨眼、甩尾与表情动作',
}

const soft = 'cubic-bezier(.42,0,.58,1)'
const out = 'cubic-bezier(.2,.75,.35,1)'
const phases = {
  enter:   { duration: 340, easing: out,  next: 'land' },
  land:    { duration: 240, easing: out,  next: 'breathe' },
  breathe: { duration: 3200, easing: soft, next: 'blink' },
  blink:   { duration: 180, easing: soft, next: 'swish' },
  swish:   { duration: 920, easing: soft, next: 'breathe' },
  hover:   { duration: 560, easing: out,  next: null },
  switch:  { duration: 440, easing: out,  next: null },
  rest:    { duration: 560, easing: soft, next: 'breathe' },
} as const
export type KittenPhase = keyof typeof phases
interface KittenCue { phase: KittenPhase; expression: KittenExpression; previous?: KittenExpression; next?: (phase: KittenPhase) => void }

// 三只猫共享时钟和单个动作槽，轮廓不做路径插值；眼神有独立的眼眶坐标系。
const head = (x: number, y: number, angle: number) => ({
  '--kitten-x': `${x}px`, '--kitten-y': `${y}px`, '--kitten-angle': `${angle}deg`,
})
const stillHead = head(0, 0, 0)
const landing = head(0, 5, 1)

export const kittenFxEffect: CharacterFxEffect<KittenCue> = {
  manifest: KITTEN_FX_MANIFEST,
  play(stage, { expression, previous, phase, next }, context) {
    const mount = stage.mount()
    if (!mount?.querySelector('[data-kitten-face]')) return null
    const timing = phases[phase]
    const animations: Animation[] = []
    const track = (part: string, frames: Keyframe[]) => {
      mount.querySelectorAll(`[data-kitten-${part}]`).forEach(el => {
        animations.push(el.animate(frames, { duration: timing.duration, easing: timing.easing, fill: 'both' }))
      })
    }
    const move = (part: string, ...poses: string[]) => track(part, poses.map(transform => ({ transform })))
    const still = 'none'
    switch (phase) {
      case 'enter':
        track('body', [{ '--kitten-y': '12px', '--kitten-fade': 0 }, { '--kitten-y': '0px', '--kitten-fade': 1 }])
        track('head', [head(-3, 5, 7), landing])
        break
      case 'land':
        track('head', [landing, head(0, -2, -2.5), stillHead])
        move('feet', 'translateY(-3px)', still)
        break
      case 'breathe':
        move('chest', still, 'translateY(-3px)', still)
        break
      case 'blink':
        track('eyes', [{ opacity: 1 }, { opacity: 0 }, { opacity: 0 }, { opacity: 1 }])
        track('lids', [{ opacity: 0 }, { opacity: 1 }, { opacity: 1 }, { opacity: 0 }])
        break
      case 'swish':
        track('head', [stillHead, head(-2, 0, 4), stillHead])
        move('tail', still, 'rotate(-12deg)', still)
        break
      case 'hover':
        track('head', [head(0, -3, 2), stillHead])
        move('paws', still, 'translateY(-6px)', still)
        break
      case 'switch':
        track('head', [stillHead, head(0, -1, 1.5), stillHead])
        track('eyes', [{ '--kitten-fade': .2 }, { '--kitten-fade': 1 }])
        track('body', [
          { '--kitten-y': '1px', '--kitten-fade': .65 }, { '--kitten-y': '-1.2px', '--kitten-fade': 1, offset: .55 }, { '--kitten-y': '0px', '--kitten-fade': 1 },
        ])
        if (expression === 'excited') move('paws', still, 'translateY(-8px)', still)
        break
      case 'rest':
        track('head', [head(0, 3, 1), stillHead])
        track('eyes', [{ opacity: 0 }, { opacity: 0, offset: .45 }, { opacity: 1 }])
        track('relaxed', [{ opacity: 1 }, { opacity: 1, offset: .45 }, { opacity: 0 }])
        if (previous === 'thanks' || previous === 'excited') move('paws', 'translateY(-3px)', still)
        break
    }
    if (!animations.length) return null
    mount.setAttribute('data-kitten-animating', 'true')
    mount.setAttribute('data-kitten-phase', phase)
    context.clock.startAll(animations)
    // 每段仅一条完成回调。先还槽再续播；被替换或取消的旧回调不能启动下一段。
    let live = true
    animations[0]!.onfinish = () => {
      if (!live) return
      context.finish()
      if (timing.next) next?.(timing.next)
    }
    animations[0]!.oncancel = context.finish
    return () => {
      live = false
      for (const animation of animations) {
        animation.onfinish = animation.oncancel = null
        animation.cancel()
      }
      mount.removeAttribute('data-kitten-animating')
      mount.removeAttribute('data-kitten-phase')
    }
  },
}
