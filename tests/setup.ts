import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, vi } from 'vitest'

// The app reads ~/.docraft/config.toml. Point the home folder at an empty temporary folder
// before any app code is loaded, so a test can never reach the real settings or notes.
const home = mkdtempSync(join(tmpdir(), 'docraft-home-'))
process.env['HOME'] = home
process.env['USERPROFILE'] = home
if (homedir() !== home) throw new Error('could not redirect the home folder; refusing to run')

afterAll(() => rmSync(home, { recursive: true, force: true }))

// src/main/index.ts starts the app when it is imported. This stands in for Electron;
// IPC handlers are collected in `ipcHandlers` so that a test can call them.
vi.mock('electron', () => {
  const ipcHandlers = new Map<string, unknown>()
  class BrowserWindow {
    static getAllWindows = (): unknown[] => []
    static fromWebContents = (): null => null
    webContents = { on: vi.fn(), setWindowOpenHandler: vi.fn(), send: vi.fn() }
    on = vi.fn()
    once = vi.fn()
    loadFile = vi.fn()
    loadURL = vi.fn()
  }
  return {
    ipcHandlers,
    app: { whenReady: () => Promise.resolve(), on: vi.fn(), quit: vi.fn() },
    BrowserWindow,
    dialog: {},
    ipcMain: { handle: (name: string, fn: unknown) => ipcHandlers.set(name, fn), on: vi.fn() },
    Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
    session: {
      defaultSession: {
        webRequest: { onBeforeRequest: vi.fn() },
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn()
      }
    },
    shell: {}
  }
})
