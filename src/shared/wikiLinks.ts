import { markdownLanguage } from '@codemirror/lang-markdown'
import type { SyntaxNode } from '@lezer/common'
import type { LinkRenames } from './api'
import { frontmatterEnd } from './frontmatter'

/** Replace `from`..`to` with `insert` (positions in the original text, in order). */
export interface TextEdit {
  from: number
  to: number
  insert: string
}

/** The name part of a `[[name]]` or `[[name|label]]`, without surrounding spaces. */
export interface WikiLinkName {
  name: string
  from: number
  to: number
}

/** The parser sees `[[x]]` as a Link `[x]` wrapped in one more `[` and `]`. `slice` reads the document. */
export function isWikiLink(node: SyntaxNode, slice: (from: number, to: number) => string): boolean {
  return (
    node.name === 'Link' &&
    node.getChildren('LinkMark').length === 2 &&
    node.from > 0 &&
    slice(node.from - 1, node.from) === '[' &&
    slice(node.to, node.to + 1) === ']' &&
    slice(node.to + 1, node.to + 2) !== '('
  )
}

/** Every wiki link the editor shows as one, in order (so not those in code or in the frontmatter). */
export function findWikiLinks(text: string): WikiLinkName[] {
  if (!text.includes('[[')) return []
  const out: WikiLinkName[] = []
  const bodyFrom = frontmatterEnd(text)
  markdownLanguage.parser.parse(text).iterate({
    enter: (ref) => {
      if (ref.name !== 'Link' || ref.from < bodyFrom) return
      if (!isWikiLink(ref.node, (a, b) => text.slice(a, b))) return
      const raw = text.slice(ref.from + 1, ref.to - 1).split('|', 1)[0]
      const name = raw.trim()
      if (!name) return
      const from = ref.from + 1 + raw.indexOf(name)
      out.push({ name, from, to: from + name.length })
    }
  })
  return out
}

/** The edits that replace link names according to `renames`; labels and all other text stay as they are. */
export function linkEdits(text: string, renames: LinkRenames): TextEdit[] {
  return findWikiLinks(text)
    .filter((l) => Object.hasOwn(renames, l.name))
    .map((l) => ({ from: l.from, to: l.to, insert: renames[l.name] }))
}

export function applyEdits(text: string, edits: TextEdit[]): string {
  let out = ''
  let pos = 0
  for (const e of edits) {
    out += text.slice(pos, e.from) + e.insert
    pos = e.to
  }
  return out + text.slice(pos)
}
