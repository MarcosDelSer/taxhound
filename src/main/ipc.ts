import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import path from 'path'
import type { Browser } from 'playwright'
import { Store } from '../core/model/store'
import { avisosDeRepetidos } from '../core/model/repetidos'
import type {
  ClasificacionFiscal,
  DecisionRepetido,
  DateRange,
  ProviderConfig,
  ReportFormat,
  SyncResult
} from '../core/model/types'
import { getConnector } from '../core/connectors/registry'
import { borrarSesionesSinProveedor } from '../core/connectors/sesiones'
import type { ConnectorContext } from '../core/connectors/types'
import { SantanderConnector } from '../core/connectors/santander'
import { matchInvoices } from '../core/reconcile/matcher'
import { computeTaxSummary, localToday } from '../core/tax/engine'
import { generateReport } from '../core/report/generate'
import { congelarPresentados, type PerfilFiscal } from '../core/tax/modelo130'
import { abrirNavegador } from './navegador'
import { renderPdf } from './pdf'

let _store: Store | null = null
// Lazy so app.getPath('userData') is only called once the app is ready.
const getStore = (): Store => (_store ??= new Store(path.join(app.getPath('userData'), 'data')))

const sessionDir = (): string => path.join(app.getPath('userData'), 'sessions')

let browser: Browser | null = null

async function connectorContext(): Promise<ConnectorContext> {
  // Headful on purpose: the user must be able to type credentials and
  // approve SCA challenges. Credentials are never seen or stored by the app.
  if (!browser?.isConnected()) browser = await abrirNavegador()
  return {
    browser,
    sessionDir: sessionDir(),
    downloadDir: path.join(app.getPath('userData'), 'downloads'),
    onStatus: (message) => {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send('status', message)
      }
    }
  }
}

export function registerIpc(): void {
  // Versiones anteriores no borraban la sesión al quitar un proveedor.
  getStore()
    .getProviders()
    .then((ps) => borrarSesionesSinProveedor(sessionDir(), ps.map((p) => p.id)))
    .catch((e) => console.error(e))

  ipcMain.handle('providers:list', () => getStore().getProviders())

  ipcMain.handle('providers:save', async (_e, providers: ProviderConfig[]) => {
    // Primero comprueba que se puede leer: con el fichero dañado no se borra nada.
    await getStore().getProviders()
    // Las sesiones antes que la lista: si no se pueden borrar, el proveedor sigue a la vista y se avisa.
    await borrarSesionesSinProveedor(sessionDir(), providers.map((p) => p.id))
    await getStore().saveProviders(providers)
    return getStore().getProviders()
  })

  ipcMain.handle('providers:connect', async (_e, providerId: string) => {
    const providers = await getStore().getProviders()
    const config = providers.find((p) => p.id === providerId)
    if (!config) throw new Error(`Unknown provider ${providerId}`)
    const ctx = await connectorContext()
    await getConnector(config.connector).login(ctx, config)
    return true
  })

  ipcMain.handle('providers:sync', async (_e, providerId: string, range: DateRange) => {
    const providers = await getStore().getProviders()
    const config = providers.find((p) => p.id === providerId)
    if (!config) throw new Error(`Unknown provider ${providerId}`)
    const ctx = await connectorContext()
    const connector = getConnector(config.connector)
    const result: SyncResult = { providerId, ok: true }
    try {
      if (connector.kind === 'bank') {
        const extracto = await connector.fetchTransactions(ctx, config, range)
        result.transactions = await getStore().mergeTransactions(extracto.transactions)
        result.avisos = [...extracto.avisos, ...avisosDeRepetidos(result.transactions, extracto.transactions)]
      } else {
        const invoices = await connector.fetchInvoices(ctx, config, range)
        result.invoices = await getStore().mergeInvoices(invoices)
      }
    } catch (err) {
      result.ok = false
      result.error = err instanceof Error ? err.message : String(err)
    }
    return result
  })

  ipcMain.handle('bank:import-file', async (_e, range?: DateRange) => {
    const picked = await dialog.showOpenDialog({
      title: 'Import Norma 43 statement',
      filters: [{ name: 'Norma 43', extensions: ['n43', 'q43', 'csb', 'txt'] }],
      properties: ['openFile']
    })
    if (picked.canceled || picked.filePaths.length === 0) return null
    const santander = new SantanderConnector()
    const { transactions, avisos } = await santander.leerExtracto(picked.filePaths[0], range)
    const antes = (await getStore().getTransactions()).length
    const guardados = await getStore().mergeTransactions(transactions)
    return {
      leidos: transactions.length,
      nuevos: guardados.length - antes,
      avisos: [...avisos, ...avisosDeRepetidos(guardados, transactions)]
    }
  })

  ipcMain.handle('data:get', async () => ({
    invoices: await getStore().getInvoices(),
    transactions: await getStore().getTransactions()
  }))

  ipcMain.handle('data:reconcile', async () => {
    const invoices = await getStore().getInvoices()
    let matched = 0
    const transactions = await getStore().actualizarTransacciones((all) => {
      const r = matchInvoices(all, invoices)
      matched = r.matchedInvoiceIds.size
      return r.transactions
    })
    return { matched, transactions }
  })

  ipcMain.handle(
    'data:clasificar',
    (_e, ids: string[], fiscal: ClasificacionFiscal | null) => getStore().clasificar(ids, fiscal)
  )

  ipcMain.handle('data:decidir-repetido', (_e, ids: string[], decision: DecisionRepetido | null) =>
    getStore().decidirRepetido(ids, decision)
  )

  ipcMain.handle('perfiles:list', () => getStore().getPerfiles())

  ipcMain.handle('perfiles:save', async (_e, perfil: PerfilFiscal) => {
    // «Lo mismo que sale aquí» se guarda con sus casillas: después ya no cambia.
    const congelado = congelarPresentados(
      await getStore().getTransactions(),
      await getStore().getInvoices(),
      perfil,
      localToday(),
      (await getStore().getPerfiles()).find((p) => p.ejercicio === perfil.ejercicio - 1)
    )
    if (congelado.errores.length > 0) {
      throw new Error(
        `${congelado.errores.join(' ')} No he guardado nada: corrígelo o elige «Otros importes».`
      )
    }
    return getStore().guardarPerfil(congelado.perfil)
  })

  ipcMain.handle('report:summary', async (_e, range: DateRange) => {
    const [transactions, invoices] = await Promise.all([
      getStore().getTransactions(),
      getStore().getInvoices()
    ])
    return computeTaxSummary(transactions, invoices, range, {
      perfiles: await getStore().getPerfiles()
    })
  })

  ipcMain.handle('report:generate', async (_e, range: DateRange, format: ReportFormat) => {
    const [transactions, invoices] = await Promise.all([
      getStore().getTransactions(),
      getStore().getInvoices()
    ])
    const target = await dialog.showOpenDialog({
      title: 'Choose where to save the report',
      properties: ['openDirectory', 'createDirectory']
    })
    if (target.canceled || target.filePaths.length === 0) return null
    const outPath = await generateReport({
      transactions,
      invoices,
      range,
      format,
      perfiles: await getStore().getPerfiles(),
      renderPdf,
      outDir: target.filePaths[0]
    })
    shell.showItemInFolder(outPath)
    return outPath
  })
}

app.on('before-quit', () => {
  void browser?.close()
})
