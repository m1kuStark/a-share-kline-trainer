<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { basicSetup } from 'codemirror'
import { StreamLanguage, syntaxHighlighting, HighlightStyle } from '@codemirror/language'
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { lintGutter, setDiagnostics } from '@codemirror/lint'
import { EditorView, keymap } from '@codemirror/view'
import { Compartment, EditorState } from '@codemirror/state'
import { defaultKeymap, historyKeymap } from '@codemirror/commands'
import { tags } from '@lezer/highlight'
import { theme as appTheme } from '../theme'
import { filterCompletions, formulaCompletionOptions, type EditorDiagnostic } from '../formulaEditorLanguage'

const props = withDefaults(defineProps<{
  modelValue: string
  disabled?: boolean
  diagnostics?: readonly EditorDiagnostic[]
  parameters?: readonly string[]
  formulaNames?: readonly string[]
  builtinIndicators?: readonly string[]
}>(), {
  disabled: false,
  diagnostics: () => [],
  parameters: () => [],
  formulaNames: () => [],
  builtinIndicators: () => [],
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
    '.cm-content': { padding: '12px 0', caretColor: 'var(--color-accent)' },
    '.cm-gutters': {
      backgroundColor: 'var(--code-gutter)',
      color: 'var(--text-muted)',
      border: 'none',
      borderRight: '1px solid var(--surface-border)',
      paddingLeft: '6px',
    },
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '30px' },
    '.cm-activeLine': { backgroundColor: 'var(--code-active-line)' },
    '.cm-activeLineGutter': { backgroundColor: 'var(--code-active-line)', color: 'var(--text-secondary)' },
    '.cm-selectionBackground, ::selection': { backgroundColor: 'var(--code-selection) !important' },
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
        tdxLanguage,
        syntaxHighlighting(highlightStyle),
        themeCompartment.of(editorTheme()),
        editableCompartment.of(EditorView.editable.of(!props.disabled)),
        lintGutter(),
        autocompletion({ override: [completionSource], activateOnTyping: true, maxRenderedOptions: 60 }),
        keymap.of([
          { key: 'Mod-s', preventDefault: true, run: () => { emit('save'); return true } },
          { key: 'Mod-Enter', preventDefault: true, run: () => { emit('run'); return true } },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of(update => {
          if (update.docChanged && !applyingExternal) emit('update:modelValue', update.state.doc.toString())
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head
            const line = update.state.doc.lineAt(head)
            emit('cursor', line.number, head - line.from + 1)
          }
        }),
        EditorView.contentAttributes.of({ 'aria-label': '公式源码', spellcheck: 'false', autocapitalize: 'off' }),
      ],
    }),
    parent: host.value,
  })
  applyDiagnostics()
}

watch(() => props.modelValue, value => {
  const instance = view.value
  if (!instance || value === instance.state.doc.toString()) return
  applyingExternal = true
  instance.dispatch({ changes: { from: 0, to: instance.state.doc.length, insert: value } })
  applyingExternal = false
})
watch(() => props.diagnostics, applyDiagnostics, { deep: true })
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
  instance.dispatch({ selection: { anchor }, scrollIntoView: true })
  instance.focus()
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

onMounted(createView)
onBeforeUnmount(() => { view.value?.destroy(); view.value = null })
defineExpose({ locate, focus, applyEdit })
</script>

<template>
  <div ref="host" class="formula-code-editor" :class="{ disabled }" />
</template>

<style scoped>
.formula-code-editor {
  height: 100%;
  min-height: 0;
  border: 1px solid var(--surface-border);
  border-radius: 6px;
  background: var(--code-bg);
  overflow: hidden;
}
.formula-code-editor.disabled { opacity: .72; }
.formula-code-editor :deep(.cm-editor) { height: 100%; }
.formula-code-editor :deep(.cm-editor.cm-focused) { outline: none; }
.formula-code-editor :deep(.cm-lintRange-error) {
  background-image: none;
  border-bottom: 2px solid var(--color-danger);
}
.formula-code-editor :deep(.cm-lintRange-warning) {
  background-image: none;
  border-bottom: 2px dotted #b07a1f;
}
</style>
