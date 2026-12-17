<script setup lang="ts">
import { TOUR_TOTAL, type TourStep } from '../onboarding/tourSteps'

defineProps<{ step: TourStep; motion: boolean }>()
const emit = defineEmits<{ close: []; skip: [] }>()
</script>

<template>
  <article class="onboarding-card hint-card" :class="{ 'with-motion': motion }" role="dialog" aria-modal="false" data-onboarding-card :aria-labelledby="`tour-title-${step.id}`" @keydown.esc.stop.prevent="emit('close')">
    <header class="card-head">
      <p class="card-progress">第一章 · 开始训练　{{ step.index }}/{{ TOUR_TOTAL }}</p>
      <button type="button" class="close-button" aria-label="关闭新手引导" @click="emit('close')">×</button>
    </header>
    <h2 :id="`tour-title-${step.id}`" tabindex="-1">{{ step.title }}</h2>
    <p>{{ step.body }}</p>
    <footer>
      <button type="button" class="secondary-button" @click="emit('skip')">本场跳过</button>
      <button type="button" class="primary-button" @click="emit('close')">知道了</button>
    </footer>
  </article>
</template>

<style scoped>
.onboarding-card { box-sizing: border-box; width: min(344px, calc(100vw - 32px)); padding: 18px; border: 1px solid var(--surface-border, #dce3e8); border-radius: 12px; background: var(--surface-card, #f7f9f8); color: var(--text-primary, #1d2b39); box-shadow: 0 12px 36px rgb(16 31 45 / .22); }
.onboarding-card.with-motion { animation: card-enter 180ms ease-out both; }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 24px; }
.card-progress { margin: 0; color: var(--text-secondary, #627180); font-size: 12px; }
.close-button { border: 0; color: inherit; background: transparent; font-size: 21px; line-height: 1; }
h2 { margin: 10px 0 7px; font-size: 17px; line-height: 1.4; }
h2:focus { outline: none; }
.onboarding-card > p:not(.card-progress) { margin: 0; font-size: 13px; line-height: 1.65; }
footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
footer button { min-height: 32px; padding: 5px 12px; border: 1px solid var(--surface-border, #dce3e8); border-radius: 6px; cursor: pointer; }
.primary-button { border-color: var(--color-accent-fill, #24697a); background: var(--color-accent-fill, #24697a); color: #fff; }
.secondary-button { background: transparent; color: inherit; }
.hint-card { width: min(312px, calc(100vw - 32px)); }
@keyframes card-enter { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
</style>
