import { createApp } from 'vue'
import OverlayHost from './components/OverlayHost.vue'

const ROOT_ID = 'trainer-overlay-root'

/** 挂载统一提示层与确认框宿主；重复调用幂等。 */
export function mountOverlayHost(): void {
  if (typeof document === 'undefined') return
  if (document.getElementById(ROOT_ID)) return
  const root = document.createElement('div')
  root.id = ROOT_ID
  root.dataset.trainerOverlay = ''
  document.body.appendChild(root)
  createApp(OverlayHost).mount(root)
}
