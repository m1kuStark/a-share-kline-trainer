import { readdir, readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { TOUR_STEPS } from '../../web/src/onboarding/tourSteps'

const read = (path: string) => readFile(new URL(`../../web/src/${path}`, import.meta.url), 'utf8')
const app = await read('App.vue'), launcher = await read('views/Launcher.vue'), training = await read('views/Training.vue')
const settings = await read('components/TrainingSettings.vue'), library = await read('components/RecordingLibrary.vue')

describe('onboarding integration contracts', () => {
  it('shares one tour shell, keeps existing dialogs and update strip, and gates automatic updates', () => {
    expect(app.match(/<OnboardingTour\b/g)).toHaveLength(1)
    for (const token of ['<WhatsNewDialog', '<UsageHelpDialog', '<UpdateProgressStrip', '@open-onboarding-tour="openOnboardingReplay"', 'defersWhatsNew(', 'data-tour="replay-entry"']) expect(app).toContain(token)
    expect(app.match(/data-tour="tdx-connect"/g)).toHaveLength(2)
  })
  it('uses the same real launcher and IDE targets for first visit and settings replay', async () => {
    const tour = await read('components/OnboardingTour.vue')
    const studio = await read('components/FormulaStudio.vue')
    const guide = await read('onboarding/guide.ts')
    expect(tour).toContain('guidePage(props, editing.value, checkRequested.value)')
    expect(tour).toContain('polygon(evenodd')
    expect(tour).not.toContain('step-illustration')
    for (const id of ['mode', 'stock']) expect(launcher).toContain(`data-guide="${id}"`)
    for (const id of ['new', 'edit', 'validate', 'security', 'preview', 'finish']) expect(studio).toContain(`data-guide="${id}"`)
    expect(guide).not.toMatch(/回放|赞助|排行|历史训练/)
  })
  it('lets Space reach training from either hint button but not from the card', async () => {
    const hint = await read('components/OnboardingTaskHint.vue')
    for (const [name, action] of [['hint-main', 'openCard'], ['hint-skip', "emit('skip')"]]) {
      const tag = hint.match(new RegExp(`<button\\b[^>]*class="${name}"[^>]*>`))?.[0]
      expect(tag, name).toContain(`@click="${action}"`)
      expect(tag).not.toMatch(/@key(?:down|up|press)\b/)
    }
    expect(training).toMatch(/if \([^\n]*closest\?\.\('\[data-onboarding-card\]'\)\) return/)
  })
  it('keeps desktop automatic updates eligible after skipping onboarding', () => {
    const skip = app.match(/function skipOnboarding\(\): void \{[\s\S]*?\n\}/)?.[0]
    expect(skip).toContain('writeOnboardingSeen(')
    expect(skip).not.toContain('autoWhatsNewConsidered')
    expect(app).toContain('defersWhatsNew({ onboardingPending: onboardingAWaiting.value })')
    expect(app).toMatch(/shouldAutoShowWhatsNew\(\{[^}]*desktopChannel:\s*detectUpdateChannel\(desktopUpdatesHolder\.desktopUpdates\) === 'desktop'/)
  })
  it('places the onboarding card above the update strip and below modal dialogs', async () => {
    const tokens = await read('tokens.css'), strip = await read('components/UpdateProgressStrip.vue')
    const cardZ = Number(tokens.match(/--z-onboarding-card:\s*(\d+);/)?.[1])
    const stripZ = Number(strip.match(/\.update-progress-strip\s*\{[^}]*?\bz-index:\s*(\d+);/)?.[1])
    expect(stripZ).toBeLessThan(cardZ)
    expect(cardZ).toBeLessThan(100)
  })
  it('marks real launcher controls and only the local recording entry', () => {
    expect(launcher).toMatch(/<section[^>]*class="launcher-form"[^>]*data-tour="launcher-form"/)
    expect(launcher).toMatch(/<button[^>]*class="submit-button"[^>]*data-tour="launcher-start"/)
    expect(library.match(/data-tour="replay-play"/g)).toHaveLength(1)
  })
  it('replaces only the shortcut slot and preserves its 18px strip', async () => {
    const strip = training.match(/<section class="status-strip"[\s\S]*?<\/section>/)?.[0]
    expect(strip).toMatch(/<OnboardingTaskHint\b[\s\S]*?<span v-else class="shortcut-hint"/)
    for (const anchor of ['training-advance', 'training-draw', 'training-trade', 'training-end', 'settle-report']) expect(training).toContain(`data-tour="${anchor}"`)
    expect(await read('styles.css')).toMatch(/\.status-strip\s*\{[^}]*height:\s*18px;[^}]*flex:\s*0 0 18px/)
  })
  it('uses the same training lock for all three buttons, not the repository link', () => {
    const actions = settings.match(/<div class="settings-actions about-entry-actions">([\s\S]*?)<\/div>/)?.[1] ?? ''
    const buttons = [...actions.matchAll(/(<button\b[^>]*>)\s*([^<]+)<\/button>/g)]
    expect(buttons.map(m => m[2])).toEqual(['更新日志', '使用说明', '新手引导'])
    for (const [_, tag] of buttons) expect(tag).toContain(':disabled="trainingInProgress"')
    expect(buttons[2][1]).toContain('data-tour="about-tour-replay"'); expect(buttons[2][1]).toContain("emit('open-onboarding-tour')")
    expect(actions).toContain(`href="${'https:'}//github.com/m1kuStark/a-share-kline-trainer"`)
    expect(settings).toContain('引导过渡动效')
  })
  it('matches every declared target to a real control', () => {
    const controls: Record<string, [string, string]> = {
      'tdx-connect': [app, 'button'], 'replay-entry': [app, 'button'],
      'launcher-form': [launcher, 'section'], 'launcher-start': [launcher, 'button'],
      'training-advance': [training, 'button'], 'training-trade': [training, 'div'],
      'training-draw': [training, 'button'], 'training-end': [training, 'button'],
      'settle-report': [training, 'div'], 'replay-play': [library, 'button'],
    }
    const secondary: Record<string, string[]> = {
      'launcher-form': ['launcher-start'], 'training-end': ['settle-report'], 'replay-play': ['replay-entry'],
    }
    for (const step of TOUR_STEPS) {
      expect(step.targets, step.id).toEqual(expect.arrayContaining([step.id, ...(secondary[step.id] ?? [])]))
      expect(step.target).toBe(step.targets[0])
      expect(new Set(step.targets).size).toBe(step.targets.length)
      for (const target of step.targets) {
        expect(controls, target).toHaveProperty(target)
        const [source, tag] = controls[target]
        expect(source, target).toMatch(new RegExp(`<${tag}\\b[^>]*\\sdata-tour="${target}"`))
      }
    }
    expect(app.match(/<button\b[^>]*v-(?:else-)?if="[^"]+"[^>]*data-tour="tdx-connect"/g)).toHaveLength(2)
  })
  it('references every anchor declared in the interaction proposal', async () => {
    const proposal = await readFile(new URL('../../docs/proposals/onboarding-tour.md', import.meta.url), 'utf8')
    const declared = new Set([...proposal.matchAll(/data-tour="([^"]+)"/g)].map(match => match[1]))
    const referenced = new Set(TOUR_STEPS.flatMap(step => step.targets))
    expect(declared.size).toBeGreaterThan(0)
    const missing = [...declared].filter(target => !referenced.has(target))
    expect(missing, `Unreferenced proposal anchors: ${missing.join(', ')}`).toEqual([])
  })
  it('blocks the hint only during a real time-axis or middle-button pan', async () => {
    const chart = await read('components/KlineChart.vue')
    const body = (name: string) => chart.match(new RegExp(`function ${name}\\([^\\n]*\\n([\\s\\S]*?)\\n\\}`))?.[1] ?? ''
    expect(chart).toMatch(/panChange:\s*\[boolean\]/)
    expect(body('onPointerDown')).toMatch(/'x_axis_pane'[^{]*\{\s*timeAxisPan = [^\n]+\s+reportPanChange\(\)/)
    expect(body('onPointerDown')).toMatch(/event\.button === 1[^}]*middlePan = \{[^}]*pointerId: event\.pointerId/)
    expect(body('onHostMouseDown')).toMatch(/if \(event\.button === 1\) \{[\s\S]*?dispatchEvent\(synthetic\)[\s\S]*?middlePan\.phase = 'armed'/)
    expect(body('onPointerMove')).toMatch(/middlePan\?\.pointerId === event\.pointerId[^}]*middlePan\.phase === 'armed'[^}]*Math\.hypot\([^)]+\) > 3[^}]*middlePan\.phase = 'panning'\s+reportPanChange\(\)/)
    expect(body('reportPanChange')).toContain("timeAxisPan !== null || middlePan?.phase === 'panning'")
    expect(body('reportPanChange')).toMatch(/if \(panning === reportedPanning\) return[\s\S]*emit\('panChange', panning\)/)
    const finish = body('finishPointerPan')
    expect(finish).toMatch(/middlePan\?\.pointerId === event\.pointerId\) middlePan = null/)
    expect(finish).toMatch(/const (\w+) = timeAxisPan && event\.pointerId === timeAxisPan\.pointerId\s+if \(\1\) \{\s*timeAxisPan = null[\s\S]*reportPanChange\(\)/)
    for (const name of ['handlePointerUp', 'onTimeAxisPanCancel']) expect(body(name)).toContain('finishPointerPan(event)')
    for (const pan of ['timeAxisPan', 'middlePan']) expect(body('cancelTimeAxisPan')).toContain(`finishPointerPan(${pan})`)
    expect(chart).toContain("window.addEventListener('blur', cancelTimeAxisPan)")
    expect(training).toMatch(/onboardingDrawingBlocked = computed\([^\n]*chartPanning\.value/)
    expect(training).toMatch(/<KlineChart\b[^>]*@pan-change="chartPanning = \$event"/)
    expect(training).toMatch(/<OnboardingTaskHint\b[^>]*:blocked="onboardingDrawingBlocked"/)
  })
  it('does not add network destinations or follow a system animation override', async () => {
    for (const name of ['OnboardingTour', 'OnboardingTaskHint', 'OnboardingCard']) {
      const code = await read(`components/${name}.vue`)
      expect(code).not.toMatch(/https?:\/\//i); expect(code).not.toContain('prefers-reduced-motion')
    }
    for (const name of await readdir(new URL('../../web/src/onboarding/', import.meta.url))) {
      if (name.endsWith('.ts')) expect(await read(`onboarding/${name}`)).not.toMatch(/https?:\/\//i)
    }
  })
})
