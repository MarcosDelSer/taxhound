import { app, BrowserWindow } from 'electron'
import { promises as fs } from 'fs'
import path from 'path'

/** Pinta el informe en una ventana oculta, sin JavaScript, y lo guarda como PDF. */
export async function renderPdf(html: string): Promise<Uint8Array> {
  const dir = await fs.mkdtemp(path.join(app.getPath('temp'), 'taxhound-'))
  const file = path.join(dir, 'informe.html')
  const win = new BrowserWindow({
    show: false,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true }
  })
  try {
    await fs.writeFile(file, html, { encoding: 'utf8', mode: 0o600 })
    await win.loadFile(file)
    return await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0.55, bottom: 0.55, left: 0.4, right: 0.4 }
    })
  } finally {
    win.destroy()
    await fs.rm(dir, { recursive: true, force: true })
  }
}
