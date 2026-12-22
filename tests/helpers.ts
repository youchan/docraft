import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { onTestFinished } from 'vitest'

/** A new temporary documents folder, removed when the test ends. */
export async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'docraft-test-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return root
}

/** Write files given as `relative path -> content`. */
export async function put(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, content, 'utf8')
  }
}

/** Every file below `root` as `relative path -> content` (`/` as separator). */
export async function snapshot(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const e of await readdir(root, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue
    const file = join(e.parentPath, e.name)
    out[relative(root, file).split(sep).join('/')] = await readFile(file, 'utf8')
  }
  return out
}
