import { sameText } from '../../shared/text'
import type { SaveResult } from '../../shared/api'

export interface SyncDeps {
  /** Text of the file, or null when it does not exist. */
  peek(path: string): Promise<string | null>
  /** Write, unless the file no longer holds `expected`. */
  save(path: string, content: string, expected: string): Promise<SaveResult | null>
  /** Write `content` to a new file beside `path`. Resolves its path and exact content. */
  saveConflictCopy(path: string, content: string): Promise<{ path: string; content: string }>
  getText(): string
  isDirty(): boolean
  setClean(): void
  /** Show new text from disk without marking the document as edited. False when the editor can't take it right now. */
  showDiskText(text: string): boolean
  /** The editor's version went to `copy`, which is now the open document; `original` was left alone. */
  onConflict(original: string, copy: string): void
}

/** How long a changed file must stay the same before it is loaded, so a half-written file is not shown. */
const SETTLE_MS = 300

/**
 * Keeps the open document and its file in step without losing outside changes. It remembers the text
 * last read from or written to the file (`base`): a file that holds anything else was changed by
 * another program. Such a file is never overwritten; unsaved edits then go to a new file instead.
 */
export class DocumentSync {
  private doc: { path: string; base: string } | null = null
  /** Saves and reloads run one at a time, or a save would mistake the one before it for an outside change. */
  private queue: Promise<unknown> = Promise.resolve()

  private readonly deps: SyncDeps
  private readonly settleMs: number

  constructor(deps: SyncDeps, settleMs = SETTLE_MS) {
    this.deps = deps
    this.settleMs = settleMs
  }

  /** `content` is what the file at `path` holds right now. */
  opened(path: string, content: string): void {
    this.doc = { path, base: content }
  }

  closed(): void {
    this.doc = null
  }

  /** The open file was renamed or moved by the app. */
  moved(path: string): void {
    if (this.doc) this.doc.path = path
  }

  /** Write unsaved edits. Afterwards they are on disk: in the open file, or in a conflict copy. */
  flush(): Promise<void> {
    return this.exclusive(() => (this.deps.isDirty() ? this.write() : Promise.resolve()))
  }

  /** The user asked to save: like flush, but also brings back a file that was deleted. */
  saveNow(): Promise<void> {
    return this.exclusive(async () => {
      const doc = this.doc
      if (doc && (this.deps.isDirty() || (await this.deps.peek(doc.path)) === null)) await this.write()
    })
  }

  /** Load the file again if it changed on disk and there are no unsaved edits. Resolves true when it did. */
  refresh(): Promise<boolean> {
    return this.exclusive(async () => {
      const doc = this.doc
      if (!doc || this.deps.isDirty()) return false
      const path = doc.path
      const disk = await this.deps.peek(path)
      if (disk === null || disk === doc.base) return false
      await new Promise((r) => setTimeout(r, this.settleMs))
      if ((await this.deps.peek(path)) !== disk) return false // still being written; the next check gets it
      if (this.doc !== doc || doc.path !== path || this.deps.isDirty()) return false
      if (!sameText(disk, doc.base) && !this.deps.showDiskText(disk)) return false
      doc.base = disk
      return true
    })
  }

  /** The app itself changed the open file on disk; `edit` turns the old content into the new one. */
  rewritten(edit: (text: string) => string): void {
    if (this.doc) this.doc.base = edit(this.doc.base)
  }

  /** Run `task` while no save or reload is going on. It must not wait for one (flush, saveNow, refresh). */
  exclusive<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task)
    this.queue = result.catch(() => undefined)
    return result
  }

  private async write(): Promise<void> {
    const doc = this.doc
    if (!doc) return
    const original = doc.path
    const text = this.deps.getText()
    const result = await this.deps.save(original, text, doc.base)
    if (!result) return
    if (result.status === 'saved') {
      doc.base = text
    } else {
      const copy = await this.deps.saveConflictCopy(original, text)
      if (this.doc !== doc) return
      doc.path = copy.path
      doc.base = copy.content
      this.deps.onConflict(original, copy.path)
    }
    // Typing may have continued during the write; only clear the flag if nothing changed.
    if (this.doc === doc && this.deps.getText() === text) this.deps.setClean()
  }
}
