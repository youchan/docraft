import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { renameKeepingLinks } from '../src/main/renameLinks'
import { pageDir, scanTree } from '../src/main/tree'
import { buildLinkIndex } from '../src/shared/links'
import { applyEdits, findWikiLinks, linkEdits } from '../src/shared/wikiLinks'

type Notes = Record<string, string | Buffer>

/** Create `notes` in a temporary folder, rename the page `from` to `to`, and hand the result to `check`. */
async function afterRename(
  notes: Notes,
  from: string,
  to: string,
  check: (r: {
    read: (p: string) => Promise<string>
    /** Relative path of the page that `[[name]]` opens in the note `note`. */
    opens: (name: string, note: string) => Promise<string | null>
    links: Record<string, Record<string, string>>
    failed: string[]
  }) => Promise<void>
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'docraft-'))
  try {
    for (const [p, text] of Object.entries(notes)) {
      await mkdir(dirname(join(root, p)), { recursive: true })
      await writeFile(join(root, p), text)
    }
    const [src, dest] = [join(root, from), join(root, to)]
    const res = await renameKeepingLinks(root, { [src]: dest, [pageDir(src)]: pageDir(dest) }, async () => {
      await rename(src, dest)
      await rename(pageDir(src), pageDir(dest)).catch(() => undefined)
    })
    const rel = (p: string): string => p.slice(root.length + 1)
    await check({
      read: (p) => readFile(join(root, p), 'utf8'),
      opens: async (name, note) => {
        const hit = buildLinkIndex(root, await scanTree(root)).resolve(name, join(root, note))
        return hit && rel(hit)
      },
      links: Object.fromEntries(Object.entries(res.links).map(([p, r]) => [rel(p), r])),
      failed: res.failed.map(rel)
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('links in every kind of note still open the renamed page', () =>
  afterRename(
    {
      '設計.md': '自分: [[設計]]',
      'a.md': '[[設計]] と [[設計|設計メモ]] と [[ 設計.md ]]',
      'sub/b.md': '[[設計]]',
      '.daily/2026/01/02.md': '[[設計]]',
      '.todo/x.md': '[[設計]]',
      '.todo/.completed/y.md': '[[設計]]'
    },
    '設計.md',
    '仕様.md',
    async ({ read, opens, failed }) => {
      assert.equal(await read('a.md'), '[[仕様]] と [[仕様|設計メモ]] と [[ 仕様.md ]]')
      assert.equal(await read('仕様.md'), '自分: [[仕様]]')
      for (const p of ['sub/b.md', '.daily/2026/01/02.md', '.todo/x.md', '.todo/.completed/y.md']) assert.equal(await read(p), '[[仕様]]')
      assert.equal(await opens('仕様', 'sub/b.md'), '仕様.md')
      assert.deepEqual(failed, [])
    }
  ))

test('everything else is left byte for byte', () => {
  const rest = [
    '---',
    'ref: "[[A]]"',
    '---',
    'A `[[A]]` [A](A.md) [[A]](u) [[AB]] [[missing]] [[todo:00000000-0000-0000-0000-000000000000]] [[2026-01-02]]',
    '```',
    '[[A]]',
    '```',
    ''
  ].join('\r\n')
  return afterRename({ 'A.md': '', 'AB.md': '', 'n.md': rest, 'bom.md': '\uFEFF[[A]]', 'm.md': rest + '[[a|A]]\r\n' }, 'A.md', 'B.md', async ({ read, links }) => {
    assert.equal(await read('n.md'), rest)
    assert.equal(await read('bom.md'), '\uFEFF[[B]]')
    assert.equal(await read('m.md'), rest + '[[B|A]]\r\n')
    assert.deepEqual(links, { 'bom.md': { A: 'B' }, 'm.md': { a: 'B' } })
  })
})

test('path links to child pages follow the renamed parent', () =>
  afterRename({ 'A.md': '[[c]]', 'A/c.md': '[[A]]', 'n.md': '[[A/c]] [[c]]' }, 'A.md', 'B.md', async ({ read, opens }) => {
    assert.equal(await read('n.md'), '[[B/c]] [[c]]')
    assert.equal(await read('B/c.md'), '[[B]]')
    assert.equal(await opens('B/c', 'n.md'), 'B/c.md')
  }))

test('a page with the same name elsewhere is not opened by mistake', () =>
  afterRename(
    { 'x/old.md': '', 'y/new.md': '', 'x/n.md': '[[new]]', 'y/m.md': '[[old]]', 'root.md': '[[old]] [[new]]' },
    'x/old.md',
    'x/new.md',
    async ({ read, opens }) => {
      assert.equal(await read('x/n.md'), '[[y/new]]') // would have been hijacked by x/new
      assert.equal(await read('y/m.md'), '[[x/new]]')
      assert.equal(await read('root.md'), '[[new]] [[y/new]]')
      assert.equal(await opens('new', 'root.md'), 'x/new.md')
    }
  ))

test('a top-level page hidden by a same-named one, or named like a date, gets a full-path link', async () => {
  await afterRename({ 'old.md': '', 'y/new.md': '', 'y/m.md': '[[old]]' }, 'old.md', 'new.md', async ({ read, opens }) => {
    assert.equal(await read('y/m.md'), '[[/new]]')
    assert.equal(await opens('/new', 'y/m.md'), 'new.md')
  })
  await afterRename({ 'old.md': '', 'm.md': '[[old]]' }, 'old.md', '2026-01-02.md', async ({ read }) => {
    assert.equal(await read('m.md'), '[[/2026-01-02]]')
  })
})

test('links that cannot be updated are reported and left alone', async () => {
  await afterRename({ 'A.md': '', 'n.md': '[[A]]' }, 'A.md', 'a|b.md', async ({ read, failed }) => {
    assert.equal(await read('n.md'), '[[A]]')
    assert.deepEqual(failed, ['n.md'])
  })
  const sjis = Buffer.concat([Buffer.from('[[A]] '), Buffer.from([0x90, 0xdd, 0x8c, 0x76])])
  await afterRename({ 'A.md': '', 'n.md': sjis, 'ok.md': '[[A]]' }, 'A.md', 'B.md', async ({ read, failed }) => {
    assert.equal(await read('n.md'), sjis.toString('utf8'))
    assert.equal(await read('ok.md'), '[[B]]')
    assert.deepEqual(failed, ['n.md'])
  })
})

test('the same edits apply to text typed since the file was saved', () => {
  const live = '新しい行 [[A]]\n[[A]] 未保存'
  assert.equal(applyEdits(live, linkEdits(live, { A: 'B' })), '新しい行 [[B]]\n[[B]] 未保存')
  assert.deepEqual(findWikiLinks('[[a|b]]'), [{ name: 'a', from: 2, to: 3 }])
})
