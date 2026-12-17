export interface FxLayerRect { left: number; top: number; width: number; height: number }
export type FxLayerFactory = (name: string, rect: FxLayerRect) => HTMLDivElement
type Bounds = [left: number, top: number, width: number, height: number]

// 既有绘制代码按四个坐标调用；两种签名使用同一套图层样式。
export function fxLayers(prefix: string): FxLayerFactory & ((name: string, ...bounds: Bounds) => HTMLDivElement) {
  return (name: string, ...bounds: [FxLayerRect] | Bounds) => {
    const [left, top, width, height] = bounds.length === 4 ? bounds : [bounds[0].left, bounds[0].top, bounds[0].width, bounds[0].height]
    const el = document.createElement('div')
    el.className = `${prefix}-${name}`; el.setAttribute('aria-hidden', 'true')
    Object.assign(el.style, { position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box', left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
    return el
  }
}
