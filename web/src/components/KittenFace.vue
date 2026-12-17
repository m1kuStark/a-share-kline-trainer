<script setup lang="ts">
import { ref, onBeforeUnmount, onMounted, watch } from 'vue'
import { fxGateAllows } from '../fx'
import { createCharacterFxHost, type CharacterFxStage } from '../characterfx/host'
import { kittenFxEffect, type KittenExpression, type KittenPhase } from '../characterfx/kitten'

import { useKittenGaze } from '../companion/gaze'
import type { Lean } from '../companion/stroke'
import type { PetId } from '../companion/pets'

const props = withDefaults(defineProps<{
  pet: PetId; gaze: boolean; portrait?: boolean; patted?: boolean; lean?: Lean
  expression?: KittenExpression; presented?: boolean; motionEnabled: boolean; panelOpen?: boolean
  sessionKey?: string | number; playToken?: number; stage?: CharacterFxStage
}>(), { expression: 'neutral' })
const face = ref<HTMLElement | null>(null)
useKittenGaze(face, () => props.pet, () => props.gaze && props.motionEnabled && !props.panelOpen)
const host = createCharacterFxHost(kittenFxEffect, () => props.stage ?? null)
function play(phase: KittenPhase, previous?: KittenExpression) {
  if (!props.portrait && fxGateAllows({ enabled: props.motionEnabled, panelOpen: props.panelOpen })) {
    host.start({ phase, previous, expression: props.expression, next: play })
  }
}
onMounted(() => play('enter'))
watch(() => [props.motionEnabled, props.panelOpen, props.sessionKey, props.playToken, props.presented, props.expression] as const,
  ([enabled, panel, session, token, presented, expression], [wasEnabled, wasPanel, oldSession, oldToken, wasPresented, previous]) => {
    if (props.portrait) return
    if (!enabled || panel || session !== oldSession) host.cancel()
    if (!enabled || panel) return
    if (!wasEnabled || wasPanel) {
      if (!presented) play('breathe') // 重新打开只恢复空闲动作，不补播。
    } else if (session !== oldSession) {
      if (!presented) play('enter')
    } else if (token !== oldToken && expression === 'happy') play('hover')
    else if (!presented && wasPresented) play('rest', previous)
    else if (expression !== previous || presented !== wasPresented) play('switch')
  }, { flush: 'post' })
onBeforeUnmount(host.cancel)

</script>

<template>
  <div ref="face" class="kitten-art" :class="[pet, {
    'rail-tip-face': !portrait, 'is-presented': presented, moving: motionEnabled && !panelOpen,
    patted: patted && !lean && motionEnabled && !panelOpen,
    rubbing: !!lean && motionEnabled && !panelOpen, rightward: lean === 1,
  }]"
    data-kitten-face :data-pet="pet" :data-kitten-expression="expression" aria-hidden="true">
    <svg v-if="pet === 'watch'" class="kitty" viewBox="0 0 144 144" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round">
  <g data-kitten-body>
    <g data-kitten-chest><g data-kitten-head><g class="cranium">
    <path fill="var(--dark)" stroke="var(--rim)" stroke-width="4.6" d="M14 56Q10 36 14 14Q15 8 21 11Q37 17 52 30Q71 26 90 29Q106 15 119 9Q125 6 126 14Q132 36 129 55Q138 72 134 92C131 115 111 126 72 126C35 127 12 116 9 94Q5 73 14 56Z"/>
    <g class="peeper"><g class="eyeball" data-kitten-eyes>
    <path fill="var(--sun)" d="M19 71C19 55 28 45 44 45C59 44 69 55 69 71C70 87 60 98 45 98C30 99 19 89 19 71Z"/>
    <g class="gaze"><ellipse cx="44" cy="72" rx="17.1" ry="18.9" fill="var(--dark)"/><circle cx="37.6" cy="64.4" r="3.6" fill="var(--shine)"/></g>
    </g></g>
    <g class="peeper"><g class="eyeball" data-kitten-eyes>
    <path fill="var(--sun)" d="M75 71C74 55 83 44 99 44C115 43 125 55 125 71C125 87 115 98 100 98C85 98 75 87 75 71Z"/>
    <g class="gaze"><ellipse cx="100" cy="72" rx="17.7" ry="19" fill="var(--dark)"/><circle cx="93.6" cy="64.4" r="3.6" fill="var(--shine)"/></g>
    </g></g>
    <g class="lidder" data-kitten-lids data-kitten-relaxed fill="none" stroke="var(--sun)" stroke-width="5"><path d="M28 80Q44 64 60 78M84 78Q99 63 116 78"/></g>
    <path d="M64 99Q68 103 72 98Q76 103 80 99" fill="none" stroke="var(--sun)" stroke-width="3.1"/>
    </g></g></g>
    <g data-kitten-feet fill="var(--white)" stroke="var(--line)" stroke-width="3.7"><path d="M31 127C31 109 55 108 56 125Q56 133 43 133Q31 134 31 127Z"/><path class="paw" data-kitten-paws d="M89 126C90 109 113 108 114 126Q114 133 101 133Q89 133 89 126Z"/></g>
    </g></svg>
    <svg v-else-if="pet === 'half'" class="kitty" viewBox="0 0 144 144" aria-hidden="true" stroke-linejoin="round" stroke-linecap="round">
  <g data-kitten-body>
    <g data-kitten-tail><path d="M77 118Q104 134 122 117Q140 102 129 91" fill="none" stroke="var(--rim)" stroke-width="21"/><path d="M77 118Q104 134 122 117Q140 102 129 91" fill="none" stroke="var(--ginger)" stroke-width="14"/></g>
    <g transform="rotate(5 70 77)"><g data-kitten-chest><g data-kitten-head><g class="cranium">
    <path fill="var(--white)" stroke="var(--line)" stroke-width="4.5" d="M18 68Q14 49 21 23Q23 15 31 19L54 30Q72 26 84 30L107 17Q119 13 124 33Q129 50 119 60C129 76 134 99 121 113C106 130 33 131 15 113C3 101 8 79 18 68Z"/>
    <path fill="var(--ginger)" d="M71 31Q79 31 84 32L107 19Q118 14 123 34Q127 48 117 60Q116 66 119 71C100 76 88 69 85 56Q81 37 71 31Z"/>
    <path d="M84 30Q90 17 107 16Q123 14 126 36L128 49Q129 57 123 55L101 45Q94 42 94 33" stroke="var(--line)" stroke-width="4.3" fill="var(--ginger)"/>
    <path d="M29 46L30 30L43 38Z" fill="var(--ginger)"/>
    <g class="peeper"><g class="eyeball" data-kitten-eyes><g class="gaze"><ellipse cx="41" cy="78" rx="14.9" ry="20.3" fill="var(--line)"/><ellipse cx="35.5" cy="70.5" rx="3.8" ry="4.3" fill="var(--white)"/></g></g></g>
    <g class="peeper"><g class="eyeball" data-kitten-eyes><g class="gaze"><ellipse cx="96" cy="78" rx="14.9" ry="20.3" fill="var(--line)"/><ellipse cx="90.5" cy="70.5" rx="3.8" ry="4.3" fill="var(--white)"/></g></g></g>
    <path class="lidder" data-kitten-lids data-kitten-relaxed d="M28 83Q41 93 54 83M83 83Q96 93 109 83" fill="none" stroke="var(--line)" stroke-width="4.5"/>
    <ellipse cx="69" cy="94" rx="3.6" ry="4.4" fill="var(--line)"/>
    </g></g></g></g>
    <g data-kitten-feet stroke="var(--line)" stroke-width="4.1" fill="var(--white)"><path d="M40 122C44 107 64 111 63 125Q62 132 49 131Q38 131 40 122Z"/><path class="paw" data-kitten-paws d="M70 125C69 111 88 108 92 122Q94 131 83 131Q70 132 70 125Z"/></g>
    </g></svg>
    <svg v-else class="kitty" viewBox="0 0 144 144" aria-hidden="true" stroke-linejoin="round" stroke-linecap="round">
  <g data-kitten-body>
    <svg x="24" y="-12" width="128" height="156" viewBox="24 -12 128 156" overflow="hidden">
    <path d="M17 64C78 72 84 111 50 133L5 133Z" fill="var(--lav)" stroke="var(--line)" stroke-width="4.4"/>
    <g data-kitten-chest><g data-kitten-head><g class="cranium"><g transform="translate(71 70) rotate(34) scale(.84) translate(-72 -69)">
    <path fill="var(--white)" stroke="var(--line)" stroke-width="4.6" d="M13 50Q8 30 16 8Q18 3 24 7L52 29Q72 25 94 30L122 8Q128 3 129 13Q135 37 128 57C147 91 128 119 97 124Q59 134 32 116C4 103 1 73 13 50Z"/>
    <path d="M95 32L124 10Q132 33 126 54Q121 45 108 39Z" fill="var(--lav)"/>
    <path d="M22 23L37 35L21 40Z" fill="var(--lav)"/>
    <g class="peeper"><g class="eyeball" data-kitten-eyes><ellipse cx="42" cy="74" rx="23" ry="24" fill="var(--white)" stroke="var(--line)" stroke-width="3.6"/><g class="gaze"><circle cx="42" cy="74" r="14.7" fill="var(--line)"/><circle cx="37" cy="68" r="3.5" fill="var(--white)"/></g></g></g>
    <g class="peeper"><g class="eyeball" data-kitten-eyes><ellipse cx="101" cy="74" rx="23" ry="24" fill="var(--white)" stroke="var(--line)" stroke-width="3.6"/><g class="gaze"><circle cx="101" cy="74" r="14.7" fill="var(--line)"/><circle cx="96" cy="68" r="3.5" fill="var(--white)"/></g></g></g>
    <path class="lidder" data-kitten-lids data-kitten-relaxed d="M30 74H54M86 74H110" fill="none" stroke="var(--line)" stroke-width="5"/>
    <path d="M68 93L75 93" stroke="var(--line)" stroke-width="4.6"/>
    </g></g></g></g></svg>
    <path d="M24 7L24 135" stroke="var(--rim)" stroke-width="4.5"/>
    <g data-kitten-feet fill="var(--white)" stroke="var(--line)" stroke-width="4.1"><path class="paw" data-kitten-paws d="M22 65C40 65 41 86 23 88Q9 89 9 77Q9 65 22 65Z"/><path d="M22 104C41 104 42 126 23 127Q9 128 9 115Q9 105 22 104Z"/></g>
    </g></svg>
  </div>
</template>
<style scoped>
.kitten-art { pointer-events: none; --shine: #fff9e9; --dark: #24212a; --sun: #ffdb74; --white: #fffaf0; --ginger: #f89847; --lav: #b0acf1; --line: #362926; --rim: var(--line); --turn: -12deg; }
.half { --line: #3a241d; --turn: 8deg; }
.peek { --line: #272239; --turn: -9deg; }
.rail-tip-face { --rim: #ffefd5; }
/* 放大歪头时，耳尖和爪子也留在窗口内。 */
.rail-tip-face.is-presented [data-kitten-body] { transform-origin: 72px 72px; scale: .93; }
.kitty { display: block; width: 100%; height: auto; overflow: visible; }
.cranium, .peeper, .gaze, .paw, [data-kitten-tail] { transform-box: fill-box; transform-origin: center; }
.cranium { transform-origin: 50% 66%; }
[data-kitten-tail] { transform-origin: 0% 80%; }
.watch .peeper { transform: scale(.78); }
.moving .gaze { transform: translate(var(--eye-x, 0px), var(--eye-y, 0px)); transition: transform 110ms ease-out; }
.half.moving .gaze { transition-duration: 270ms; }
.moving .cranium { transition: transform 260ms cubic-bezier(.24,.85,.38,1.1); }
.half.moving .cranium { transition-delay: 130ms; }
.moving.is-presented .cranium { transform: rotate(var(--turn)) translateY(-2px); }
.peek.moving.is-presented .cranium { transform: translateX(9px) rotate(var(--turn)); }
.lidder { opacity: 0; }
:is(.patted, .rubbing) .eyeball { opacity: 0; }
:is(.patted, .rubbing) .lidder { opacity: 1; }
.patted .paw { animation: paw-tap .32s ease-out; }
.half.moving.patted .cranium { transform: translateY(3px) rotate(9deg); }
.peek.moving.patted .cranium { transform: translateX(-44px) rotate(-8deg); transition-duration: 140ms; }
/* 只在折返时改变姿态，不移动点击热区，也不另外开循环。 */
.moving.rubbing { --lean: -1; --nudge: -6px; }
/* 盯盯的耳朵宽，向左蹭时给窗沿留出描边。 */
.watch.moving.rubbing { --nudge: 2px; }
.moving.rubbing.rightward { --lean: 1; --nudge: 6px; }
.moving.rubbing.is-presented .cranium {
  transform: translate(var(--nudge), -5px) rotate(calc(14deg * var(--lean)));
  transition: transform 140ms ease-out;
}
.half.moving.rubbing .cranium { transition-duration: 210ms; }
.moving.rubbing .paw { transform: translateY(-8px) rotate(calc(12deg * var(--lean))); transition: transform 150ms ease-out; }
@keyframes paw-tap { 45%, 65% { transform: translate(6px,-14px) rotate(18deg); } }
</style>
