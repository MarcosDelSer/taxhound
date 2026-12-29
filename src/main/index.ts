import { app, BrowserWindow, session, shell } from 'electron'
import path from 'path'
import { ejecutarAutoprueba, esAutoprueba, prepararAutoprueba } from './autoprueba'
import { registerIpc } from './ipc'

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    title: 'TaxHound',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      spellcheck: false,
      nodeIntegration: false,
      sandbox: false
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  return win
}

async function start(): Promise<void> {
  if (esAutoprueba()) await prepararAutoprueba()
  // Dos programas abiertos escribirían a la vez en los mismos ficheros.
  else if (!app.requestSingleInstanceLock()) return app.quit()
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  await app.whenReady()
  // El corrector de Chromium descarga diccionarios de internet. Aquí no hace falta: nada sale del equipo.
  session.defaultSession.setSpellCheckerLanguages([])
  session.defaultSession.setSpellCheckerEnabled(false)
  registerIpc()
  const win = createWindow()
  if (esAutoprueba()) {
    win.webContents.once('did-finish-load', () => void ejecutarAutoprueba(win))
    return
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}

start().catch((e) => {
  console.error(e)
  app.exit(1)
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
