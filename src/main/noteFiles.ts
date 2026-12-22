import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { access, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, sep } from 'node:path'
import { applyKey } from '../shared/frontmatter'
import { sameText } from '../shared/text'

export async function exists(p: string): Promise<boolean> {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

/** `base` + ext, or `base 2`, `base 3`… until it does not exist in `dir`. */
export async function uniqueName(dir: string, base: string, ext: string): Promise<string> {
  let i = 1
  let name = `${base}${ext}`
  while (await exists(join(dir, name))) name = `${base} ${++i}${ext}`
  return name
}

/**
 * Write `content` only if the file still holds `expected` (what the editor last read or wrote).
 * Returns false, leaving the file alone, when something else changed it. A file that is gone is
 * created again: there is no other version to lose.
 *
 * Read and write are synchronous and back to back to keep the unguarded gap between them minimal.
 */
export function writeIfUnchanged(file: string, content: string, expected: string): boolean {
  let disk: string | null = null
  try {
    disk = readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  if (disk !== null && !sameText(disk, expected) && !sameText(disk, content)) return false
  if (disk !== content) writeFileSync(file, content, 'utf8')
  return true
}

const pad = (n: number): string => String(n).padStart(2, '0')

/**
 * Save the editor's version of `file` as a new file, for when `file` was changed by something else.
 * Never overwrites. Where it goes depends on what `file` is, so that the copy shows up in the app:
 * - TODO: same folder, with a UUID of its own (TODO file names must be UUIDs)
 * - daily document: the top of the documents folder (`.daily` only shows `DD.md` files)
 * - anything else: next to the original
 */
export async function writeConflictCopy(root: string | null, file: string, content: string, now = new Date()): Promise<string> {
  let target: string
  if (root && file.startsWith(join(root, '.todo') + sep)) {
    target = join(dirname(file), `${randomUUID()}.md`)
    // Completed TODOs are purged by this date; start the copy's 30 days now.
    if (dirname(file) === join(root, '.todo', '.completed')) {
      content = applyKey(content, 'completed', `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`)
    }
  } else {
    const ext = extname(file) || '.md'
    let dir = dirname(file)
    let base = basename(file, extname(file))
    const dailyDir = root ? join(root, '.daily') + sep : null
    if (root && dailyDir && file.startsWith(dailyDir)) {
      base = [...dirname(file).slice(dailyDir.length).split(sep), base].join('-')
      dir = root
    }
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}`
    target = join(dir, await uniqueName(dir, `${base} (競合コピー ${stamp})`, ext))
  }
  await writeFile(target, content, { encoding: 'utf8', flag: 'wx' })
  return target
}
