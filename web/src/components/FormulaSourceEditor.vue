<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { SourceLocation } from '../formulaStudio'
import { theme } from '../theme'
const props=defineProps<{modelValue:string; disabled:boolean}>()
const emit=defineEmits<{'update:modelValue':[value:string]}>()
const value=computed({get:()=>props.modelValue,set:(s:string)=>emit('update:modelValue',s)})
const field=ref<HTMLTextAreaElement|null>(null), top=ref(0), left=ref(0), composing=ref(false)
const lineCount=computed(()=>value.value.split('\n').length)
// Colour only. Do not parse, translate, or insert HTML into the author's text.
const fragments=computed(()=>{
  const parts:{text:string; kind:string}[]=[]
  const pattern=/\/\/[^\n]*|\{[^}]*\}?|'[^'\n]*'?|"[^"\n]*"?|[\p{L}_][\p{L}\p{N}_]*|\d+(?:\.\d+)?|:=|[:;(),]/gu
  let end=0
  for(const m of value.value.matchAll(pattern)) {
    if (m.index>end) parts.push({text:value.value.slice(end,m.index),kind:''})
    const t=m[0], stop=m.index+t.length
    const kind=t.startsWith('//')||t[0]==='{'?'comment':t[0]==='"'||t[0]==="'"?'literal':/^\d/.test(t)?'number':
      /^[\p{L}_]/u.test(t)&&/^\s*\(/.test(value.value.slice(stop,stop+48))?'function':
      /^(?:OPEN|HIGH|LOW|CLOSE|VOL|AMOUNT|AND|OR|NOT|COLOR[A-Z\d]+|NODRAW)$/i.test(t)?'field':''
    parts.push({text:t,kind}); end=stop
  }
  if(end<value.value.length) parts.push({text:value.value.slice(end),kind:''})
  return parts
})
function sync(){if(field.value){top.value=field.value.scrollTop;left.value=field.value.scrollLeft}}
function locate(at:SourceLocation){
  const el=field.value; if(!el||el.disabled) return
  el.focus(); el.setSelectionRange(at.offset,Math.min(at.offset+1,el.value.length));
  el.scrollTop=Math.max(0,(at.line-1)*parseFloat(getComputedStyle(el).lineHeight)-el.clientHeight/2); sync()
}
watch(value,()=>nextTick(sync)); defineExpose({locate})
</script>
<template>
  <div class="source-shell" :class="{composing,disabled,'dark-code':theme==='dark'}" :style="{'--digits':String(lineCount).length+'ch'}">
    <div class="gutter-clip" aria-hidden="true"><pre class="source-gutter" :style="{transform:`translateY(${-top}px)`}">{{ Array.from({length:lineCount},(_,i)=>i+1).join('\n') }}</pre></div>
    <div class="source-body">
      <div class="highlight-clip" aria-hidden="true"><pre class="source-highlight" :style="{transform:`translate(${-left}px,${-top}px)`}"><span v-for="(f,i) in fragments" :key="i" :class="f.kind?'tok-'+f.kind:undefined">{{ f.text }}</span></pre></div>
      <textarea ref="field" v-model="value" aria-label="公式源码" wrap="off" rows="7" spellcheck="false" autocapitalize="off" autocomplete="off" :disabled="disabled" placeholder="MA5:MA(CLOSE,5);" @scroll="sync" @compositionstart="composing=true" @compositionend="composing=false" />
    </div>
  </div>
</template>
<style scoped>
.source-shell{--code-font:'Cascadia Mono',Consolas,'Microsoft YaHei UI',monospace;display:grid;grid-template-columns:calc(var(--digits) + 22px) minmax(0,1fr);border:1px solid var(--surface-border);border-radius:7px;overflow:hidden;background:var(--surface-background);color:var(--text-primary);min-width:0}
.source-shell:focus-within{outline:2px solid var(--color-accent);outline-offset:1px}.source-body{position:relative;min-width:0}
.gutter-clip,.highlight-clip{overflow:hidden;pointer-events:none}.gutter-clip{position:relative;border-right:1px solid var(--surface-border);background:var(--surface-card);color:var(--text-secondary)}
.source-shell pre,.source-shell textarea{font:13px/21px var(--code-font);letter-spacing:0;tab-size:4;white-space:pre;text-align:left;margin:0;box-sizing:border-box;font-variant-ligatures:none}
.source-gutter{position:absolute;width:100%;padding:8px 9px 8px 0;text-align:right!important}.highlight-clip{position:absolute;inset:0}.source-highlight{padding:8px;min-width:max-content}
.source-shell textarea{position:relative;display:block;width:100%;padding:8px;border:0;border-radius:0;outline:none;box-shadow:none;background:transparent;color:transparent;caret-color:var(--text-primary);resize:vertical;min-height:80px;max-height:45vh;overflow:auto}
.source-shell textarea::selection{background:var(--color-accent-fill);color:white}.source-shell.disabled .source-highlight{opacity:.7}.source-shell.composing textarea{color:var(--text-primary);background:var(--surface-background)}
.tok-function{color:#17689c}.tok-field{color:#714094}.tok-number,.tok-literal{color:#85521e}.tok-comment{color:#536d60}
.dark-code .tok-function{color:#84caff}.dark-code .tok-field{color:#d9aff5}.dark-code .tok-number,.dark-code .tok-literal{color:#f1c687}.dark-code .tok-comment{color:#9fbbaa}
@media(forced-colors:active){.source-highlight{visibility:hidden}.source-shell textarea{color:CanvasText}}
</style>
