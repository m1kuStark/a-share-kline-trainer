<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import { fetchActiveTraining } from '../api'
import { observeTrainingStarted } from '../trainingActivity'
import { chartMacd } from '../indicators'
import { STUDIO_LIMIT } from '../formulaStudio'
import { compareScreenExport, decodeScreenExport, MAX_EXPORT_BYTES, parseScreenExport, printedDifference,
  type Comparison, type DifferenceKind, type ExportBasis, type ExportDraft, type ScreenExport } from '../nativeExportComparison'
import { displayError } from '../errorText'
import FormulaPlotPreview from './FormulaPlotPreview.vue'

const props=defineProps<{draft:ExportDraft;placement:'main'|'sub'}>()
const markets=[{id:'sh',label:'上海'},{id:'sz',label:'深圳'},{id:'bj',label:'北京'}] as const
const columnLabels={different:'有差异','empty-only':'仅空值位置相同','within-precision':'本表打印精度内一致'} as const
const freshBasis=():ExportBasis=>({code:'',market:'',terminalVersion:'',period:'',adjustment:'',seed:'',nativeParameters:'',digits:'',flagMode:'none',confirmed:false})
const basis=reactive(freshBasis()),open=ref(false),pending=ref(false),error=ref(''),editingBasis=ref(false)
const file=shallowRef<ScreenExport|null>(null), result=shallowRef<Comparison|null>(null)
let readId=0,runId=0,accessId=0
const categories:{key:DifferenceKind;name:string;unit:string}[]=[{key:'numeric',name:'数值差异',unit:'格'},{key:'missing',name:'空值差异',unit:'格'},{key:'condition',name:'条件日期差异',unit:'天'}]
function invalidate(){++runId; result.value=null;error.value='';pending.value=false;editingBasis.value=false}
function resetConfirmation(){invalidate();basis.confirmed=false}
watch(()=>props.draft,resetConfirmation,{flush:'sync'})
watch(()=>[basis.code,basis.market,basis.terminalVersion,basis.period,basis.adjustment,basis.seed,basis.nativeParameters,basis.digits,basis.flagMode],resetConfirmation,{flush:'sync'})
watch(()=>basis.confirmed,invalidate,{flush:'sync'})
function clear(){++readId;++accessId;invalidate();open.value=false;file.value=null;Object.assign(basis,freshBasis())}
function message(e:unknown){return displayError(e,'无法读取或核对文件。')}
async function noActiveTraining(){
  // A stalled local request must not keep the last permission alive indefinitely.
  const controller=new AbortController(),timer=window.setTimeout(()=>controller.abort(),2500)
  const response=await fetchActiveTraining(controller.signal).catch(()=>null).finally(()=>window.clearTimeout(timer))
  if(response?.training===null)return
  if(response?.training)throw new Error('训练进行中，外部导出对照已关闭。')
  throw new Error('不能确认无活动训练；不读取外部行情。')
}
// The permission belongs to the panel epoch, not to a particular file or draft. Never ignore a denial
// just because the user changed a parameter or selected a second file while the status read was pending.
async function permitted(epoch:number){
  try{await noActiveTraining();return epoch===accessId}catch(e){if(epoch===accessId){clear();error.value=message(e)}return false}
}
watch(open,(value,_,onCleanup)=>{
  if(!value)return
  const epoch=accessId;let checking=false
  const recheck=async()=>{if(checking||epoch!==accessId)return;checking=true;try{await permitted(epoch)}finally{checking=false}}
  const revoke=()=>{if(epoch===accessId){clear();error.value='训练进行中，外部导出对照已关闭。'}}
  const stop=observeTrainingStarted(revoke),timer=window.setInterval(recheck,1000)
  const visible=()=>{if(document.visibilityState==='visible')void recheck()}
  window.addEventListener('focus',recheck);document.addEventListener('visibilitychange',visible)
  onCleanup(()=>{stop();window.clearInterval(timer);window.removeEventListener('focus',recheck);document.removeEventListener('visibilitychange',visible)})
},{flush:'sync'})
async function toggle(){
  if(open.value){clear();return}
  const id=++accessId;pending.value=true;error.value=''
  try{await noActiveTraining();if(id===accessId)open.value=true}catch(e){if(id===accessId)error.value=message(e)}finally{if(id===accessId)pending.value=false}
}
async function readInput(e:Event){
  const selected=(e.target as HTMLInputElement).files?.[0];const id=++readId;file.value=null;Object.assign(basis,freshBasis());invalidate()
  if(!selected)return
  const epoch=accessId
  if(!await permitted(epoch)||id!==readId)return
  try{if(selected.size>MAX_EXPORT_BYTES)throw new Error('文件超过 2 MiB，请缩短导出窗口。');const buf=await selected.arrayBuffer();if(id!==readId||!await permitted(epoch)||id!==readId)return;file.value=parseScreenExport(decodeScreenExport(new Uint8Array(buf)))}
  catch(e){if(id===readId)error.value=message(e)}
}
const confirmedMarket=computed(()=>markets.find(m=>m.id===basis.market)?.label)
const actualParameters=computed(()=>result.value?.effectiveParameters.map(p=>`${p.name}=${p.value}`).join('，')||'无')
const index=ref(0), firstVisible=ref(0)
function jump(i:number){const f=file.value;if(!f)return;index.value=Math.max(0,Math.min(f.bars.length-1,i));firstVisible.value=Math.max(0,Math.min(f.bars.length-STUDIO_LIMIT,index.value-Math.floor(STUDIO_LIMIT/2)))}
async function compare(){
  invalidate();const id=runId,f=file.value;if(!f)return;pending.value=true
  if(!await permitted(accessId)||id!==runId)return
  try{result.value=compareScreenExport(f,props.draft,basis);jump(f.bars.length-1)}catch(e){error.value=message(e)}finally{pending.value=false}
}
onUnmounted(clear)
const reference=computed(()=>file.value?chartMacd(file.value.bars):[])
const windowBars=computed(()=>{const r=result.value,f=file.value;if(!r||!f)return [];const a=firstVisible.value;return f.bars.slice(a,a+STUDIO_LIMIT).map((bar,i)=>({bar,ordinal:a+i+1,macd:reference.value[a+i],timestamp:r.dates[a+i]}))})
const windowPlot=computed(()=>{const r=result.value,tail=windowBars.value;if(!r||!tail.length)return null;const a=firstVisible.value,b=a+tail.length,lo=tail[0].timestamp,hi=tail.at(-1)!.timestamp
  return {bars:tail.map(({bar,timestamp})=>({date:bar.date,up:bar.close>=bar.open,timestamp,plotTimestamp:timestamp})),outputs:r.plot.outputs.map(o=>({...o,data:o.data.slice(a,b)})),drawings:r.plot.drawings.filter(d=>d.timestamp>=lo && d.timestamp<=hi)}
})
const values=computed(()=>{const r=result.value,f=file.value;if(!r||!f)return [];const i=index.value
  return r.names.map((name,k)=>{const a=f.rows[i][r.columns[k]]||null,b=r.series[k][i];const kind=printedDifference(a,b),status=kind==='missing'?'空值差异':kind==='numeric'?'数值差异':a===null?'均为空':'打印精度内'
    // Show at least the terminal's precision, but never round away a genuine discrepancy.
    const fixed=b?.toFixed(Number(basis.digits))
    return {name,native:a??'空值',calculated:b===null?'空值':fixed!==undefined && Number(fixed)===b?fixed:String(b),status,diff:status.endsWith('差异')}
  })
})
const flagToday=computed(()=>{const f=file.value,r=result.value,i=index.value;return r?.conditions&&f?{native:r.flags.some(col=>+f.rows[i][col]===1),calc:r.fired.has(i)}:null})
</script>
<template>
  <div class="export-tool">
    <div class="tool-head"><div><strong>与通达信原表核对</strong><p>用同一份日线导出的量价重算草稿。不上传文件，也不保存公式。</p></div><button class="ghost-button" type="button" :disabled="pending && !open" :aria-expanded="open" @click="toggle">{{ open ? '收起对照' : '通达信导出对照' }}</button></div>
    <p v-if="!open && error" class="error-text" role="alert">{{ error }}</p>
    <section v-if="open" class="export-body" aria-label="本地导出对照">
      <label class="picker"><span>同次屏幕导出</span><input type="file" accept=".txt,.tsv,text/plain" aria-label="导出文件" @change="readInput" /></label>
      <p v-if="!file" class="note">选择含「时间、开盘、最高、最低、收盘、成交量」和「公式名.输出名」的通达信制表符文本（UTF-8 / GB 系列）。不选择安装目录。</p>
      <template v-if="file">
        <div class="source-tag"><strong>{{ file.code }}</strong><span>{{ file.bars[0].date }} 至 {{ file.bars.at(-1)?.date }} · {{ file.bars.length }} 根</span><button v-if="result" type="button" class="ghost-button" :aria-expanded="editingBasis" @click="editingBasis=!editingBasis">{{editingBasis?'收起对照依据':'查看对照依据'}}</button></div>
        <form v-if="!result || editingBasis" class="basis" @submit.prevent="compare">
          <p>对照通达信当时的界面填写。六位代码不代表交易所；只核对量价时可不选市场。导出不记录终端版本、复权、参数或暖机历史；若首柱之前还有参与计算的行情，请重新导出，不从中段开始比。</p>
          <div class="fields"><label>证券代码<input v-model="basis.code" aria-label="原生证券代码" maxlength="6" placeholder="按终端核对" /></label>
            <label>证券市场（身份公式必填）<select v-model="basis.market" aria-label="原生证券市场"><option value="">未核对市场</option><option v-for="m in markets" :key="m.id" :value="m.id">{{m.label}}</option></select></label>
            <label>终端版本（可不填）<input v-model.trim="basis.terminalVersion" aria-label="终端版本" maxlength="64" placeholder="按终端记录，可含构建号" /></label>
            <label>分析周期<select v-model="basis.period" aria-label="原生周期"><option value="">未确认</option><option value="1D">日线</option></select></label>
            <label>复权方式<select v-model="basis.adjustment" aria-label="原生复权"><option value="">未确认</option><option value="forward">前复权</option><option value="raw">不复权</option></select></label>
            <label>暖机首日<input type="date" aria-label="原生起算日" v-model="basis.seed" /></label>
            <label>终端参数<input v-model="basis.nativeParameters" aria-label="原生参数" placeholder="无 或 N=5,M=10" /></label>
            <label>打印小数位<select v-model="basis.digits" aria-label="输出小数位"><option value="">未确认</option><option v-for="d in 7" :key="d" :value="String(d-1)">{{ d-1 }} 位</option></select></label></div>
          <label class="flag">无名列<select v-model="basis.flagMode" aria-label="无名列处理方式"><option value="none">不判断条件日期</option><option value="stickline">已核对：每列对应一条 STICKLINE 条件，按日期合并</option></select></label>
          <label class="confirm"><input type="checkbox" v-model="basis.confirmed" />已核对原式、上述设置及成交量单位（股）；终端从本表第一根起算。</label>
          <button class="primary-action" type="submit" :disabled="!basis.confirmed || pending">开始逐柱对照</button>
        </form>
      </template>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <section v-if="result && file" class="report" aria-label="逐柱结果">
        <header class="score"><div><small>具名线逐柱核对 · {{ props.draft.name }}</small><h4 v-if="result.finitePairs">{{ result.matchingBars }} / {{ file.bars.length }} <small>根具名列无差异</small></h4><h4 v-else class="mask-score">没有可成对核对的数值</h4></div><button class="ghost-button" type="button" :disabled="!result.first" @click="result.first && jump(result.first.index)">首个差异</button></header>
        <div class="metrics"><div v-for="c in categories" :key="c.key"><small>{{ c.name }}</small><strong>{{c.key==='condition' && !result.conditions?'未对照':result.counts[c.key]+' '+c.unit}}</strong><button v-if="result.firstByKind[c.key]" type="button" @click="jump(result.firstByKind[c.key]!.index)">定位{{c.name}}</button></div></div>
        <p class="note provenance">行情：本次导出 · {{file.code}} · {{confirmedMarket?confirmedMarket+'（人工核对）':'市场未核对'}} · 日线{{basis.adjustment==='forward'?'前复权':'不复权'}} · 从 {{basis.seed}} 起算。<br />{{basis.terminalVersion?'终端版本（人工记录）：'+basis.terminalVersion:'版本未记录'}} · 终端参数：{{basis.nativeParameters}} · 草稿实算：{{actualParameters}} · {{basis.digits}} 位，允许 ±{{result.tolerance}}。<br />两侧均有数值 {{result.finitePairs}} 格，均为空 {{result.emptyPairs}} 格。{{result.conditions?`STICKLINE 触发：原表 ${result.conditions.native} 天 · 草稿 ${result.conditions.calculated} 天。`:'无名条件列未对照。'}} 颜色、图标与像素未检验。</p>
        <details class="line-evidence" :open="result.lineEvidence.length<=6">
          <summary>逐列核对 · {{result.lineEvidence.length}} 条输出</summary>
          <ul aria-label="逐列核对"><li v-for="line in result.lineEvidence" :key="line.name" :class="{'line-difference':line.status==='different'}">
            <strong>{{line.name}}</strong><span class="line-verdict">{{columnLabels[line.status]}}</span>
            <span class="line-counts">成对数值 {{line.finitePairs}} · 同为空 {{line.emptyPairs}} · 数值差 {{line.numericDifferences}} · 空值差 {{line.missingDifferences}}</span>
            <button v-if="line.firstIndex!==null" type="button" :aria-label="'定位 '+line.name+' 首差'" @click="jump(line.firstIndex)">定位首差</button>
          </li></ul>
        </details>
        <div class="inspection" role="group" aria-label="差异柱对照图表">
        <table aria-label="原表与草稿读数"><caption>{{file.bars[index].date}} · 第 {{index+1}} 根</caption><thead><tr><th>输出</th><th>通达信打印值</th><th>草稿重算值</th><th>核对</th></tr></thead><tbody><tr v-for="v in values" :key="v.name" :class="{different:v.diff}"><th>{{v.name}}</th><td>{{v.native}}</td><td>{{v.calculated}}</td><td>{{v.status}}</td></tr><tr v-if="flagToday" :class="{different:flagToday.native!==flagToday.calc}"><th>条件日期</th><td>{{flagToday.native?'触发':'未触发'}}</td><td>{{flagToday.calc?'触发':'未触发'}}</td><td>{{flagToday.native===flagToday.calc?'相同':'日期差异'}}</td></tr></tbody></table>
        <div class="sample-nav"><strong>导出样本</strong><span>窗口：第 {{firstVisible+1}}–{{firstVisible+windowBars.length}} 根</span><button class="ghost-button" type="button" :disabled="!firstVisible" @click="jump(Math.max(0,firstVisible-Math.ceil(STUDIO_LIMIT/2)))">向前</button><button class="ghost-button" type="button" :disabled="firstVisible+windowBars.length>=file.bars.length" @click="jump(firstVisible+windowBars.length+Math.floor(STUDIO_LIMIT/2))">向后</button></div>
        <FormulaPlotPreview :result="windowPlot" :tail="windowBars" :placement="placement" market-label="导出行情图" :cursor-index="index-firstVisible" @update:cursor-index="index=firstVisible+$event" />
        </div>
        <p v-for="w in result.plot.warnings" :key="w" class="note">绘图提示：{{ w }}</p>
      </section>
    </section>
  </div>
</template>
<style scoped>
.export-tool{margin-top:14px;padding-top:12px;border-top:1px solid var(--surface-border);color:var(--text-primary)}.tool-head,.picker,.source-tag,.score,.sample-nav,.flag,.confirm{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.tool-head,.score{justify-content:space-between}.tool-head p,.note,.basis>p,.source-tag span,.sample-nav span{font-size:12px;color:var(--text-secondary);line-height:1.5}.tool-head p{margin:3px 0}.export-body{margin-top:12px}.picker{font-weight:600}.picker input{max-width:100%;font:inherit;font-size:12px}.source-tag{margin:9px 0}.source-tag button,.sample-nav span{margin-left:auto}.basis,.report{padding:12px;border:1px solid var(--surface-border);border-radius:8px;background:var(--surface-card)}.basis>p{margin-top:0}.fields{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 14px}.fields label,.metrics>div{display:grid;gap:4px}.fields label,.flag,.confirm{font-size:12px}.fields input,.fields select,.flag select{min-width:0;min-height:30px;border:1px solid var(--surface-border);border-radius:4px;background:var(--surface-card);color:var(--text-primary);font:inherit;padding:3px 6px}.flag,.confirm{margin:12px 0}.flag select{max-width:100%}.score small,.metrics small{color:var(--text-secondary);font-size:12px;font-weight:normal}.score h4{font-size:25px;line-height:1.25;margin:2px 0;font-variant-numeric:tabular-nums}.metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:12px 0 6px}.metrics>div{border-left:2px solid var(--surface-border);padding-left:9px}.metrics button{font:inherit;font-size:12px;color:var(--text-primary);text-decoration:underline;background:none;border:0;text-align:left;padding:2px 0;cursor:pointer}.inspection table{margin-bottom:8px}.sample-nav{border-top:1px solid var(--surface-border);padding-top:6px;margin-bottom:4px}.report table{width:100%;border-collapse:collapse;font:12px/1.45 system-ui,sans-serif;font-variant-numeric:tabular-nums}.report td,.report th,.report caption{text-align:left;padding:3px 5px;border-bottom:1px solid var(--surface-border);overflow-wrap:anywhere}.report caption{font-weight:600}.report th{color:var(--text-secondary)}.different td,.different th{color:var(--color-danger-text);font-weight:600}.report .note{margin:6px 0}.report:deep(.plot.market){height:174px}.report:deep(.plot.sub){height:70px}@media(max-width:600px){.fields{grid-template-columns:repeat(2,minmax(0,1fr))}.basis,.report{padding:8px}.sample-nav{gap:5px}.metrics{gap:3px}}

.score .mask-score{font-size:18px}.provenance,.line-evidence li{overflow-wrap:anywhere}.line-evidence{margin:10px 0;border-block:1px solid var(--surface-border);font-size:12px}.line-evidence summary{padding:7px 0;font-weight:600;cursor:pointer}.line-evidence ul{list-style:none;margin:0;padding:0 0 6px}.line-evidence li{display:flex;align-items:baseline;flex-wrap:wrap;gap:3px 10px;padding:3px 0;font-variant-numeric:tabular-nums}.line-evidence li strong{min-width:3em}.line-counts{color:var(--text-secondary)}.line-difference .line-verdict{color:var(--color-danger-text);font-weight:600}.line-evidence button{font:inherit;color:var(--text-primary);background:none;border:0;text-decoration:underline;cursor:pointer;padding:2px 0}.line-evidence button:focus-visible,.line-evidence summary:focus-visible{outline:2px solid currentColor;outline-offset:2px}
</style>
