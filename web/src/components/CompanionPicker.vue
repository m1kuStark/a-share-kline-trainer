<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { appKittenGaze, appKittenMotion, currentPet, petChoice, setPet } from '../appSettings'
import { PETS, type PetId } from '../companion/pets'
import KittenFace from './KittenFace.vue'

const props = defineProps<{ initial?: boolean }>()
const panel = ref<HTMLElement | null>(null)
const draft = ref(currentPet.value)
const near = ref<PetId | null>(null)
const pat = ref<PetId | null>(null)
let timer: number | undefined
watch(currentPet, value => { draft.value = value })
function preview(id: PetId) {
  draft.value = id
  window.clearTimeout(timer)
  pat.value = id
  timer = window.setTimeout(() => { pat.value = null }, PETS[id].blink)
}
onMounted(() => {
  if (props.initial && panel.value instanceof HTMLDialogElement) panel.value.showModal()
})
onBeforeUnmount(() => {
  window.clearTimeout(timer)
  if (panel.value instanceof HTMLDialogElement) panel.value.close()
})
</script>

<template>
  <component :is="initial ? 'dialog' : 'div'" ref="panel" class="pet-picker" :class="{ 'pet-initial': initial }"
    :aria-labelledby="initial ? 'pet-title' : undefined" @cancel.prevent="setPet('off')" @keydown="initial && $event.stopPropagation()">
    <header v-if="initial" class="pet-header">
      <h2 id="pet-title" tabindex="-1" autofocus>想和谁一起练盘？</h2>
      <p>点一下打招呼，按住来回摸摸它。<span>在「设置 → 陪伴」里可更换或关闭。</span></p>
    </header>
    <fieldset class="pet-choices" aria-label="选择一只陪伴你的猫">
      <label v-for="(spec, id) in PETS" :key="id" class="pet-card" :class="id"
        @pointerenter="near = id" @pointerleave="near = null">
        <input name="pet-selection" type="radio" :aria-label="spec.name" :value="id" :checked="draft === id"
          @change="preview(id)" @keydown.enter.prevent="setPet(id)" />
        <span class="pet-check" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m3 8 3.3 3.6L13 4.9" /></svg></span>
        <KittenFace portrait :pet="id" :presented="near === id" :patted="pat === id" :motion-enabled="appKittenMotion" :gaze="appKittenGaze" />
        <strong>{{ spec.name }}</strong>
        <svg class="pet-stroke" viewBox="0 0 58 10" aria-hidden="true"><path d="M2 6Q28 1 55 5Q47 6 38 8" /></svg>
        <span>{{ spec.intro }}</span>
      </label>
    </fieldset>
    <div class="pet-actions">
      <button v-if="initial || petChoice !== 'off'" class="pet-quiet" type="button" @click="setPet('off')">{{ initial ? '暂不领养' : '关闭陪伴' }}</button>
      <button v-if="!initial && draft !== currentPet" class="pet-quiet" type="button" @click="draft = currentPet">取消</button>
      <button class="pet-choose" type="button" :disabled="!draft || currentPet === draft" @click="draft && setPet(draft)">
        {{ !draft ? '一起练盘' : draft === currentPet ? `${PETS[draft].name}正在陪你` : `和${PETS[draft].name}一起练盘` }}
        <svg v-if="initial || draft !== currentPet" width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 9h13m-5-5 5 5-5 5"/></svg>
      </button>
    </div>
  </component>
</template>

<style scoped>
.pet-picker { container-type: inline-size; min-width: 0; color: var(--text-primary); }
.pet-initial { box-sizing: border-box; width: min(630px, calc(100vw - 24px)); max-width: none; max-height: calc(100dvh - 24px); margin: auto; padding: clamp(14px, 4vw, 25px); border: 1px solid var(--surface-border); border-radius: 18px; background: var(--surface-background); box-shadow: var(--shadow-float-strong); }
.pet-initial::backdrop { background: rgba(20, 20, 25, .44); }
.pet-header { margin: 0 0 21px; text-align: center; }
.pet-header h2 { margin: 0; outline: none; font-size: 22px; line-height: 1.4; letter-spacing: .035em; }
.pet-header p { margin: 6px 0 0; color: var(--text-secondary); font-size: 13px; line-height: 1.5; }
.pet-header p span { display: inline-block; }
.pet-choices { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: clamp(6px, 2cqi, 13px); min-width: 0; border: none; margin: 0; padding: 0; }
.pet-card { --paper: #fff1c9; display: flex; flex-direction: column; align-items: center; position: relative; padding: 16px 2px; border-radius: 15px; background: var(--paper); color: #2a2324; cursor: pointer; user-select: none; font-size: 13px; line-height: 1.5; }
.pet-card.half { --paper: #fee1c9; }
.pet-card.peek { --paper: #e2e5ff; }
body.dark .pet-card.watch { --paper: #ffdc91; }
body.dark .pet-card.half { --paper: #ffdac1; }
body.dark .pet-card.peek { --paper: #c6caff; }
.pet-card input { position: absolute; width: 1px; height: 1px; opacity: 0; }
.pet-card:has(input:focus-visible) { outline: 2px solid var(--focus-ring-color); outline-offset: 3px; }
.pet-card:has(input:checked) { box-shadow: inset 0 0 0 2.5px currentColor; }
.pet-check { position: absolute; top: 8px; right: 8px; display: grid; place-items: center; width: 22px; height: 22px; color: var(--paper); background: #2a2324; border-radius: 50%; opacity: 0; }
input:checked + .pet-check { opacity: 1; }
.pet-picker svg { fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; }
.pet-check svg { width: 15px; height: 15px; }
.pet-card .kitten-art { width: min(86%, 148px); aspect-ratio: 1; margin-bottom: 6px; }
.pet-card strong { font-size: 18px; font-weight: 700; letter-spacing: .12em; text-indent: .12em; }
.pet-stroke { width: 46px; height: 8px; margin-bottom: 6px; }
.pet-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; margin-top: 18px; }
.pet-actions button { display: inline-flex; justify-content: center; align-items: center; gap: 8px; min-height: 40px; padding: 0 14px; border: none; border-radius: 10px; font-size: 14px; }
.pet-quiet { color: var(--text-secondary); background: transparent; }
.pet-quiet:first-child { margin-right: auto; }
.pet-quiet:hover { background: var(--surface-hover); color: var(--text-primary); }
.pet-choose { background: var(--text-primary); color: var(--surface-background); font-weight: 600; }
.pet-choose:not(:disabled):hover { opacity: .87; }
.pet-choose:disabled { color: var(--text-secondary); background: var(--surface-hover); cursor: default; }
@container (max-width: 440px) {
  .pet-header h2 { font-size: 19px; }
  .pet-header p { font-size: 12px; }
  .pet-card { font-size: 11px; padding: 23px 1px 12px; }
  .pet-card strong { font-size: 16px; }
  .pet-check { width: 17px; height: 17px; right: 5px; top: 5px; }
  .pet-actions { flex-wrap: wrap; }
  .pet-actions button { font-size: 13px; padding: 0 7px; }
}
</style>
