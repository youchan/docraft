import { basename, dirname } from 'node:path/posix'
import { describe, expect, it } from 'vitest'
import { migrateTodos } from '../src/main/index'
import { isUuid, parseDue, parseTitle } from '../src/shared/frontmatter'
import { put, snapshot, tempRoot } from './helpers'

const UUID_A = '11111111-1111-4111-8111-111111111111'

/** Convert `files` and return what is in the documents folder afterwards, with the backup split off. */
async function convert(files: Record<string, string>) {
  const root = await tempRoot()
  await put(root, files)
  await migrateTodos(root)
  const all = Object.entries(await snapshot(root))
  const isBackup = ([path]: [string, string]): boolean => path.startsWith('.todo-backup-')
  return {
    root,
    after: Object.fromEntries(all.filter((e) => !isBackup(e))),
    backup: Object.fromEntries(all.filter(isBackup).map(([p, text]) => [p.replace(/^[^/]+/, '.todo'), text])),
    backupFolders: new Set(all.filter(isBackup).map(([p]) => p.split('/')[0]))
  }
}

/** Path of the only file with this title. */
function pathOf(files: Record<string, string>, title: string): string {
  const hits = Object.keys(files).filter((p) => parseTitle(files[p]) === title)
  expect(hits, `files titled "${title}"`).toHaveLength(1)
  return hits[0]
}

const uuidOf = (path: string): string => basename(path, '.md')

describe('converting title-named TODO files', () => {
  it('renames the file to a UUID and turns the old name into the heading', async () => {
    const { after } = await convert({ '.todo/牛乳を買う.md': '2本\n' })
    const [path] = Object.keys(after)
    expect(Object.keys(after)).toHaveLength(1)
    expect(dirname(path)).toBe('.todo')
    expect(isUuid(uuidOf(path))).toBe(true)
    expect(after[path]).toBe('# 牛乳を買う\n\n2本\n')
  })

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n']
  ])('keeps the frontmatter at the top (%s)', async (_name, nl) => {
    const front = ['---', 'due: 2026-01-31', 'tag: home', '---', ''].join(nl)
    const { after } = await convert({ '.todo/Taxes.md': `${front}body` })
    const text = after[pathOf(after, 'Taxes')]
    expect(text).toBe(`${front}# Taxes\n\nbody`)
    expect(parseDue(text)).toBe('2026-01-31')
  })

  it('converts empty files and .markdown files', async () => {
    const { after } = await convert({ '.todo/Empty.md': '', '.todo/Long.markdown': 'x' })
    expect(after[pathOf(after, 'Empty')]).toBe('# Empty\n\n')
    expect(pathOf(after, 'Long')).toMatch(/\.md$/)
    expect(Object.keys(after)).toHaveLength(2)
  })

  it('keeps subtasks at every depth under their parent', async () => {
    const { after } = await convert({
      '.todo/Trip.md': '',
      '.todo/Trip/Hotel.md': '',
      '.todo/Trip/Hotel/Call.md': 'phone'
    })
    const trip = uuidOf(pathOf(after, 'Trip'))
    const hotel = uuidOf(pathOf(after, 'Hotel'))
    expect(dirname(pathOf(after, 'Hotel'))).toBe(`.todo/${trip}`)
    expect(dirname(pathOf(after, 'Call'))).toBe(`.todo/${trip}/${hotel}`)
    expect(Object.keys(after)).toHaveLength(3)
  })

  it('leaves converted TODOs alone but converts old subtasks below them', async () => {
    const { after } = await convert({ [`.todo/${UUID_A}.md`]: '# Done already\n', [`.todo/${UUID_A}/Old.md`]: '' })
    expect(after[`.todo/${UUID_A}.md`]).toBe('# Done already\n')
    expect(dirname(pathOf(after, 'Old'))).toBe(`.todo/${UUID_A}`)
  })

  it('does not touch completed TODOs or files outside .todo', async () => {
    const others = { '.todo/.completed/Old.md': 'old', 'Note.md': 'note', 'Folder/Page.md': 'page' }
    const { after } = await convert({ ...others, '.todo/New.md': '' })
    expect(after).toMatchObject(others)
  })

  it('keeps an exact copy of the old files next to .todo', async () => {
    const old = { '.todo/A.md': 'a', '.todo/A/B.md': 'b', [`.todo/${UUID_A}.md`]: '# C\n', '.todo/.completed/D.md': 'd' }
    const { backup, backupFolders } = await convert(old)
    expect(backupFolders.size).toBe(1)
    expect(backup).toEqual(old)
  })

  it('changes nothing on the next start', async () => {
    const { root } = await convert({ '.todo/A.md': 'a', '.todo/A/B.md': 'b' })
    const before = await snapshot(root)
    await migrateTodos(root)
    expect(await snapshot(root)).toEqual(before)
  })

  it('changes nothing, and makes no backup, when there is nothing to convert', async () => {
    const files = { [`.todo/${UUID_A}.md`]: '# A\n', '.todo/.completed/Old.md': '', 'Note.md': '' }
    const { after, backupFolders } = await convert(files)
    expect(after).toEqual(files)
    expect(backupFolders.size).toBe(0)
  })

  it('accepts a documents folder without .todo', async () => {
    expect((await convert({ 'Note.md': 'x' })).after).toEqual({ 'Note.md': 'x' })
  })
})

// Known bugs. `it.fails` passes while the bug exists and turns red once it is fixed: then change it to `it`.
describe('known bugs in the conversion', () => {
  it.fails('BUG: loses the due date when the file ends right after the frontmatter', async () => {
    const { after } = await convert({ '.todo/Taxes.md': '---\ndue: 2026-01-31\n---' })
    expect(Object.values(after).map(parseDue)).toEqual(['2026-01-31'])
  })

  it.fails('BUG: drops a # at the end of the title', async () => {
    const { after } = await convert({ '.todo/Learn C#.md': '' })
    expect(Object.values(after).map(parseTitle)).toEqual(['Learn C#'])
  })
})
