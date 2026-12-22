import { readdir } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { TreeEntry } from '../shared/api'

export const MD_EXTS = new Set(['.md', '.markdown'])
export const IGNORED_DIRS = new Set(['node_modules'])

/** The folder that holds a page's children: same path without `.md` (`A.md` -> `A/`). */
export function pageDir(file: string): string {
  return join(dirname(file), basename(file, extname(file)))
}

/**
 * Scan a folder as a page tree: `A.md` is a page and `A/` holds its children (also pages).
 * A folder without a matching `A.md` shows up as a page that has no file yet (`missing`).
 * Dot-entries and symlinks are skipped.
 */
export async function scanTree(dir: string): Promise<TreeEntry[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const dirs = new Set<string>()
  const files = new Map<string, string>() // base name -> file name
  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    if (e.isDirectory()) {
      if (!IGNORED_DIRS.has(e.name)) dirs.add(e.name)
    } else if (e.isFile() && MD_EXTS.has(extname(e.name).toLowerCase())) {
      const base = basename(e.name, extname(e.name))
      if (!files.has(base)) files.set(base, e.name)
    }
  }
  const out: TreeEntry[] = []
  for (const [base, fileName] of files) {
    const children = dirs.has(base) ? await scanTree(join(dir, base)).catch(() => []) : []
    out.push({ id: join(dir, fileName), name: base, children })
  }
  for (const d of dirs) {
    if (files.has(d)) continue
    out.push({ id: join(dir, `${d}.md`), name: d, children: await scanTree(join(dir, d)).catch(() => []), missing: true })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }))
}
