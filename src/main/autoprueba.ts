import { app, type BrowserWindow } from 'electron'
import { promises as fs } from 'fs'
import path from 'path'
import { Store } from '../core/model/store'
import { generateReport } from '../core/report/generate'
import { abrirNavegador } from './navegador'
import { renderPdf } from './pdf'

/**
 * `TaxHound --autoprueba[=fichero.json]` comprueba que el programa instalado funciona de verdad:
 * ventana, cálculo, PDF, Excel y CSV. Usa una carpeta temporal y datos inventados; nunca los tuyos.
 */
const ARG = '--autoprueba'

const argumento = (): string | undefined => process.argv.find((a) => a === ARG || a.startsWith(`${ARG}=`))
export const esAutoprueba = (): boolean => argumento() !== undefined

/** Antes de `app.whenReady()`: aparta la carpeta de datos real. */
export async function prepararAutoprueba(): Promise<void> {
  const dir = await fs.mkdtemp(path.join(app.getPath('temp'), 'taxhound-autoprueba-'))
  app.setPath('userData', dir)
  const store = new Store(path.join(dir, 'data'))
  await store.mergeTransactions([
    {
      id: 'inventado-1',
      accountId: 'inventada',
      bookingDate: '2025-02-10',
      valueDate: '2025-02-10',
      amountCents: 1_060_000,
      currency: 'EUR',
      description: 'COBRO INVENTADO',
      fiscal: { tipo: 'ingreso', ivaPct: 21, retencionPct: 15 }
    },
    {
      id: 'inventado-2',
      accountId: 'inventada',
      bookingDate: '2025-03-05',
      valueDate: '2025-03-05',
      amountCents: -200_000,
      currency: 'EUR',
      description: 'PAGO INVENTADO',
      fiscal: { tipo: 'gasto', ivaPct: 0 }
    }
  ])
  await store.guardarPerfil({
    ejercicio: 2025,
    modalidad: 'simplificada',
    cobrosYPagos: true,
    casoGeneral: true,
    rendimientoAnteriorCents: 3_000_000,
    trimestres: { 1: { completo: true } }
  })
}

export async function ejecutarAutoprueba(win: BrowserWindow): Promise<void> {
  const resultado: Record<string, unknown> = { version: app.getVersion(), plataforma: process.platform }
  let ok = false
  try {
    const dir = app.getPath('userData')
    const store = new Store(path.join(dir, 'data'))
    const range = { from: '2025-01-01', to: '2025-03-31' }

    // La pantalla de verdad, con su puente al proceso principal. Caso 1 de docs/IRPF.md: 20,00 €.
    const pantalla = (await win.webContents.executeJavaScript(
      `(async () => {
        const s = await window.taxhound.getSummary(${JSON.stringify(range)})
        for (let i = 0; i < 50 && !document.body.innerText.includes('modelo 130'); i++)
          await new Promise((r) => setTimeout(r, 100))
        return { texto: document.body.innerText, c19: s.modelo130[0].casillas?.c19 }
      })()`
    )) as { texto: string; c19?: number }
    if (pantalla.c19 !== 2_000) throw new Error(`Cálculo: ${String(pantalla.c19)}`)
    if (!pantalla.texto.includes('no sustituye a un asesor')) throw new Error('La pantalla no se ha pintado')
    resultado.pantalla = 'bien'

    const base = {
      transactions: await store.getTransactions(),
      invoices: await store.getInvoices(),
      perfiles: await store.getPerfiles(),
      range,
      renderPdf,
      outDir: path.join(dir, 'informes')
    }
    for (const [format, cabecera] of [['pdf', '%PDF'], ['xlsx', 'PK'], ['csv', '\ufeff']] as const) {
      const out = await fs.readFile(await generateReport({ ...base, format }))
      if (!out.toString('utf8').startsWith(cabecera)) throw new Error(`Informe ${format} no válido`)
      resultado[format] = out.length
    }
    ok = true

    // Informativo: depende de que el equipo tenga Chrome o Edge.
    resultado.navegador = await abrirNavegador().then(
      async (b) => {
        await b.close()
        return 'encontrado'
      },
      () => 'no hay Chrome ni Edge'
    )
  } catch (e) {
    resultado.error = e instanceof Error ? e.message : String(e)
  }
  const texto = JSON.stringify({ ok, ...resultado })
  console.log(texto)
  const fichero = argumento()?.split('=')[1]
  if (fichero) await fs.writeFile(fichero, texto, 'utf8')
  app.exit(ok ? 0 : 1)
}
