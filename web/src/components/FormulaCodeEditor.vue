<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { basicSetup } from 'codemirror'
import { StreamLanguage, syntaxHighlighting, HighlightStyle, indentUnit } from '@codemirror/language'
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { lintGutter, setDiagnostics } from '@codemirror/lint'
import { Decoration, EditorView, keymap, type DecorationSet } from '@codemirror/view'
import { Compartment, EditorSelection, EditorState, Prec, StateEffect, StateField } from '@codemirror/state'
import { defaultKeymap, historyKeymap, indentWithTab } from '@codemirror/commands'
import { tags } from '@lezer/highlight'
import { offsetToLineColumn } from '../formulaSourceIssues'
import type { StudioFailureKind } from '../formulaStudio'
import { theme as appTheme } from '../theme'
import { filterCompletions, formulaCompletionOptions, type EditorDiagnostic } from '../formulaEditorLanguage'
import { formulaSearchMatches, formulaSearchRegex, type FormulaSearchMatch } from '../formulaEditorSearch'

const props = withDefaults(defineProps<{
  modelValue: string
  disabled?: boolean
  diagnostics?: readonly EditorDiagnostic[]
  parameters?: readonly string[]
  formulaNames?: readonly string[]
  builtinIndicators?: readonly string[]
  /** 预览区参数图例联动：要高亮的声明名区间（源码偏移）。 */
  highlight?: { from: number; to: number } | null
  /** V14-FORMULA-10：专有数据调用区间（源码偏移），按行提示用，提示级不改源码。 */
  proprietaryRanges?: readonly { from: number; to: number }[]
  /**
   * V14-FORMULA-CTX-01：预览结果里按行留空的语句——runtime＝本行运行期出错，downstream＝引用了上游出错行。
   * 整行标注（不改源码）；行号是编辑器文本的行号。
   */
  failureLines?: readonly { line: number; kind: StudioFailureKind }[]
}>(), {
  disabled: false,
  diagnostics: () => [],
  parameters: () => [],
  formulaNames: () => [],
  builtinIndicators: () => [],
  highlight: null,
  proprietaryRanges: () => [],
  failureLines: () => [],
})
const emit = defineEmits<{
  'update:modelValue': [value: string]
  cursor: [line: number, column: number]
  save: []
  run: []
}>()

const host = ref<HTMLElement | null>(null)
const view = shallowRef<EditorView | null>(null)
const themeCompartment = new Compartment()
const editableCompartment = new Compartment()
let applyingExternal = false

const searchMatchEffect = StateEffect.define<readonly FormulaSearchMatch[]>()
const searchMatchField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let decorations = value.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (!effect.is(searchMatchEffect)) continue
      decorations = effect.value.length
        ? Decoration.set(effect.value.map((match, index) => Decoration.mark({
          class: index === searchMatchIndex.value ? 'cm-search-match cm-search-current' : 'cm-search-match',
        }).range(match.from, match.to)))
        : Decoration.none
    }
    return decorations
  },
  provide: field => EditorView.decorations.from(field),
})

const searchOpen = ref(false)
const replaceOpen = ref(false)
const searchText = ref('')
const replaceText = ref('')
const caseSensitive = ref(false)
const wholeWord = ref(false)
const regularExpression = ref(false)
const searchError = ref('')
const replaceAnnouncement = ref('')
const searchMatches = shallowRef<FormulaSearchMatch[]>([])
const searchMatchIndex = ref(-1)
const searchInput = ref<HTMLInputElement | null>(null)
const replaceInput = ref<HTMLInputElement | null>(null)
let searchAnnouncementTimer: ReturnType<typeof setTimeout> | undefined

function clearSearchDecorations(instance = view.value): void {
  instance?.dispatch({ effects: searchMatchEffect.of([]) })
}

function refreshSearch(selectFirst = false, fromOffset?: number): void {
  const instance = view.value
  if (!instance) return
  searchError.value = ''
  try {
    const matches = formulaSearchMatches(instance.state.doc.toString(), searchText.value, {
      caseSensitive: caseSensitive.value,
      wholeWord: wholeWord.value,
      regexp: regularExpression.value,
    })
    searchMatches.value = matches
    if (!matches.length) searchMatchIndex.value = -1
    else if (fromOffset !== undefined) {
      searchMatchIndex.value = matches.findIndex(match => match.from >= fromOffset)
      if (searchMatchIndex.value < 0) searchMatchIndex.value = 0
    } else if (selectFirst || searchMatchIndex.value < 0 || searchMatchIndex.value >= matches.length) searchMatchIndex.value = 0
    else searchMatchIndex.value = Math.min(searchMatchIndex.value, matches.length - 1)
    instance.dispatch({ effects: searchMatchEffect.of(matches) })
    const active = matches[searchMatchIndex.value]
    if (active) instance.dispatch({ effects: EditorView.scrollIntoView(active.from, { y: 'nearest' }) })
  } catch {
    searchMatches.value = []
    searchMatchIndex.value = -1
    searchError.value = '正则表达式无效'
    clearSearchDecorations(instance)
  }
}

function setSearchOption(option: 'case' | 'word' | 'regex'): void {
  if (option === 'case') caseSensitive.value = !caseSensitive.value
  else if (option === 'word') wholeWord.value = !wholeWord.value
  else regularExpression.value = !regularExpression.value
  refreshSearch(true)
}

async function openSearch(showReplace = false): Promise<void> {
  const instance = view.value
  if (instance) {
    const range = instance.state.selection.main
    if (!range.empty && range.to - range.from <= 200
      && instance.state.doc.lineAt(range.from).number === instance.state.doc.lineAt(range.to).number) {
      searchText.value = instance.state.sliceDoc(range.from, range.to)
      searchMatchIndex.value = -1
    }
  }
  searchOpen.value = true
  if (showReplace) replaceOpen.value = true
  refreshSearch(true)
  await nextTick()
  const input = searchInput.value
  input?.focus()
  if (input && searchText.value) input.select()
}

async function closeSearch(): Promise<void> {
  searchOpen.value = false
  await nextTick()
  view.value?.focus()
}

function focusSearchField(): void {
  const input = replaceOpen.value && !props.disabled ? replaceInput.value : searchInput.value
  input?.focus()
}

function moveSearch(direction: 1 | -1): void {
  const instance = view.value
  if (!instance || !searchMatches.value.length || searchMatchIndex.value < 0) return
  searchMatchIndex.value = (searchMatchIndex.value + direction + searchMatches.value.length) % searchMatches.value.length
  instance.dispatch({
    selection: EditorSelection.single(searchMatches.value[searchMatchIndex.value].from, searchMatches.value[searchMatchIndex.value].to),
    effects: [
      searchMatchEffect.of(searchMatches.value),
      EditorView.scrollIntoView(searchMatches.value[searchMatchIndex.value].from, { y: 'nearest' }),
    ],
  })
  instance.focus()
  if (searchOpen.value) focusSearchField()
}

function replaceCurrent(): void {
  const instance = view.value
  const match = searchMatches.value[searchMatchIndex.value]
  if (props.disabled || !instance || !match) return
  const expression = formulaSearchRegex(searchText.value, {
    caseSensitive: caseSensitive.value, wholeWord: wholeWord.value, regexp: regularExpression.value,
  })
  if (!expression) return
  const replacement = match.text.replace(expression, replaceText.value)
  instance.dispatch({
    changes: { from: match.from, to: match.to, insert: replacement },
    selection: EditorSelection.cursor(match.from + replacement.length),
    scrollIntoView: true,
  })
  refreshSearch(true, match.from + replacement.length)
}

function replaceEveryMatch(): void {
  const instance = view.value
  if (props.disabled || !instance || !searchMatches.value.length) return
  const expression = formulaSearchRegex(searchText.value, {
    caseSensitive: caseSensitive.value, wholeWord: wholeWord.value, regexp: regularExpression.value,
  })
  if (!expression) return
  const source = instance.state.doc.toString()
  const count = searchMatches.value.length
  const replaced = source.replace(expression, replaceText.value)
  instance.dispatch({ changes: { from: 0, to: source.length, insert: replaced }, selection: EditorSelection.cursor(replaced.length) })
  searchMatchIndex.value = -1
  refreshSearch(true)
  replaceAnnouncement.value = `已替换 ${count} 处`
  if (searchAnnouncementTimer !== undefined) clearTimeout(searchAnnouncementTimer)
  searchAnnouncementTimer = setTimeout(() => { replaceAnnouncement.value = '' }, 4000)
}

function toggleReplace(): void {
  replaceOpen.value = !replaceOpen.value
  if (replaceOpen.value) void nextTick(focusSearchField)
}

type LineDrag = { pointerId: number; anchorLine: number; lastX: number; lastY: number }
let lineDrag: LineDrag | null = null
let lineDragCapture: HTMLElement | null = null
let pointerHandlers: { view: EditorView; down: (event: PointerEvent) => void; move: (event: PointerEvent) => void; up: (event: PointerEvent) => void; cancel: (event: PointerEvent) => void; mouseDown: (event: MouseEvent) => void; mouseMove: (event: MouseEvent) => void; mouseUp: (event: MouseEvent) => void } | null = null
let lineDragFrame = 0

function lineRangeSelection(instance: EditorView, anchorLine: number, targetLine: number): EditorSelection {
  const first = instance.state.doc.line(Math.min(anchorLine, targetLine))
  const last = instance.state.doc.line(Math.max(anchorLine, targetLine))
  return anchorLine <= targetLine
    ? EditorSelection.single(first.from, last.to)
    : EditorSelection.single(last.to, first.from)
}

function updateLineDrag(instance: EditorView, x: number, y: number): void {
  if (!lineDrag) return
  const bounds = instance.scrollDOM.getBoundingClientRect()
  const clampedY = Math.max(bounds.top + 1, Math.min(bounds.bottom - 1, y))
  if (y < bounds.top) instance.scrollDOM.scrollTop -= Math.max(8, Math.min(48, bounds.top - y))
  else if (y > bounds.bottom) instance.scrollDOM.scrollTop += Math.max(8, Math.min(48, y - bounds.bottom))
  const gutter = document.elementFromPoint(x, clampedY)?.closest<HTMLElement>('.cm-lineNumbers .cm-gutterElement')
  const gutterLine = Number(gutter?.textContent?.trim())
  const position = gutterLine ? null : instance.posAtCoords({ x: bounds.left + Math.min(90, bounds.width / 2), y: clampedY })
  const targetLine = gutterLine || (position == null
    ? Math.max(1, Math.min(instance.state.doc.lines, instance.state.doc.lineAt(instance.state.selection.main.head).number))
    : instance.state.doc.lineAt(position).number)
  instance.dispatch({ selection: lineRangeSelection(instance, lineDrag.anchorLine, targetLine) })
  lineDrag.lastX = x
  lineDrag.lastY = y
}

function autoScrollLineDrag(instance: EditorView): void {
  cancelAnimationFrame(lineDragFrame)
  const step = () => {
    if (!lineDrag) return
    const bounds = instance.scrollDOM.getBoundingClientRect()
    if (lineDrag.lastY < bounds.top || lineDrag.lastY > bounds.bottom) {
      updateLineDrag(instance, lineDrag.lastX, lineDrag.lastY)
      lineDragFrame = requestAnimationFrame(step)
    }
  }
  lineDragFrame = requestAnimationFrame(step)
}

function finishLineDrag(instance: EditorView, event?: PointerEvent): void {
  if (!lineDrag || (event && event.pointerId !== lineDrag.pointerId)) return
  cancelAnimationFrame(lineDragFrame)
  const pointerId = lineDrag.pointerId
  lineDrag = null
  const target = lineDragCapture
  lineDragCapture = null
  if (target?.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
}

function handlePointerDown(event: PointerEvent, instance: EditorView): boolean {
  if (!event.isPrimary || event.button !== 0) return false
  const target = event.target
  if (!(target instanceof Element)) return false
  const gutter = target.closest<HTMLElement>('.cm-lineNumbers .cm-gutterElement')
  if (gutter) {
    const number = Number(gutter.textContent?.trim())
    if (!Number.isInteger(number) || number < 1 || number > instance.state.doc.lines) return false
    event.preventDefault()
    event.stopPropagation()
    const line = instance.state.doc.line(number)
    if (event.shiftKey) {
      const anchor = instance.state.selection.main.anchor
      const from = Math.min(anchor, line.from)
      const to = Math.max(anchor, line.to)
      instance.dispatch({ selection: EditorSelection.single(anchor <= line.from ? anchor : to, anchor <= line.from ? to : from) })
      return true
    }
    lineDrag = { pointerId: event.pointerId, anchorLine: number, lastX: event.clientX, lastY: event.clientY }
    lineDragCapture = instance.dom
    try { instance.dom.setPointerCapture(event.pointerId) } catch { /* The editor remains usable if pointer capture is unavailable. */ }
    instance.dispatch({ selection: lineRangeSelection(instance, number, number) })
    return true
  }
  if (event.detail === 3 && target.closest('.cm-line')) {
    const position = instance.posAtCoords({ x: event.clientX, y: event.clientY })
    if (position == null) return false
    event.preventDefault()
    event.stopPropagation()
    const line = instance.state.doc.lineAt(position)
    instance.dispatch({ selection: EditorSelection.single(line.from, line.to) })
    return true
  }
  return false
}

function handleMouseDown(event: MouseEvent, instance: EditorView): void {
  if (event.button !== 0) return
  const target = event.target
  if (!(target instanceof Element)) return
  const gutter = target.closest<HTMLElement>('.cm-lineNumbers .cm-gutterElement')
  if (lineDrag && lineDrag.pointerId !== -1) { event.preventDefault(); event.stopPropagation(); return }
  if (gutter) {
    const number = Number(gutter.textContent?.trim())
    if (!Number.isInteger(number) || number < 1 || number > instance.state.doc.lines) return
    event.preventDefault(); event.stopPropagation()
    const line = instance.state.doc.line(number)
    if (event.shiftKey) {
      const anchor = instance.state.selection.main.anchor
      const from = Math.min(anchor, line.from), to = Math.max(anchor, line.to)
      instance.dispatch({ selection: EditorSelection.single(anchor <= line.from ? anchor : to, anchor <= line.from ? to : from) })
      return
    }
    lineDrag = { pointerId: -1, anchorLine: number, lastX: event.clientX, lastY: event.clientY }
    lineDragCapture = null
    instance.dispatch({ selection: lineRangeSelection(instance, number, number) })
    return
  }
  if (event.detail === 3 && target.closest('.cm-line')) {
    const position = instance.posAtCoords({ x: event.clientX, y: event.clientY })
    if (position == null) return
    event.preventDefault(); event.stopPropagation()
    const line = instance.state.doc.lineAt(position)
    instance.dispatch({ selection: EditorSelection.single(line.from, line.to) })
  }
}

function attachPointerHandlers(instance: EditorView): void {
  const down = (event: PointerEvent) => { if (handlePointerDown(event, instance)) { event.preventDefault(); event.stopPropagation() } }
  const move = (event: PointerEvent) => { if (handlePointerMove(event, instance)) { event.preventDefault(); event.stopPropagation() } }
  const up = (event: PointerEvent) => { if (lineDrag && event.pointerId === lineDrag.pointerId) { event.preventDefault(); event.stopPropagation(); finishLineDrag(instance, event) } }
  const cancel = (event: PointerEvent) => { if (lineDrag && event.pointerId === lineDrag.pointerId) finishLineDrag(instance, event) }
  const mouseDown = (event: MouseEvent) => handleMouseDown(event, instance)
  const mouseMove = (event: MouseEvent) => { if (lineDrag?.pointerId === -1) { event.preventDefault(); updateLineDrag(instance, event.clientX, event.clientY); autoScrollLineDrag(instance) } }
  const mouseUp = () => { if (lineDrag?.pointerId === -1) finishLineDrag(instance) }
  instance.dom.addEventListener('pointerdown', down, true)
  instance.dom.addEventListener('pointermove', move, true)
  instance.dom.addEventListener('pointerup', up, true)
  instance.dom.addEventListener('pointercancel', cancel, true)
  instance.dom.addEventListener('mousedown', mouseDown, true)
  instance.dom.addEventListener('mousemove', mouseMove, true)
  instance.dom.addEventListener('mouseup', mouseUp, true)
  pointerHandlers = { view: instance, down, move, up, cancel, mouseDown, mouseMove, mouseUp }
}

function detachPointerHandlers(): void {
  if (!pointerHandlers) return
  const { view: instance, down, move, up, cancel, mouseDown, mouseMove, mouseUp } = pointerHandlers
  instance.dom.removeEventListener('pointerdown', down, true)
  instance.dom.removeEventListener('pointermove', move, true)
  instance.dom.removeEventListener('pointerup', up, true)
  instance.dom.removeEventListener('pointercancel', cancel, true)
  instance.dom.removeEventListener('mousedown', mouseDown, true)
  instance.dom.removeEventListener('mousemove', mouseMove, true)
  instance.dom.removeEventListener('mouseup', mouseUp, true)
  pointerHandlers = null
}
function handlePointerMove(event: PointerEvent, instance: EditorView): boolean {
  if (!lineDrag || event.pointerId !== lineDrag.pointerId) return false
  event.preventDefault()
  event.stopPropagation()
  updateLineDrag(instance, event.clientX, event.clientY)
  autoScrollLineDrag(instance)
  return true
}

const scrollerId = 'formula-scroller-' + useId()
const thumb = ref<HTMLElement | null>(null)
let resizeObserver: ResizeObserver | undefined
let drag: { pointerId: number; grabOffset: number } | null = null

function measureHScroll({ scrollDOM: el }: EditorView) {
  const max = el.scrollWidth - el.clientWidth
  if (max <= 0 || el.offsetHeight - el.clientHeight >= 4) return null
  const now = Math.max(0, Math.min(max, el.scrollLeft))
  const position = (100 * now / max) + '%'
  return {
    verticalGutter: el.offsetWidth > el.clientWidth,
    values: { 'aria-valuemin': 0, 'aria-valuemax': max, 'aria-valuenow': Math.round(now) },
    // left 相对滑轨，translateX 相对滑块；两者之差是实际可拖距离（含 24px 下限）。
    thumbStyle: { width: (100 * el.clientWidth / el.scrollWidth) + '%', left: position, transform: 'translateX(-' + position + ')' },
  }
}
const hscroll = shallowRef<ReturnType<typeof measureHScroll>>(null)
const hscrollMeasure = {
  read: measureHScroll,
  write(result: ReturnType<typeof measureHScroll>) {
    if (!result) endThumbDrag()
    hscroll.value = result
  },
}
function requestHScroll(): void { view.value?.requestMeasure(hscrollMeasure) }

function startThumbDrag(event: PointerEvent): void {
  if (drag || !event.isPrimary || event.button !== 0 || !thumb.value) return
  event.preventDefault() // 不移动源码光标，也不让浏览器重新滚到光标。
  thumb.value.setPointerCapture(event.pointerId)
  drag = { pointerId: event.pointerId, grabOffset: event.clientX - thumb.value.getBoundingClientRect().left }
}
function moveThumb(event: PointerEvent): void {
  const el = view.value?.scrollDOM, handle = thumb.value
  if (!drag || event.pointerId !== drag.pointerId || !el || !handle?.parentElement) return
  const track = handle.parentElement.getBoundingClientRect(), travel = track.width - handle.getBoundingClientRect().width
  if (travel <= 0) return
  const fraction = (event.clientX - track.left - drag.grabOffset) / travel
  el.scrollLeft = Math.max(0, Math.min(1, fraction)) * (el.scrollWidth - el.clientWidth)
}
function endThumbDrag(event?: PointerEvent): void {
  if (!drag || (event && event.pointerId !== drag.pointerId)) return
  const id = drag.pointerId
  drag = null
  if (thumb.value?.hasPointerCapture(id)) thumb.value.releasePointerCapture(id)
}
function scrollByKey(event: KeyboardEvent): void {
  const el = view.value?.scrollDOM
  if (!el) return
  switch (event.key) {
    case 'ArrowLeft': el.scrollLeft -= 40; break
    case 'ArrowRight': el.scrollLeft += 40; break
    case 'PageUp': el.scrollLeft -= el.clientWidth; break
    case 'PageDown': el.scrollLeft += el.clientWidth; break
    case 'Home': el.scrollLeft = 0; break
    case 'End': el.scrollLeft = el.scrollWidth - el.clientWidth; break
    default: return
  }
  event.preventDefault()
}

const setLocateFlash = StateEffect.define<number | null>()
const locateMark = Decoration.line({ class: 'cm-locate-flash' })
const locateField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setLocateFlash)) return effect.value === null ? Decoration.none : Decoration.set([locateMark.range(effect.value)])
    }
    return tr.docChanged ? Decoration.none : value
  },
  provide: field => EditorView.decorations.from(field),
})
let flashTimer: ReturnType<typeof setTimeout> | undefined
let flashFrame = 0

/** 预览区参数图例联动：把悬停的输出名声明处标出来（CodeMirror Decoration）。 */
const setHighlight = StateEffect.define<{ from: number; to: number } | null>()
const highlightMark = Decoration.mark({ class: 'cm-preview-highlight' })
const highlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let decorations = value.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (!effect.is(setHighlight)) continue
      const target = effect.value
      if (!target) { decorations = Decoration.none; continue }
      const length = transaction.state.doc.length
      const from = Math.max(0, Math.min(target.from, length))
      const to = Math.max(from, Math.min(target.to, length))
      decorations = to > from ? Decoration.set([highlightMark.range(from, to)]) : Decoration.none
    }
    return decorations
  },
  provide: field => EditorView.decorations.from(field),
})

/** V14-FORMULA-10：专有数据调用区间标注（提示级；只标不改）。 */
const setProprietary = StateEffect.define<readonly { from: number; to: number }[]>()
const proprietaryMark = Decoration.mark({ class: 'cm-proprietary-mark' })
const proprietaryField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let decorations = value.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (!effect.is(setProprietary)) continue
      const length = transaction.state.doc.length
      const ranges = effect.value
        .map(range => ({ from: Math.max(0, Math.min(range.from, length)), to: Math.max(0, Math.min(range.to, length)) }))
        .filter(range => range.to > range.from)
        .sort((a, b) => a.from - b.from)
      decorations = ranges.length ? Decoration.set(ranges.map(range => proprietaryMark.range(range.from, range.to))) : Decoration.none
    }
    return decorations
  },
  provide: field => EditorView.decorations.from(field),
})

/** V14-FORMULA-CTX-01：按行留空的语句整行标注（出错行与受其影响的下游行）。 */
const setFailureLines = StateEffect.define<readonly { line: number; kind: StudioFailureKind }[]>()
const runtimeFailureLine = Decoration.line({ class: 'cm-failure-line cm-failure-line-runtime' })
const unsupportedFailureLine = Decoration.line({ class: 'cm-failure-line cm-failure-line-runtime cm-failure-line-unsupported' })
const downstreamFailureLine = Decoration.line({ class: 'cm-failure-line cm-failure-line-downstream' })
const failureField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let decorations = value.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (!effect.is(setFailureLines)) continue
      const doc = transaction.state.doc
      const seen = new Set<number>()
      const ranges = []
      for (const item of effect.value) {
        if (!Number.isInteger(item.line) || item.line < 1 || item.line > doc.lines || seen.has(item.line)) continue
        seen.add(item.line)
        const line = doc.line(item.line)
        const mark = item.kind === 'downstream' ? downstreamFailureLine : item.kind === 'unsupported' ? unsupportedFailureLine : runtimeFailureLine
        ranges.push(mark.range(line.from))
      }
      ranges.sort((a, b) => a.from - b.from)
      decorations = ranges.length ? Decoration.set(ranges) : Decoration.none
    }
    return decorations
  },
  provide: field => EditorView.decorations.from(field),
})

type StreamState = { comment: boolean }

const tdxLanguage = StreamLanguage.define<StreamState>({
  name: 'tdx-formula',
  startState: () => ({ comment: false }),
  tokenTable: {
    output: tags.definition(tags.variableName),
    assignment: tags.definition(tags.variableName),
    function: tags.function(tags.variableName),
    variable: tags.variableName,
    keyword: tags.keyword,
    literal: tags.string,
    number: tags.number,
    comment: tags.comment,
    operator: tags.operator,
    punctuation: tags.punctuation,
  },
  token(stream, state) {
    if (state.comment) {
      const end = stream.string.indexOf('}', stream.pos)
      if (end < 0) { stream.skipToEnd(); return 'comment' }
      stream.pos = end + 1
      state.comment = false
      return 'comment'
    }
    if (stream.eatSpace()) return null
    if (stream.match('{')) {
      const end = stream.string.indexOf('}', stream.pos)
      if (end < 0) { state.comment = true; stream.skipToEnd() }
      else stream.pos = end + 1
      return 'comment'
    }
    if (stream.match('//')) { stream.skipToEnd(); return 'comment' }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/) || stream.match(/^'(?:[^'\\]|\\.)*'?/)) return 'literal'
    if (stream.match(/^\d+(?:\.\d+)?/)) return 'number'
    if (stream.match(/^[A-Za-z_㐀-鿿][A-Za-z0-9_㐀-鿿]*/)) {
      const rest = stream.string.slice(stream.pos)
      if (/^\s*\(/.test(rest)) return 'function'
      if (/^\s*:=/.test(rest)) return 'assignment'
      if (/^\s*:(?!=)/.test(rest)) return 'output'
      const word = stream.current().toUpperCase()
      if (['AND', 'OR', 'NOT'].includes(word) || /^(COLOR|LINETHICK|DOTLINE|NODRAW|DRAWNULL|STICK|VOLSTICK)/.test(word)) return 'keyword'
      return 'variable'
    }
    if (stream.match(/^:=/) || stream.match(/^!=/) || stream.match(/^[+\-*/<>=!]/)) return 'operator'
    stream.next()
    return 'punctuation'
  },
})

const highlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: tags.string, color: 'var(--code-string)' },
  { tag: tags.number, color: 'var(--code-number)' },
  { tag: tags.function(tags.variableName), color: 'var(--code-function)' },
  { tag: tags.variableName, color: 'var(--code-variable)' },
  { tag: tags.definition(tags.variableName), color: 'var(--code-output)', fontWeight: '600' },
  { tag: tags.keyword, color: 'var(--code-keyword)' },
  { tag: tags.operator, color: 'var(--code-operator)' },
  { tag: tags.punctuation, color: 'var(--code-operator)' },
])

function editorTheme(): ReturnType<typeof EditorView.theme> {
  return EditorView.theme({
    '&': {
      height: '100%',
      color: 'var(--text-primary)',
      backgroundColor: 'var(--code-bg)',
      fontSize: '13px',
    },
    '.cm-scroller': {
      fontFamily: "'Cascadia Code', 'Cascadia Mono', 'Consolas', 'JetBrains Mono', monospace",
      lineHeight: '1.7',
      overflow: 'auto',
    },
    '.cm-content': { padding: 'var(--locate-top, 12px) 0 var(--locate-bottom, 12px)', caretColor: 'var(--color-accent)' },
    '.cm-gutters': {
      userSelect: 'none',
      backgroundColor: 'var(--code-gutter)',
      color: 'var(--text-muted)',
      border: 'none',
      borderRight: '1px solid var(--surface-border)',
      paddingLeft: '6px',
    },
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '30px' },
    '.cm-activeLine': { backgroundColor: 'var(--code-active-line)' },
    /* CodeMirror writes a negative z-index inline on cm-layer; this editor-scoped override raises only its translucent selection layer above active-line backgrounds. */
    '.cm-selectionLayer': { zIndex: '1 !important', pointerEvents: 'none' },
    '.cm-activeLineGutter': { backgroundColor: 'var(--code-active-line)', color: 'var(--text-secondary)' },
    '.cm-selectionBackground': { backgroundColor: 'var(--code-selection)', opacity: '.56' },
    '& ::selection': { backgroundColor: 'var(--code-selection)' },
    '.cm-selectionMatch': { backgroundColor: 'transparent', outline: 'none' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-accent)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--surface-card)',
      border: '1px solid var(--surface-border)',
      borderRadius: '6px',
      boxShadow: '0 10px 30px #0d192733',
      color: 'var(--text-primary)',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: 'var(--surface-selected)',
      color: 'var(--text-primary)',
    },
    '.cm-completionDetail': { color: 'var(--text-muted)', fontStyle: 'normal' },
    '.cm-panels': { backgroundColor: 'var(--surface-background)', color: 'var(--text-primary)' },
    '.cm-searchMatch': { backgroundColor: 'var(--code-selection)', outline: '1px solid var(--color-accent)' },
  }, { dark: appTheme.value === 'dark' })
}

function completionSource(context: CompletionContext): CompletionResult | null {
  const word = context.matchBefore(/[A-Za-z0-9_㐀-鿿]*/)
  if (!word) return null
  if (word.from === word.to && !context.explicit) return null
  const options = formulaCompletionOptions({
    parameters: props.parameters,
    formulas: props.formulaNames,
    builtinIndicators: props.builtinIndicators,
  })
  return {
    from: word.from,
    options: filterCompletions(options, word.text).map(option => ({
      label: option.label,
      type: option.type === 'parameter' ? 'variable' : option.type,
      detail: option.detail,
      apply: option.apply ?? option.label,
    })),
    validFor: /^[A-Za-z0-9_㐀-鿿]*$/,
  }
}

function applyDiagnostics(): void {
  const instance = view.value
  if (!instance) return
  const diagnostics = props.diagnostics.map(item => ({
    from: Math.min(item.from, instance.state.doc.length),
    to: Math.min(Math.max(item.to, item.from + 1), instance.state.doc.length),
    severity: item.severity,
    message: item.message,
  })).filter(item => item.to > item.from || instance.state.doc.length === 0)
  instance.dispatch(setDiagnostics(instance.state, diagnostics))
}

function createView(): void {
  if (!host.value) return
  view.value = new EditorView({
    state: EditorState.create({
      doc: props.modelValue,
      extensions: [
        basicSetup,
        indentUnit.of('  '),
        searchMatchField,
        tdxLanguage,
        syntaxHighlighting(highlightStyle),
        themeCompartment.of(editorTheme()),
        editableCompartment.of(EditorView.editable.of(!props.disabled)),
        lintGutter(),
        highlightField,
        proprietaryField,
        failureField,
        locateField,
        autocompletion({ override: [completionSource], activateOnTyping: true, maxRenderedOptions: 60 }),
        Prec.highest(keymap.of([
          { key: 'Mod-f', preventDefault: true, run: () => { void openSearch(); return true } },
          { key: 'Mod-h', preventDefault: true, run: () => { void openSearch(true); return true } },
          { key: 'F3', preventDefault: true, run: () => { moveSearch(1); return true } },
          { key: 'Shift-F3', preventDefault: true, run: () => { moveSearch(-1); return true } },
          { key: 'Escape', preventDefault: true, run: () => { if (!searchOpen.value) return false; void closeSearch(); return true } },
          { key: 'Alt-c', preventDefault: true, run: () => { if (!searchOpen.value) return false; setSearchOption('case'); return true } },
          { key: 'Alt-w', preventDefault: true, run: () => { if (!searchOpen.value) return false; setSearchOption('word'); return true } },
          { key: 'Alt-r', preventDefault: true, run: () => { if (!searchOpen.value) return false; setSearchOption('regex'); return true } },
          indentWithTab,
          { key: 'Mod-s', preventDefault: true, run: () => { emit('save'); return true } },
          { key: 'Mod-Enter', preventDefault: true, run: () => { emit('run'); return true } },
          ...defaultKeymap,
          ...historyKeymap,
        ])),
        EditorView.updateListener.of(update => {
          // geometryChanged 也包括 modelValue 外部替换产生的 docChanged。
          if (update.geometryChanged || update.viewportChanged) requestHScroll()
          if (update.docChanged) {
            cancelAnimationFrame(flashFrame)
            update.view.dom.style.removeProperty('--locate-top')
            update.view.dom.style.removeProperty('--locate-bottom')
          }
          if (update.docChanged) queueMicrotask(() => refreshSearch())
          if (update.docChanged && !applyingExternal) emit('update:modelValue', update.state.doc.toString())
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head
            const line = update.state.doc.lineAt(head)
            emit('cursor', line.number, head - line.from + 1)
          }
        }),
        // contenteditable=false 时仍要让源码区能获得焦点，才能接收 Mod-f 和 Mod-h。
        EditorView.contentAttributes.of({ 'aria-label': '公式源码', spellcheck: 'false', autocapitalize: 'off', tabindex: '0' }),
      ],
    }),
    parent: host.value,
  })
  attachPointerHandlers(view.value)
  view.value.scrollDOM.id = scrollerId
  view.value.scrollDOM.addEventListener('scroll', requestHScroll, { passive: true })
  resizeObserver = new ResizeObserver(requestHScroll)
  resizeObserver.observe(host.value)
  requestHScroll()
  applyDiagnostics()
  view.value?.dispatch({ effects: setHighlight.of(props.highlight ?? null) })
  view.value?.dispatch({ effects: setProprietary.of(props.proprietaryRanges) })
  view.value?.dispatch({ effects: setFailureLines.of(props.failureLines) })
}

watch(() => props.modelValue, value => {
  const instance = view.value
  if (!instance || value === instance.state.doc.toString()) return
  applyingExternal = true
  instance.dispatch({ changes: { from: 0, to: instance.state.doc.length, insert: value } })
  applyingExternal = false
})
watch(() => props.diagnostics, applyDiagnostics, { deep: true })
watch(() => props.highlight, value => {
  view.value?.dispatch({ effects: setHighlight.of(value ?? null) })
})
watch(() => props.proprietaryRanges, value => {
  view.value?.dispatch({ effects: setProprietary.of(value) })
}, { deep: true })
watch(() => props.failureLines, value => {
  view.value?.dispatch({ effects: setFailureLines.of(value) })
}, { deep: true })
watch(() => props.disabled, disabled => {
  view.value?.dispatch({ effects: editableCompartment.reconfigure(EditorView.editable.of(!disabled)) })
})
watch(appTheme, () => {
  view.value?.dispatch({ effects: themeCompartment.reconfigure(editorTheme()) })
})

function locate(line: number, column: number): void {
  const instance = view.value
  if (!instance) return
  const safeLine = Math.max(1, Math.min(line, instance.state.doc.lines))
  const docLine = instance.state.doc.line(safeLine)
  const anchor = Math.min(docLine.to, docLine.from + Math.max(0, column - 1))
  clearTimeout(flashTimer)
  cancelAnimationFrame(flashFrame)
  // 首尾几行（包括只有两行的草稿）本来没有足够的滚动余量；只在定位时补足。
  const height = instance.defaultLineHeight
  const half = (instance.scrollDOM.clientHeight - height) / 2
  instance.dom.style.setProperty('--locate-top', Math.max(12, half - (safeLine - 1) * height) + 'px')
  instance.dom.style.setProperty('--locate-bottom', Math.max(12, half - (instance.state.doc.lines - safeLine) * height) + 'px')
  const reveal = () => {
    instance.dispatch({ selection: { anchor }, effects: [
      EditorView.scrollIntoView(anchor, { y: 'center', x: 'center', yMargin: 24, xMargin: 24 }), setLocateFlash.of(docLine.from),
    ] })
    instance.focus() // 归还焦点时同步原生选区，否则浏览器会把刚定位的光标退回旧列。
    flashTimer = setTimeout(() => instance.dispatch({ effects: setLocateFlash.of(null) }), 900)
  }
  if (instance.state.field(locateField).size) {
    instance.dispatch({ effects: setLocateFlash.of(null) })
    // 留出一次绘制机会，重复点击同一行也重新开始两次脉冲。
    flashFrame = requestAnimationFrame(() => { flashFrame = requestAnimationFrame(reveal) })
  } else reveal()
}

function locateOffset(offset: number): void {
  const { line, column } = offsetToLineColumn(props.modelValue, offset)
  locate(line, column)
}

/** 一键修复入口：在编辑器内做一次可撤销的局部改动（不写公式库、不触发保存）。 */
function applyEdit(from: number, to: number, insert: string): void {
  const instance = view.value
  if (!instance) return
  const length = instance.state.doc.length
  const start = Math.max(0, Math.min(from, length))
  const end = Math.max(start, Math.min(to, length))
  instance.dispatch({ changes: { from: start, to: end, insert }, scrollIntoView: true })
}

function focus(): void { view.value?.focus() }

function handleSearchPanelKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault(); event.stopPropagation(); void openSearch(); return
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'h') {
    event.preventDefault(); event.stopPropagation(); void openSearch(true); return
  }
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); void closeSearch(); return }
  if (event.key === 'F3' || (event.key === 'Enter' && event.target instanceof HTMLInputElement)) {
    event.preventDefault(); event.stopPropagation(); moveSearch(event.shiftKey ? -1 : 1); return
  }
  if (event.altKey && ['c', 'w', 'r'].includes(event.key.toLowerCase())) {
    event.preventDefault(); event.stopPropagation()
    setSearchOption(event.key.toLowerCase() === 'c' ? 'case' : event.key.toLowerCase() === 'w' ? 'word' : 'regex')
  }
}

onBeforeUnmount(() => {
  if (searchAnnouncementTimer !== undefined) clearTimeout(searchAnnouncementTimer)
  cancelAnimationFrame(lineDragFrame)
  lineDrag = null
})

onMounted(createView)
onBeforeUnmount(() => {
  endThumbDrag()
  resizeObserver?.disconnect()
  view.value?.scrollDOM.removeEventListener('scroll', requestHScroll)
  clearTimeout(flashTimer)
  cancelAnimationFrame(flashFrame)
  finishLineDrag(view.value!)
  detachPointerHandlers()
  clearSearchDecorations()
  view.value?.destroy(); view.value = null
})
defineExpose({ locate, locateOffset, focus, applyEdit })
</script>

<template>
  <div class="formula-code-editor" :class="{ disabled }">
    <div ref="host" class="cm-host" />
    <section v-if="searchOpen" class="formula-search-panel" role="search" aria-label="在公式源码中查找" @keydown.capture="handleSearchPanelKeydown">
      <div class="formula-search-row">
        <input ref="searchInput" v-model="searchText" role="searchbox" aria-label="查找" placeholder="查找" @input="refreshSearch(true)" />
        <span class="formula-search-count" aria-live="polite">{{ searchError || replaceAnnouncement || (searchMatches.length ? `第 ${searchMatchIndex + 1} 个，共 ${searchMatches.length} 个` : '无结果') }}</span>
        <button type="button" class="search-option" :aria-pressed="caseSensitive" aria-label="区分大小写" title="区分大小写（Alt+C）" @click="setSearchOption('case')">Aa</button>
        <button type="button" class="search-option" :aria-pressed="wholeWord" aria-label="全字匹配" title="全字匹配（Alt+W）" @click="setSearchOption('word')">ab|</button>
        <button type="button" class="search-option" :aria-pressed="regularExpression" aria-label="使用正则" title="使用正则表达式（Alt+R）" @click="setSearchOption('regex')">.*</button>
        <button type="button" aria-label="上一个" title="上一个（Shift+F3 / Shift+Enter）" @click="moveSearch(-1)">↑</button>
        <button type="button" aria-label="下一个" title="下一个（F3 / Enter）" @click="moveSearch(1)">↓</button>
        <button type="button" :aria-label="replaceOpen ? '收起替换' : '展开替换'" title="切换替换行（Ctrl+H）" :aria-expanded="replaceOpen" @click="toggleReplace">⇵</button>
        <button type="button" aria-label="关闭查找" title="关闭（Esc）" @click="closeSearch">×</button>
      </div>
      <div v-if="replaceOpen" class="formula-search-row formula-replace-row">
        <input ref="replaceInput" v-model="replaceText" aria-label="替换" placeholder="替换" :disabled="disabled" :title="disabled ? '内置公式只读，不能替换' : undefined" />
        <button type="button" aria-label="替换" :disabled="disabled || searchMatchIndex < 0" :title="disabled ? '内置公式只读，不能替换' : '替换当前匹配并跳到下一个'" @click="replaceCurrent">替换</button>
        <button type="button" aria-label="全部替换" :disabled="disabled || !searchMatches.length" :title="disabled ? '内置公式只读，不能替换' : '替换全部匹配'" @click="replaceEveryMatch">全部替换</button>
      </div>
    </section>
    <div v-if="hscroll" class="cm-hscroll" :class="{ 'has-vertical-gutter': hscroll.verticalGutter }"
      role="scrollbar" aria-orientation="horizontal" aria-label="公式源码横向滚动" :aria-controls="scrollerId"
      v-bind="hscroll.values" title="拖动查看超长行" tabindex="0" @keydown="scrollByKey">
      <div ref="thumb" class="cm-hscroll-thumb" :style="hscroll.thumbStyle" v-bind="hscroll.values"
        @pointerdown="startThumbDrag" @pointermove="moveThumb" @pointerup="endThumbDrag"
        @pointercancel="endThumbDrag" @lostpointercapture="endThumbDrag" />
    </div>
  </div>
</template>

<style scoped>
.formula-code-editor {
  position: relative;
  min-width: 0;
  height: 100%;
  min-height: 0;
  border: 1px solid var(--surface-border);
  border-radius: 6px;
  background: var(--code-bg);
  --formula-search-match: rgba(244, 183, 64, .24);
  --formula-search-current: rgba(244, 153, 43, .5);
  overflow: hidden;
}
.formula-code-editor.disabled { opacity: .72; }
:global(body.dark) .formula-code-editor { --formula-search-match: rgba(183, 139, 56, .3); --formula-search-current: rgba(227, 148, 42, .58); }
.formula-code-editor :deep(.cm-search-match) { background: var(--formula-search-match); border-radius: 2px; }
.formula-code-editor :deep(.cm-search-current) { background: var(--formula-search-current); outline: 1px solid color-mix(in srgb, var(--color-accent) 55%, transparent); }
.cm-host, .formula-code-editor :deep(.cm-editor) { height: 100%; }
.formula-search-panel { position: absolute; z-index: 5; top: 10px; right: 12px; width: min(500px, calc(100% - 24px)); min-width: min(420px, calc(100% - 24px)); padding: 8px; display: grid; gap: 6px; border: 1px solid var(--surface-border); border-radius: 8px; background: var(--surface-card); color: var(--text-primary); box-shadow: 0 12px 32px rgba(0, 0, 0, .24); }
.formula-search-row { min-width: 0; display: flex; align-items: center; gap: 5px; }
.formula-search-row input { min-width: 0; height: 32px; padding: 5px 8px; border: 1px solid var(--surface-border); border-radius: 5px; background: var(--code-bg); color: var(--text-primary); outline: none; }
.formula-search-row input:focus-visible { border-color: var(--color-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-accent) 24%, transparent); }
.formula-search-row > input:first-child { flex: 1 1 130px; }
.formula-search-count { flex: 0 1 100px; min-width: 56px; overflow: hidden; color: var(--text-muted); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.formula-search-row button { flex: 0 0 auto; min-width: 30px; height: 30px; padding: 0 7px; border: 1px solid transparent; border-radius: 5px; background: transparent; color: var(--text-primary); font-size: 13px; }
.formula-search-row button:hover:not(:disabled) { background: var(--surface-hover); }
.formula-search-row button[aria-pressed="true"] { border-color: var(--surface-border); background: var(--surface-selected); color: var(--color-accent); }
.formula-search-row button:focus-visible { outline: 2px solid var(--focus-ring-color); outline-offset: 1px; }
.formula-search-row button:disabled, .formula-search-row input:disabled { cursor: not-allowed; opacity: .55; }
.formula-replace-row input { flex: 1 1 auto; }
.cm-hscroll {
  position: absolute;
  z-index: 2;
  bottom: 0;
  left: 2px;
  right: 2px;
  height: 10px;
  border-radius: 5px;
  background: var(--surface-hover);
  box-shadow: inset 0 0 0 1px var(--surface-border);
  user-select: none;
}
.cm-hscroll.has-vertical-gutter { right: 12px; }
.cm-hscroll:focus-visible { outline: 1px solid var(--text-muted); outline-offset: -1px; }
.cm-hscroll-thumb {
  position: absolute;
  top: 0;
  height: 100%;
  min-width: 24px;
  border-radius: inherit;
  background: var(--text-muted);
  cursor: grab;
  touch-action: none;
}
.cm-hscroll-thumb:active { cursor: grabbing; }
/* 原生横向滚动条占位的环境沿用原生轨道，不叠加自绘滑轨。 */
.formula-code-editor :deep(.cm-scroller)::-webkit-scrollbar { width: 10px; height: 10px; }
.formula-code-editor :deep(.cm-scroller)::-webkit-scrollbar-track { background: transparent; }
.formula-code-editor :deep(.cm-scroller)::-webkit-scrollbar-thumb { background: var(--surface-border); border: 2px solid transparent; background-clip: content-box; border-radius: 6px; }
.formula-code-editor :deep(.cm-scroller)::-webkit-scrollbar-thumb:hover { background: var(--text-muted); background-clip: content-box; }
.formula-code-editor :deep(.cm-scroller)::-webkit-scrollbar-corner { background: transparent; }
.formula-code-editor :deep(.cm-editor.cm-focused) { outline: none; }
.formula-code-editor :deep(.cm-lintRange-error) {
  background-image: none;
  text-decoration: underline wavy var(--color-danger);
  text-underline-offset: 3px;
}
.formula-code-editor :deep(.cm-lintRange-warning) {
  background-image: none;
  border-bottom: 2px dotted #b07a1f;
}
/* V14-FORMULA-10：专有数据调用的按行提示标记（提示级，不改源码） */
.formula-code-editor :deep(.cm-proprietary-mark) {
  background-image: none;
  border-bottom: 2px dotted #b07a1f;
}
/* V14-FORMULA-CTX-01：按行留空的语句——出错行标红、受上游影响的行标黄（整行底色 + 左侧竖条）。 */
.formula-code-editor :deep(.cm-failure-line-runtime) {
  background-color: rgba(192, 57, 43, .10);
  box-shadow: inset 3px 0 0 var(--color-danger);
}
.formula-code-editor :deep(.cm-failure-line-downstream) {
  background-color: rgba(176, 122, 31, .12);
  box-shadow: inset 3px 0 0 #b07a1f;
}
.formula-code-editor :deep(.cm-locate-flash) { animation: cm-locate-flash .42s ease-in-out 2; }
@keyframes cm-locate-flash { 0%, 100% { background-color: transparent; } 50% { background-color: rgba(245, 158, 11, .4); } }
@media (prefers-reduced-motion: reduce) {
  .formula-code-editor :deep(.cm-locate-flash) { animation: none; background-color: rgba(245, 158, 11, .25); }
}
/* 预览区参数图例联动：悬停图例项时标出该输出名的声明处 */
.formula-code-editor :deep(.cm-preview-highlight) {
  background: var(--code-selection);
  border-radius: 3px;
}
</style>
