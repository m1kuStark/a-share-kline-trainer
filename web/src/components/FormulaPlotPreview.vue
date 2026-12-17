<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { buildPlotRows, paintFormulaRows, plotLayers, plotOutputColors, type PaintPoint } from '../formulaPlot'
import type { PreviewResult, StudioBar } from '../formulaStudio'
import { builtinLineStyles, chartPalette, theme, tokens } from '../theme'
const props = defineProps<{ result:Pick<PreviewResult,'outputs'|'bars'|'drawings'>|null; tail?:readonly StudioBar[]; placement?:'main'|'sub'; hideDates?:boolean; cursorIndex?:number; marketLabel?:string }>()
const root=ref<HTMLElement|null>(null), base=ref<HTMLCanvasElement|null>(null), draft=ref<HTMLCanvasElement|null>(null)
const studio=computed(()=>props.tail!==undefined), overlay=computed(()=>studio.value && props.placement==='main')
const emit=defineEmits<{'update:cursorIndex':[number]}>()
const localCursor=ref(0)
watch(()=>props.tail,tail=>{localCursor.value=Math.max(0,(tail?.length??0)-1)},{immediate:true})
const cursor=computed({get:()=>props.cursorIndex ?? localCursor.value,set:(index:number)=>{
  if(props.cursorIndex===undefined)localCursor.value=index;else emit('update:cursorIndex',index)
}})
const active=computed(()=>props.tail?.[cursor.value]), axisText=computed(()=>!active.value?'':`第 ${active.value.ordinal} 根`+(props.hideDates?'':` · ${active.value.bar.date}`))
const lines=computed(()=>props.result?.outputs.map(o=>({name:o.name,style:o.style,points:props.result!.bars.map((b,i)=>({timestamp:b.plotTimestamp,value:o.data[i]}))}))??[])
const layers=computed(()=>plotLayers(lines.value,props.result?.drawings??[]).map(l=>({...l,rows:buildPlotRows(l.line,l.drawings,null)})))
const range=computed(()=>{
  let lo=Infinity,hi=-Infinity
  for(const layer of layers.value) for(const row of layer.rows.values()) if(row.lo!==null&&row.hi!==null){lo=Math.min(lo,row.lo);hi=Math.max(hi,row.hi)}
  return {lo,hi}
})
// 旧图例：取色与参数图例同源（plotOutputColors）——柱型画法在画布上逐根按涨跌色着色，图例同样给涨跌二色
const legend=computed(()=>props.result?.outputs.map((o,i)=>{
  const painted=plotOutputColors(o.style,i)
  return {name:o.name,hidden:o.style?.hidden,color:painted.color,directionColors:painted.directionColors,
  value:(studio.value?o.data[cursor.value]:o.data.at(-1))?.toFixed(3)??'—'}
})??[])
const draftLabel=computed(()=>legend.value.length?'公式预览曲线：'+legend.value.map(l=>l.name).join('、'):'公式预览图元')
const margin=16
function spacing(w:number,n:number){return (w-2*margin)/Math.max(1,n)}
function xAt(i:number,space:number){return margin+(i+.5)*space}
function observe(e:PointerEvent){const n=props.tail?.length??0;if(!n)return
  const box=(e.currentTarget as HTMLElement).getBoundingClientRect(), i=Math.floor((e.clientX-box.left-margin)/spacing(box.width,n)); cursor.value=Math.max(0,Math.min(i,n-1))}
const crossStyle=computed(()=>{const frac=(cursor.value+.5)/(props.tail?.length||1);return {left:`calc(${frac*100}% + ${margin*(1-2*frac)}px)`}})
function surface(el:HTMLCanvasElement|null){
  const ctx=el?.getContext('2d'); if(!ctx||!el||el.clientWidth<=32||!el.clientHeight)return null
  const w=el.clientWidth,h=el.clientHeight,r=window.devicePixelRatio||1; el.width=Math.round(w*r);el.height=Math.round(h*r);ctx.setTransform(r,0,0,r,0,0);return {ctx,w,h}
}
function scale(lo:number,hi:number,top:number,bottom:number){return (v:number)=>hi===lo?(top+bottom)/2:bottom-(v-lo)/(hi-lo)*(bottom-top)}
let resize:ResizeObserver|undefined
function paint(){
  const frame=surface(base.value), output=surface(draft.value), tail=props.tail??[]
  let priceY:((v:number)=>number)|null=null,priceBottom=0
  if(frame && tail.length){
    const {ctx,w,h}=frame,space=spacing(w,tail.length), candleW=Math.max(1,space*.65), volBottom=Math.round(h*.72)
    priceBottom=Math.round(h*.49)
    const css=getComputedStyle(base.value!),text=css.getPropertyValue('--text-secondary').trim()||'#748089',grid=css.getPropertyValue('--surface-border').trim()||'#888'
    const background=css.getPropertyValue('--surface-background').trim()||'#fff'
    // 涨跌色取主题令牌：预览与主图同源，任何预设与逐项自定义下都一致（不再按深浅写死两套色）
    const palette=chartPalette(theme.value),up=palette.up,down=palette.down
    const line=(x:number,y:number,x2:number,y2:number,color:string)=>{ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x2,y2);ctx.stroke()}
    const label=(s:string,y:number)=>{ctx.font='12px system-ui,sans-serif';ctx.fillStyle=text;ctx.fillText(s,margin,y)}
    const priceLo=Math.min(...tail.map(p=>p.bar.low),overlay.value?range.value.lo:Infinity),priceHi=Math.max(...tail.map(p=>p.bar.high),overlay.value?range.value.hi:-Infinity)
    priceY=scale(priceLo,priceHi,24,priceBottom-6)
    const volTop=priceBottom+19,volY=scale(0,Math.max(1,...tail.map(p=>p.bar.volume)),volTop,volBottom-4)
    const macdLo=Math.min(0,...tail.map(p=>Math.min(p.macd.dif,p.macd.dea,p.macd.macd))),macdHi=Math.max(0,...tail.map(p=>Math.max(p.macd.dif,p.macd.dea,p.macd.macd)))
    const macdY=scale(macdLo,macdHi,volBottom+22,h-5)
    label(`K 线　${priceLo.toFixed(2)} – ${priceHi.toFixed(2)}`+(overlay.value&&props.result?'　· 草稿叠加':''),15)
    label('成交量 · 股',priceBottom+14);label('参考 MACD · 12 / 26 / 9',volBottom+15)
    for(const y of [priceBottom,volBottom,macdY(0)])line(margin,y,w-margin,y,grid)
    tail.forEach(({bar:b,macd},i)=>{
      const x=xAt(i,space),a=priceY!(b.open),bY=priceY!(b.close),colour=b.close>=b.open?up:down, vw=Math.max(1,space*.7)
      line(x,priceY!(b.high),x,priceY!(b.low),colour);ctx.fillStyle=ctx.strokeStyle=colour
      if(b.close>b.open){ctx.fillStyle=background;ctx.fillRect(x-candleW/2,bY,candleW,Math.max(1,a-bY));ctx.strokeRect(x-candleW/2,bY,candleW,Math.max(1,a-bY))}
      else ctx.fillRect(x-candleW/2,a,candleW,Math.max(1,bY-a))
      ctx.fillStyle=colour;ctx.fillRect(x-vw/2,volY(b.volume),vw,volY(0)-volY(b.volume))
      ctx.fillStyle=macd.macd>=0?up:down;const y0=macdY(0),y1=macdY(macd.macd);ctx.fillRect(x-space*.22,Math.min(y0,y1),Math.max(1,space*.44),Math.max(1,Math.abs(y0-y1)))
    })
    const colors=builtinLineStyles('MACD',theme.value).lines
    for(const [j,key] of (['dif','dea'] as const).entries()){
      ctx.beginPath();ctx.strokeStyle=colors[j].color;tail.forEach((b,i)=>{const x=xAt(i,space),y=macdY(b.macd[key]);if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y)});ctx.stroke()
    }
  }
  if(!output||!props.result||!Number.isFinite(range.value.lo)) return
  const {ctx,w,h}=output,space=spacing(w,props.result.bars.length)
  const y=overlay.value?priceY:scale(range.value.lo,range.value.hi,22,h-12); if(!y)return
  ctx.save();try{
    if(overlay.value){ctx.beginPath();ctx.rect(0,16,w,priceBottom-16);ctx.clip()}
    else{ctx.strokeStyle=getComputedStyle(draft.value!).getPropertyValue('--surface-border').trim()||'#ccc';for(let i=1;i<=3;i++){ctx.beginPath();ctx.moveTo(margin,h*i/4);ctx.lineTo(w-margin,h*i/4);ctx.stroke()}}
    for(const l of layers.value){const points:PaintPoint[]=props.result.bars.map((b,i)=>({x:xAt(i,space),up:b.up,row:l.rows.get(b.plotTimestamp)??{line:null,base:0,lo:null,hi:null,events:[]}}));paintFormulaRows(ctx,points,y,space,l.line.style,l.index)}
  }finally{ctx.restore()}
}
onMounted(()=>{resize=new ResizeObserver(paint);if(root.value) resize.observe(root.value);paint()})
watch([layers,()=>props.tail,theme,tokens,overlay,base,draft],paint,{flush:'post'});onUnmounted(()=>resize?.disconnect())
</script>
<template>
  <div ref="root" class="plot-stack">
    <div v-if="studio && active" class="stage" @pointermove="observe" @pointerdown="observe">
      <canvas ref="base" class="plot market" role="img" :aria-label="marketLabel ?? '本步行情图'" aria-description="同一观察柱的价格、成交量与参考 MACD" />
      <canvas v-if="overlay && result" ref="draft" class="plot over" role="img" :aria-label="draftLabel" :aria-description="'可绘制图元 '+result.drawings.length+' 个'" />
      <i class="cross" :style="crossStyle" aria-hidden="true" />
    </div>
    <template v-if="result && !overlay">
      <p v-if="studio" class="lane-label">草稿副图</p>
      <div class="stage" @pointermove="observe" @pointerdown="observe">
        <canvas ref="draft" class="plot" :class="{sub:studio}" role="img" :aria-label="draftLabel" :aria-description="'可绘制图元 '+result.drawings.length+' 个'" />
        <i v-if="studio" class="cross" :style="crossStyle" aria-hidden="true" />
      </div>
    </template>
    <div v-if="studio && active" class="observation" role="group" aria-label="观察柱读数">
      <div class="observer-head"><strong>{{ axisText }}</strong><input v-model.number="cursor" type="range" min="0" :max="tail!.length-1" aria-label="观察柱" :aria-valuetext="axisText" /></div>
      <div class="numbers"><span v-for="[label,val] in [['开',active.bar.open],['高',active.bar.high],['低',active.bar.low],['收',active.bar.close]]" :key="label">{{ label }} <b>{{ Number(val).toFixed(2) }}</b></span><span>量 <b>{{ active.bar.volume }}</b> 股</span></div>
      <div class="numbers reference"><span>参考 MACD</span><span v-for="k in (['dif','dea','macd'] as const)" :key="k">{{ k.toUpperCase() }} <b>{{ active.macd[k].toFixed(3) }}</b></span></div>
    </div>
    <div v-if="result && legend.length" class="legend"><strong v-if="studio">草稿</strong><span v-for="l in legend" :key="l.name"><i :style="l.directionColors ? {background:'linear-gradient(90deg, '+l.directionColors[0]+' 50%, '+l.directionColors[1]+' 50%)'} : {background:l.color}" />{{ l.name }}（{{ l.value }}）<small v-if="l.hidden">仅图例</small></span></div>
    <p v-if="result && !Number.isFinite(range.lo)" class="settings-section-note">此窗口没有可绘制的值；请检查历史长度、触发条件或 NODRAW。</p>
  </div>
</template>
<style scoped>
.plot-stack{min-width:0}.stage{position:relative;overflow:hidden;border-radius:6px}.plot{width:100%;height:145px;display:block;background:var(--surface-background)}.plot.market{height:282px}.plot.sub{height:84px}.plot.over{position:absolute;inset:0;height:100%;background:transparent;pointer-events:none}
.cross{position:absolute;top:0;bottom:0;border-left:1px dashed var(--text-secondary);opacity:.65;pointer-events:none}.lane-label{margin:8px 0 4px;color:var(--text-secondary);font-size:12px}.observation{margin-top:7px;padding:7px 0;border-block:1px solid var(--surface-border);font-variant-numeric:tabular-nums}.observer-head,.numbers,.legend{display:flex;align-items:center;gap:5px 12px;flex-wrap:wrap}.observer-head{justify-content:space-between;font-size:13px}.observer-head input{width:min(42%,210px);min-height:20px;accent-color:var(--color-accent-fill)}.numbers,.legend{margin-top:4px;color:var(--text-secondary);font-size:12px}.numbers b{color:var(--text-primary);font-weight:500}.legend i{display:inline-block;width:10px;height:3px;margin-right:4px;vertical-align:middle}.legend small{margin-left:3px;font-size:inherit}
</style>
