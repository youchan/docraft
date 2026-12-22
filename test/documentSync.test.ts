// An outside edit followed by an autosave must lose nothing. Runs on real files in a temp folder.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { writeConflictCopy, writeIfUnchanged } from '../src/main/noteFiles'
import { DocumentSync } from '../src/renderer/src/documentSync'

let root: string
let note: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'docraft-'))
  note = join(root, 'note.md')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const read = (p: string): string => readFileSync(p, 'utf8')
const others = (dir = root): string[] => readdirSync(dir).filter((f) => f !== 'note.md')

/** A stand-in for the editor and the IPC layer, over the real file functions. */
function open(path: string, settleMs = 0) {
  const ed = { text: read(path).replace(/\r\n/g, '\n'), dirty: false, conflicts: [] as string[][], beforeSave: () => {} }
  const sync = new DocumentSync(
    {
      peek: async (p) => {
        try {
          return read(p)
        } catch {
          return null
        }
      },
      save: async (p, text, expected) => {
        ed.beforeSave()
        return writeIfUnchanged(p, text, expected) ? { status: 'saved', path: p } : { status: 'conflict' }
      },
      saveConflictCopy: async (p, text) => {
        const copy = await writeConflictCopy(root, p, text)
        return { path: copy, content: read(copy) }
      },
      getText: () => ed.text,
      isDirty: () => ed.dirty,
      setClean: () => (ed.dirty = false),
      showDiskText: (t) => ((ed.text = t.replace(/\r\n/g, '\n')), true),
      onConflict: (...c) => ed.conflicts.push(c)
    },
    settleMs
  )
  sync.opened(path, read(path))
  const type = (text: string): void => {
    ed.text = text
    ed.dirty = true
  }
  return { ed, sync, type }
}

test('autosave after an outside edit keeps both versions', async () => {
  writeFileSync(note, 'start\n')
  const { ed, sync, type } = open(note)
  type('start\nmine\n')
  writeFileSync(note, 'start\ntheirs\n')
  await sync.flush()

  assert.equal(read(note), 'start\ntheirs\n')
  assert.equal(others().length, 1)
  const copy = join(root, others()[0])
  assert.equal(read(copy), 'start\nmine\n')
  assert.deepEqual(ed.conflicts, [[note, copy]])
  assert.equal(ed.dirty, false)

  // Later edits go on in the copy.
  type('start\nmine\nmore\n')
  await sync.flush()
  assert.equal(read(copy), 'start\nmine\nmore\n')
  assert.equal(read(note), 'start\ntheirs\n')
  assert.equal(others().length, 1)
})

test('normal autosaves write the file, also when two overlap', async () => {
  writeFileSync(note, 'a')
  const { ed, sync, type } = open(note)
  type('ab')
  const first = sync.flush()
  type('abc')
  await Promise.all([first, sync.flush()])
  assert.equal(read(note), 'abc')
  assert.deepEqual(ed.conflicts, [])
  assert.deepEqual(others(), [])
})

test('text typed during a save stays unsaved', async () => {
  writeFileSync(note, 'a')
  const { ed, sync, type } = open(note)
  type('ab')
  ed.beforeSave = () => type('abc')
  await sync.flush()
  assert.equal(read(note), 'ab')
  assert.equal(ed.dirty, true)
})

test('a note without unsaved edits is refreshed, then saves normally', async () => {
  writeFileSync(note, 'a')
  const { ed, sync, type } = open(note)
  assert.equal(await sync.refresh(), false)
  writeFileSync(note, 'theirs')
  assert.equal(await sync.refresh(), true)
  assert.equal(ed.text, 'theirs')
  type('theirs + mine')
  await sync.flush()
  assert.equal(read(note), 'theirs + mine')
  assert.deepEqual(others(), [])
})

test('refresh leaves unsaved edits alone, also when typing starts during the check', async () => {
  writeFileSync(note, 'a')
  const { ed, sync, type } = open(note, 30)
  writeFileSync(note, 'theirs')
  const check = sync.refresh()
  setTimeout(() => type('mine'), 10)
  assert.equal(await check, false)
  assert.equal(ed.text, 'mine')
  await sync.flush()
  assert.equal(read(note), 'theirs')
  assert.equal(read(join(root, others()[0])), 'mine')
})

test('refresh waits for a file that is still being written', async () => {
  writeFileSync(note, 'a')
  const { ed, sync } = open(note, 30)
  writeFileSync(note, '')
  const check = sync.refresh()
  setTimeout(() => writeFileSync(note, 'whole'), 10)
  assert.equal(await check, false)
  assert.equal(ed.text, 'a')
  assert.equal(await sync.refresh(), true)
  assert.equal(ed.text, 'whole')
})

test('a change of line endings alone is not a conflict', async () => {
  writeFileSync(note, 'a\nb\n')
  const { ed, sync, type } = open(note)
  type('a\nb\nc\n')
  writeFileSync(note, 'a\r\nb\r\n')
  await sync.flush()
  assert.equal(read(note), 'a\nb\nc\n')
  assert.deepEqual(ed.conflicts, [])
})

test('a deleted file comes back with unsaved edits or on an explicit save, not by itself', async () => {
  writeFileSync(note, 'a')
  const { ed, sync, type } = open(note)
  unlinkSync(note)
  await sync.refresh()
  await sync.flush()
  assert.deepEqual(readdirSync(root), [])
  assert.equal(ed.text, 'a')
  await sync.saveNow()
  assert.equal(read(note), 'a')
  unlinkSync(note)
  type('ab')
  await sync.flush()
  assert.equal(read(note), 'ab')
})

test('a failed save keeps the edits as unsaved', async () => {
  writeFileSync(note, 'a')
  const { ed, sync, type } = open(note)
  type('ab')
  ed.beforeSave = () => {
    throw new Error('disk full')
  }
  await assert.rejects(sync.flush())
  assert.equal(ed.dirty, true)
  ed.beforeSave = () => {}
  await sync.flush()
  assert.equal(read(note), 'ab')
})

test('a link update by the app is not an outside edit, even with typing during it', async () => {
  writeFileSync(note, '[[old]]')
  const { ed, sync, type } = open(note)
  const rename = sync.exclusive(async () => {
    writeFileSync(note, '[[new]]') // main rewrites the links in the file
    type('[[old]] typed') // while the user keeps typing
    await new Promise((r) => setTimeout(r, 10))
    const edit = (t: string): string => t.replace('old', 'new')
    sync.rewritten(edit)
    type(edit(ed.text))
  })
  await Promise.all([rename, sync.flush()]) // the save waits for the rename
  assert.equal(read(note), '[[new]] typed')
  assert.deepEqual(ed.conflicts, [])
})

test('conflict copies never overwrite, and land where the app shows them', async () => {
  const at = new Date(2026, 0, 2, 3, 4, 5)
  const a = await writeConflictCopy(root, note, 'one', at)
  const b = await writeConflictCopy(root, note, 'two', at)
  assert.equal(a, join(root, 'note (競合コピー 2026-01-02 03.04.05).md'))
  assert.equal(read(a) + read(b), 'onetwo')

  const daily = await writeConflictCopy(root, join(root, '.daily', '2026', '01', '02.md'), 'x', at)
  assert.equal(daily, join(root, '2026-01-02 (競合コピー 2026-01-02 03.04.05).md'))

  const uuid = '11111111-1111-4111-8111-111111111111'
  mkdirSync(join(root, '.todo', '.completed'), { recursive: true })
  const todo = await writeConflictCopy(root, join(root, '.todo', `${uuid}.md`), '# t\n', at)
  assert.match(todo, /\.todo[\\/][0-9a-f-]{36}\.md$/)
  assert.ok(!todo.includes(uuid))
  const done = await writeConflictCopy(root, join(root, '.todo', '.completed', `${uuid}.md`), '---\ncompleted: 2025-12-05\n---\n# t\n', at)
  assert.equal(read(done), '---\ncompleted: 2026-01-02\n---\n# t\n')
})
