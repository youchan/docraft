import { readdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'
import type { LinkRenames, RenameResult } from '../shared/api'
import { buildLinkIndex, dailyLinkDate, isTodoLink, type LinkIndex } from '../shared/links'
import { applyEdits, findWikiLinks, linkEdits } from '../shared/wikiLinks'
import { IGNORED_DIRS, MD_EXTS, scanTree } from './tree'

const EXT = /\.(md|markdown)$/i
/** Hidden folders at the top of the documents folder whose notes the app shows. */
const APP_DIRS = new Set(['.daily', '.todo'])

/** Every note the app can open: pages, daily documents and TODOs (completed ones too). */
async function listNotes(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string, allowed: (name: string) => boolean): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.name.startsWith('.') && !allowed(e.name)) continue
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        if (!IGNORED_DIRS.has(e.name)) await walk(full, (n) => dir === root && e.name === '.todo' && n === '.completed')
      } else if (e.isFile() && MD_EXTS.has(extname(e.name).toLowerCase())) out.push(full)
    }
  }
  await walk(root, (n) => APP_DIRS.has(n))
  return out
}

/** macOS may hand back decomposed (NFD) names. */
const samePath = (a: string | null, b: string): boolean => a?.normalize('NFC') === b.normalize('NFC')

/** Read a note, refusing one that is not UTF-8: writing it back would damage it. */
async function readUtf8(file: string): Promise<string> {
  const raw = await readFile(file)
  const text = raw.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(raw)) throw new Error('not UTF-8')
  return text
}

/** The page a link name points to, by the same rules as the editor; null for dates, TODOs and unknown names. */
function resolvePage(index: LinkIndex, name: string, from: string): string | null {
  return isTodoLink(name) || dailyLinkDate(name) ? null : index.resolve(name, from)
}

/**
 * How to write a link in the note `from` so that it opens `target`, staying close to the `old` spelling:
 * as many path segments as before, then longer paths, then the full path with a leading `/`.
 * Null when no `[[…]]` can express it (e.g. the page name contains `|` or `]`).
 */
function linkNameFor(index: LinkIndex, root: string, target: string, from: string, old: string): string | null {
  const segments = target.slice(root.length + 1).replace(EXT, '').split(sep).map((s) => s.normalize('NFC'))
  const ext = EXT.test(old) ? extname(target) : ''
  const before = old.split(/[\\/]/).filter(Boolean).length
  const candidates: string[] = []
  for (let n = Math.min(before, segments.length); n <= segments.length; n++) candidates.push(segments.slice(-n).join('/') + ext)
  candidates.push('/' + segments.join('/') + ext)
  for (const name of candidates) {
    if (!samePath(resolvePage(index, name, from), target)) continue
    const parsed = findWikiLinks(`[[${name}]]`)
    if (parsed.length === 1 && parsed[0].name === name) return name
  }
  return null
}

/**
 * Run `rename`, which moves files on disk as described by `moved` (old path -> new path; a folder stands for
 * everything below it), and rewrite the links that would no longer open the page they opened before.
 * That covers links to the renamed page and to pages below it, and links that the new name would hijack.
 */
export async function renameKeepingLinks(
  root: string,
  moved: Record<string, string>,
  rename: () => Promise<void>
): Promise<Pick<RenameResult, 'links' | 'failed'>> {
  const newPath = (p: string): string => {
    for (const [from, to] of Object.entries(moved)) {
      if (p === from) return to
      if (p.startsWith(from + sep)) return to + p.slice(from.length)
    }
    return p
  }

  // What every link opens now.
  const oldIndex = buildLinkIndex(root, await scanTree(root))
  const targets: { file: string; links: Map<string, string> }[] = []
  const failed: string[] = []
  for (const file of await listNotes(root)) {
    try {
      const links = new Map<string, string>()
      // Lenient decoding: a note in another encoding matters only if one of its links has to change.
      for (const { name } of findWikiLinks(await readFile(file, 'utf8'))) {
        const target = resolvePage(oldIndex, name, file)
        if (target) links.set(name, target)
      }
      if (links.size > 0) targets.push({ file, links })
    } catch {
      failed.push(newPath(file))
    }
  }

  await rename()

  // From here on the rename has happened: a problem with one note must not stop the others.
  const newIndex = buildLinkIndex(root, await scanTree(root))
  const links: Record<string, LinkRenames> = {}
  for (const t of targets) {
    const file = newPath(t.file)
    const renames: LinkRenames = {}
    let incomplete = false
    for (const [name, oldTarget] of t.links) {
      const target = newPath(oldTarget)
      if (samePath(resolvePage(newIndex, name, file), target)) continue
      const next = linkNameFor(newIndex, root, target, file, name)
      if (next === null) incomplete = true
      else renames[name] = next
    }
    if (Object.keys(renames).length > 0) {
      try {
        const text = await readUtf8(file) // read again: it may have been saved since
        await writeFile(file, applyEdits(text, linkEdits(text, renames)), 'utf8')
        links[file] = renames
      } catch {
        incomplete = true
      }
    }
    if (incomplete) failed.push(file)
  }
  return { links, failed }
}
