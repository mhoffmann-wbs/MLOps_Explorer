// CodeMirror setup: theme from the app's CSS variables, language by file extension, conflict-marker highlighting.
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { yaml } from '@codemirror/lang-yaml'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { RangeSetBuilder, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

export function languageFor(path: string): Extension[] {
  if (path.endsWith('.py')) return [python()]
  if (path.endsWith('.md')) return [markdown()]
  if (/\.ya?ml$/.test(path)) return [yaml()]
  return []
}

export const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--surface)', color: 'var(--text)', fontSize: '13px' },
  '.cm-content': { fontFamily: 'var(--mono)', caretColor: 'var(--accent)' },
  '.cm-gutters': { backgroundColor: 'var(--surface-2)', color: 'var(--text-3)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--accent) 6%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--accent) 25%, transparent) !important' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)' },
  '.cm-scroller': { overflow: 'auto' },
})

export const highlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: 'var(--syn-keyword)' },
    { tag: [t.string, t.special(t.string)], color: 'var(--syn-string)' },
    { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
    { tag: [t.number, t.bool, t.null], color: 'var(--syn-number)' },
    { tag: [t.function(t.variableName), t.function(t.definition(t.variableName))], color: 'var(--syn-function)' },
    { tag: [t.heading], color: 'var(--syn-keyword)', fontWeight: '700' },
    { tag: [t.propertyName, t.definition(t.propertyName)], color: 'var(--syn-function)' },
  ]),
)

const ours = Decoration.line({ class: 'cm-conflict-ours' })
const theirs = Decoration.line({ class: 'cm-conflict-theirs' })
const marker = Decoration.line({ class: 'cm-conflict-marker' })

function conflictDecorations(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>()
  let section: 'none' | 'ours' | 'theirs' = 'none'
  for (let i = 1; i <= view.state.doc.lines; i++) {
    const line = view.state.doc.line(i)
    if (line.text.startsWith('<<<<<<<')) {
      b.add(line.from, line.from, marker)
      section = 'ours'
    } else if (line.text === '=======' && section === 'ours') {
      b.add(line.from, line.from, marker)
      section = 'theirs'
    } else if (line.text.startsWith('>>>>>>>') && section === 'theirs') {
      b.add(line.from, line.from, marker)
      section = 'none'
    } else if (section !== 'none') b.add(line.from, line.from, section === 'ours' ? ours : theirs)
  }
  return b.finish()
}

export const conflictHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = conflictDecorations(view)
    }
    update(u: ViewUpdate) {
      if (u.docChanged) this.decorations = conflictDecorations(u.view)
    }
  },
  { decorations: (v) => v.decorations },
)
