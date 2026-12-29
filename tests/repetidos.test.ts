import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { SantanderConnector } from '../src/core/connectors/santander'
import { avisosDeRepetidos, porDecidir } from '../src/core/model/repetidos'
import { Store } from '../src/core/model/store'
import type { BankTransaction, Invoice } from '../src/core/model/types'
import { matchInvoices } from '../src/core/reconcile/matcher'
import { buildCsv } from '../src/core/report/csv'
import { computeTaxSummary } from '../src/core/tax/engine'
import { congelarPresentados, type PerfilFiscal } from '../src/core/tax/modelo130'

// Todos los datos son inventados.

type Mov = [fecha: string, cents: number, texto: string]
const n = (v: number, largo: number): string => String(Math.abs(v)).padStart(largo, '0')

function n43(movs: Mov[], cuenta = '0123456789', divisa = '978'): string {
  const id = `00491234${cuenta}`
  const suma = (l: Mov[]): number => l.reduce((a, m) => a + m[1], 0)
  const debe = movs.filter((m) => m[1] < 0)
  const haber = movs.filter((m) => m[1] >= 0)
  const l = [
    `11${id}${''.padEnd(12)}2${n(900_000, 14)}${divisa}1${'TITULAR INVENTADO'.padEnd(26)}`,
    ...movs.map(
      ([f, c, texto]) => `22    1234${f}${f}03000${c < 0 ? 1 : 2}${n(c, 14)}${'0'.repeat(10)}${''.padEnd(12)}${texto}`
    ),
    `33${id}${n(debe.length, 5)}${n(suma(debe), 14)}${n(haber.length, 5)}${n(suma(haber), 14)}2${n(900_000 + suma(movs), 14)}${divisa}`
  ]
  return [...l, `88${'9'.repeat(18)}${n(l.length, 6)}`].join('\n')
}

const COBRO: Mov = ['250120', 1_060_000, 'COBRO CLIENTE']
const range = { from: '2025-01-01', to: '2025-03-31' }
const perfil: PerfilFiscal = {
  ejercicio: 2025,
  modalidad: 'simplificada',
  cobrosYPagos: true,
  casoGeneral: true,
  rendimientoAnteriorCents: 3_000_000,
  trimestres: { 1: { completo: true } }
}

let dir: string
let store: Store
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'taxhound-repetidos-'))
  store = new Store(path.join(dir, 'data'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** Como la aplicación: lee el fichero y lo une a lo guardado. */
async function importar(contenido: string, codificacion: BufferEncoding = 'latin1') {
  const f = path.join(dir, 'extracto.n43')
  writeFileSync(f, contenido, codificacion)
  const { transactions } = await new SantanderConnector().leerExtracto(f)
  const guardados = await store.mergeTransactions(transactions)
  return { guardados, avisos: avisosDeRepetidos(guardados, transactions) }
}
const clasificarTodo = async (): Promise<BankTransaction[]> =>
  store.clasificar((await store.getTransactions()).map((t) => t.id), { tipo: 'ingreso', ivaPct: 21, retencionPct: 15 })
const resumen = (txs: BankTransaction[], facturas: Invoice[] = []) =>
  computeTaxSummary(txs, facturas, range, { perfiles: [perfil], today: '2025-04-10' })

describe('el mismo movimiento en dos ficheros con otro texto', () => {
  it.each<[string, string, BufferEncoding]>([
    ['otra referencia', n43([['250120', 1_060_000, 'COBRO REF 77']]), 'latin1'],
    ['mayúsculas', n43([['250120', 1_060_000, 'Cobro cliente']]), 'latin1']
  ])('%s: avisa y no hay cifra, tampoco al clasificarlo', async (_n, segundo, cod) => {
    await importar(n43([COBRO]))
    const { guardados, avisos } = await importar(segundo, cod)
    expect(guardados).toHaveLength(2)
    expect(avisos.join()).toMatch(/1 posible repetido/)

    const s = resumen(await clasificarTodo())
    expect(s.totals.vatReturnCents).toBeUndefined()
    expect(s.totals.incomeBaseCents).toBe(1_000_000)
    expect(s.avisos.join()).toMatch(/posible repetido/)
    expect(s.modelo130[0].casillas).toBeUndefined()
    expect(s.modelo130[0].motivos.join()).toMatch(/posible repetido/)
  })

  it('el mismo fichero en latin1 y en UTF-8', async () => {
    const texto = n43([['250120', 1_060_000, 'SEÑAL DISEÑO']])
    await importar(texto, 'latin1')
    const { guardados, avisos } = await importar(texto, 'utf8')
    expect(guardados).toHaveLength(2)
    expect(avisos).toHaveLength(1)
    expect(resumen(await clasificarTodo()).modelo130[0].casillas).toBeUndefined()
  })

  const dosVeces = async (): Promise<string> => {
    await importar(n43([COBRO]))
    const { guardados } = await importar(n43([['250120', 1_060_000, 'COBRO REF 77']]))
    await clasificarTodo()
    return guardados.find(porDecidir)!.id
  }

  it('«es el mismo»: cuenta una vez y no se borra nada', async () => {
    const id = await dosVeces()
    const txs = await store.decidirRepetido([id], 'mismo')
    expect(txs).toHaveLength(2)
    const s = resumen(txs)
    expect(s.modelo130[0].casillas?.c01).toBe(1_000_000)
    expect(s.totals.incomeBaseCents).toBe(1_000_000)
    expect(s.totals.vatReturnCents).toBe(210_000)
    expect(s.transactionCount).toBe(1)
    expect(s.avisos).toEqual([])
    expect(buildCsv({ summary: s, transactions: txs, invoices: [], generatedAt: '' })).toMatch(/repetido, no cuenta/)
  })

  it('«son dos»: cuentan los dos', async () => {
    const s = resumen(await store.decidirRepetido([await dosVeces()], 'distinto'))
    expect(s.modelo130[0].casillas?.c01).toBe(2_000_000)
  })

  it('la decisión se puede cambiar y sobrevive a importar otra vez', async () => {
    const id = await dosVeces()
    await store.decidirRepetido([id], 'distinto')
    await store.decidirRepetido([id], 'mismo')
    const { guardados, avisos } = await importar(n43([['250120', 1_060_000, 'COBRO REF 77']]))
    expect(avisos).toEqual([])
    expect(resumen(guardados).modelo130[0].casillas?.c01).toBe(1_000_000)
    // Y sigue ahí al volver a abrir el programa.
    expect(resumen(await new Store(path.join(dir, 'data')).getTransactions()).modelo130[0].casillas?.c01).toBe(1_000_000)
  })

  it('no se puede guardar como presentado mientras no se decida', async () => {
    await dosVeces()
    const p = { ...perfil, trimestres: { 1: { completo: true, presentado: 'igual' as const } } }
    expect(congelarPresentados(await store.getTransactions(), [], p, '2025-04-10').errores.join()).toMatch(/posible repetido/)
  })

  it('un gasto por decidir no suma en las salidas por categoría', async () => {
    await importar(n43([['250110', -5_000, 'LUZ']]))
    const { guardados } = await importar(n43([['250110', -5_000, 'LUZ ENERO']]))
    expect(resumen(guardados).expensesByCategory.map((c) => c.totalCents)).toEqual([5_000])
  })

  it('el repetido no se queda la factura', async () => {
    const factura: Invoice = {
      id: 'f1', providerId: 'p', providerName: 'Ref77 inventada', issueDate: '2025-01-20', totalCents: 1_060_000,
      currency: 'EUR', baseCents: 1_000_000, vatCents: 210_000, irpfCents: 150_000, direction: 'issued'
    }
    await importar(n43([COBRO]))
    const { guardados } = await importar(n43([['250120', 1_060_000, 'COBRO REF77']]))
    const casados = matchInvoices(guardados, [factura]).transactions.filter((t) => t.matchedInvoiceId)
    expect(casados.map((t) => t.description)).toEqual(['COBRO CLIENTE'])
  })
})

describe('lo que no es un posible repetido', () => {
  it('dos iguales dentro del mismo extracto, y volver a importarlo', async () => {
    const f = n43([['250125', -200, 'CAFE'], ['250125', -200, 'CAFE'], ['250125', -200, 'CAFE BAR']])
    expect((await importar(f)).avisos).toEqual([])
    const otra = await importar(f)
    expect(otra.guardados).toHaveLength(3)
    expect(otra.avisos).toEqual([])
  })

  it('el extracto nuevo trae el guardado y otro más: son dos', async () => {
    await importar(n43([['250125', -200, 'CAFE']]))
    const r = await importar(n43([['250125', -200, 'CAFE'], ['250125', -200, 'CAFE BAR']]))
    expect(r.guardados).toHaveLength(2)
    expect(r.avisos).toEqual([])
  })

  it('otra cuenta, otra divisa, otra fecha u otro importe', async () => {
    await importar(n43([COBRO]))
    await importar(n43([['250120', 1_060_000, 'OTRO']], '9999999999'))
    await importar(n43([['250120', 1_060_000, 'OTRO EN DOLARES']], undefined, '840'))
    await importar(n43([['250121', 1_060_000, 'OTRO']]))
    const { guardados } = await importar(n43([['250120', 1_060_001, 'OTRO']]))
    expect(guardados).toHaveLength(5)
    expect(guardados.filter(porDecidir)).toEqual([])
  })
})
