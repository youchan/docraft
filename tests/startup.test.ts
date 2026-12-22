import * as electron from 'electron'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import '../src/main/index'
import type { TodoItem, WorkspaceInfo } from '../src/shared/api'
import { isUuid } from '../src/shared/frontmatter'
import { put, tempRoot } from './helpers'

type Handler = (event: { sender: object }) => Promise<unknown>
const { ipcHandlers } = electron as unknown as { ipcHandlers: Map<string, Handler> }

it('opening the documents folder converts old TODOs first, then removes expired ones', async () => {
  const root = await tempRoot()
  const expired = '.todo/.completed/33333333-3333-4333-8333-333333333333.md'
  await put(root, { '.todo/Old.md': 'text', [expired]: '---\ncompleted: 2020-01-01\n---\n# Gone\n' })
  await put(homedir(), { '.docraft/config.toml': `documents_folder = "${root}"\n` }) // temporary home, see setup.ts

  await vi.waitFor(() => expect(ipcHandlers.has('todo:list')).toBe(true))
  const event = { sender: {} }
  const info = (await ipcHandlers.get('workspace:load')!(event)) as WorkspaceInfo
  expect(info.problem).toBeNull()
  expect(info.folder?.root).toBe(root)

  // The conversion is finished when the call returns; the cleanup runs on in the background.
  const todos = (await ipcHandlers.get('todo:list')!(event)) as TodoItem[]
  expect(todos.map((t) => t.title)).toEqual(['Old'])
  expect(isUuid(basename(todos[0].id, '.md'))).toBe(true)
  await vi.waitFor(() => expect(existsSync(join(root, expired))).toBe(false))
})
