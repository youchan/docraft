import { utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { purgeCompleted } from '../src/main/index'
import { put, snapshot, tempRoot } from './helpers'

/** Files that cannot be read (as with missing permissions). chmod would not work when the tests run as root. */
const unreadable = vi.hoisted(() => new Set<string>())
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  const readFile = (async (path: string, ...rest: []) => {
    if (unreadable.has(path)) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    return fs.readFile(path, ...rest)
  }) as unknown as typeof fs.readFile
  return { ...fs, readFile }
})

const ID = 'abcdef01-2345-4789-abcd-ef0123456789'
const OTHER = '22222222-2222-4222-8222-222222222222'
const DONE = `.todo/.completed/${ID}.md`
const completed = (date: string): string => `---\ncompleted: ${date}\n---\n# Task\n`

const setNow = (localTime: string): void => void vi.setSystemTime(new Date(localTime))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  setNow('2026-06-15T12:00:00')
})
afterEach(() => {
  vi.useRealTimers()
  unreadable.clear()
})

/** Run the cleanup on `files`; true when the completed TODO `ID` is still there. */
async function isKept(files: Record<string, string>): Promise<boolean> {
  const root = await tempRoot()
  await put(root, files)
  await purgeCompleted(root)
  const after = await snapshot(root)
  const { [DONE]: _before, ...othersBefore } = files
  const { [DONE]: kept, ...othersAfter } = after
  expect(othersAfter, 'the other files').toEqual(othersBefore)
  return kept !== undefined
}

describe('30-day limit', () => {
  // The limit counts from 00:00 (local time) of the `completed:` date.
  it.each([
    ['on the same day', '2026-05-01T23:59:59.999', true],
    ['after 29 days', '2026-05-30T23:59:59.999', true],
    ['at exactly 30 days', '2026-05-31T00:00:00.000', true],
    ['1 ms after 30 days', '2026-05-31T00:00:00.001', false],
    ['after a year', '2027-05-01T00:00:00.000', false]
  ])('completed 2026-05-01, %s: kept = %s', async (_name, now, kept) => {
    setNow(now)
    expect(await isKept({ [DONE]: completed('2026-05-01') })).toBe(kept)
  })

  it.each([
    ['February', '2026-02-10', '2026-03-12'],
    ['a leap day', '2028-02-10', '2028-03-11'],
    ['the end of the year', '2026-12-15', '2027-01-14']
  ])('counts real days across %s', async (_name, date, lastDay) => {
    setNow(`${lastDay}T00:00:00.000`)
    expect(await isKept({ [DONE]: completed(date) })).toBe(true)
    setNow(`${lastDay}T00:00:00.001`)
    expect(await isKept({ [DONE]: completed(date) })).toBe(false)
  })

  it('keeps a TODO whose completion date is in the future', async () => {
    expect(await isKept({ [DONE]: completed('2026-07-01') })).toBe(true)
  })

  it.each([
    ['no completion date', '# Task\n'],
    ['an unreadable completion date', completed('yesterday')]
  ])('uses the time of the last change when there is %s', async (_name, text) => {
    const root = await tempRoot()
    await put(root, { [DONE]: text })
    const changed = new Date('2026-05-01T09:30:00')
    await utimes(join(root, DONE), changed, changed)

    setNow('2026-05-31T09:30:00.000')
    await purgeCompleted(root)
    expect(Object.keys(await snapshot(root))).toEqual([DONE])

    setNow('2026-05-31T09:30:00.001')
    await purgeCompleted(root)
    expect(await snapshot(root)).toEqual({})
  })

  it('deletes only the expired ones and never open TODOs or notes', async () => {
    expect(
      await isKept({
        [DONE]: completed('2020-01-01'),
        [`.todo/.completed/${OTHER}.md`]: completed('2026-06-14'),
        [`.todo/${OTHER}.md`]: completed('2020-01-01'),
        'Note.md': completed('2020-01-01')
      })
    ).toBe(false)
  })

  it('accepts a documents folder without completed TODOs', async () => {
    const root = await tempRoot()
    await purgeCompleted(root)
    expect(await snapshot(root)).toEqual({})
  })
})

describe('expired TODOs that are linked', () => {
  const expired = { [DONE]: completed('2020-01-01') }

  it.each([
    ['a note', 'Note.md', `see [[todo:${ID}]].`],
    ['a .markdown note', 'Note.markdown', `[[todo:${ID}]]`],
    ['a note in a subfolder', 'a/b/c.md', `[[todo:${ID}]]`],
    ['a daily document', '.daily/2026/01/02.md', `- [[todo:${ID}]]\n`],
    ['an open TODO', `.todo/${OTHER}.md`, `# T\n[[todo:${ID}]]`],
    ['a link with a label', 'Note.md', `[[todo:${ID}|my task]]`],
    ['a link in capitals', 'Note.md', `[[TODO:${ID.toUpperCase()}]]`]
  ])('keeps it: %s', async (_name, path, text) => {
    expect(await isKept({ ...expired, [path]: text })).toBe(true)
  })

  it.each([
    ['a link to another TODO', 'Note.md', `[[todo:${OTHER}]]`],
    ['the bare UUID without a link', 'Note.md', ID],
    ['a link in a conversion backup', '.todo-backup-20260101-000000/x.md', `[[todo:${ID}]]`],
    ['a link in node_modules', 'node_modules/x/README.md', `[[todo:${ID}]]`]
  ])('deletes it: %s', async (_name, path, text) => {
    expect(await isKept({ ...expired, [path]: text })).toBe(false)
  })
})

// Known bugs. `it.fails` passes while the bug exists and turns red once it is fixed: then change it to `it`.
describe('known bugs in the cleanup', () => {
  // The editor shows and opens these as normal TODO links (see livePreview.ts and App.tsx).
  it.fails.each([`[[todo: ${ID}]]`, `[[ todo:${ID} ]]`])('BUG: deletes a TODO linked as %s', async (link) => {
    expect(await isKept({ [DONE]: completed('2020-01-01'), 'Note.md': link })).toBe(true)
  })

  it.fails('BUG: deletes a linked TODO when the note with the link cannot be read', async () => {
    const root = await tempRoot()
    await put(root, { [DONE]: completed('2020-01-01'), 'Note.md': `[[todo:${ID}]]` })
    unreadable.add(join(root, 'Note.md'))
    await purgeCompleted(root)
    unreadable.clear()
    expect(Object.keys(await snapshot(root))).toContain(DONE)
  })
})
