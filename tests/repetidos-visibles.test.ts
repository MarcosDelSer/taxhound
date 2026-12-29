import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { SantanderConnector } from '../src/core/connectors/santander'
import { parseNorma43 } from '../src/core/connectors/santander/norma43'
import { avisosDeRepetidos, porDecidir, unirExtractos } from '../src/core/model/repetidos'
import { Store } from '../src/core/model/store'
import type { BankTransaction } from '../src/core/model/types'
import { computeTaxSummary } from '../src/core/tax/engine'
import type { PerfilFiscal } from '../src/core/tax/modelo130'

// Todos los datos son inventados.

type Mov = [fecha: string, cents: number, texto: string]
interface Extracto { movs: Mov[]; saldo?: number; divisa?: string }
const n = (v: number, largo: number): string => String(Math.abs(v)).padStart(largo, '0')
const signo = (v: number): number => (v < 0 ? 1 : 2)

function fichero(...extractos: Extracto[]): string {
  const id = '004912340123456789'
  const l = extractos.flatMap(({ movs, saldo = 90_000, divisa = '978' }) => {
    const suma = (x: Mov[]): number => x.reduce((a, m) => a + m[1], 0)
    const debe = movs.filter((m) => m[1] < 0)
    const haber = movs.filter((m) => m[1] >= 0)
    const cierre = saldo + suma(movs)
    return [
      `11${id}${''.padEnd(12)}${signo(saldo)}${n(saldo, 14)}${divisa}1${'TITULAR INVENTADO'.padEnd(26)}`,
      ...movs.map(([f, c, t]) => `22    1234${f}${f}03000${signo(c)}${n(c, 14)}${'0'.repeat(10)}${''.padEnd(12)}${t}`),
      `33${id}${n(debe.length, 5)}${n(suma(debe), 14)}${n(haber.length, 5)}${n(suma(haber), 14)}${signo(cierre)}${n(cierre, 14)}${divisa}`
    ]
  })
  return [...l, `88${'9'.repeat(18)}${n(l.length, 6)}`].join('\n')
}

const COBRO: Mov = ['250120', 30_000, 'COBRO CLIENTE']
const range = { from: '2025-01-01', to: '2025-03-31' }
const perfil: PerfilFiscal = {
  ejercicio: 2025, modalidad: 'simplificada', cobrosYPagos: true, casoGeneral: true,
  rendimientoAnteriorCents: 3_000_000, trimestres: { 1: { completo: true } }
}

let dir: string
let store: Store
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'taxhound-visibles-'))
  store = new Store(path.join(dir, 'data'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** Como la aplicación: lee el fichero y lo une a lo guardado. */
async function importar(...extractos: Extracto[]) {
  const f = path.join(dir, 'extracto.n43')
  writeFileSync(f, fichero(...extractos), 'latin1')
  const { transactions } = await new SantanderConnector().leerExtracto(f)
  const guardados = await store.mergeTransactions(transactions)
  return { guardados, avisos: avisosDeRepetidos(guardados, transactions) }
}
/** Clasifica los euros como ingreso y el resto como «no cuenta», y abre el programa de nuevo. */
async function alAbrir(periodo = range) {
  const txs = await store.getTransactions()
  const ids = (euros: boolean): string[] => txs.filter((t) => (t.currency === 'EUR') === euros).map((t) => t.id)
  await store.clasificar(ids(true), { tipo: 'ingreso', ivaPct: 0 })
  await store.clasificar(ids(false), { tipo: 'ajeno' })
  const leidos = await new Store(path.join(dir, 'data')).getTransactions()
  return computeTaxSummary(leidos, [], periodo, { perfiles: [perfil], today: '2025-04-10' })
}
const c01 = async (): Promise<number | undefined> => (await alAbrir()).modelo130[0].casillas?.c01
async function sinCifra(): Promise<void> {
  const s = await alAbrir()
  expect(s.modelo130[0].casillas).toBeUndefined()
  expect(s.totals.vatReturnCents).toBeUndefined()
  expect(s.avisos.join()).toMatch(/posible repetido/)
}
const decidir = async (d: 'mismo' | 'distinto'): Promise<BankTransaction[]> =>
  store.decidirRepetido((await store.getTransactions()).filter(porDecidir).map((t) => t.id), d)

describe('la misma cuenta en dos divisas', () => {
  const dolares: Extracto = { movs: [COBRO], divisa: '840' }
  const euros: Extracto = { movs: [COBRO] }
  it.each([
    ['las dos juntas y luego los euros', [[dolares, euros], [euros]]],
    ['euros y luego dólares', [[euros], [dolares]]],
    ['dólares y luego euros', [[dolares], [euros]]],
    ['las dos juntas en otro orden', [[dolares, euros], [euros, dolares]]]
  ])('%s: cada una cuenta una vez', async (_n, ficheros) => {
    for (const f of ficheros) await importar(...f)
    const txs = await store.getTransactions()
    expect(txs.map((t) => t.currency).sort()).toEqual(['EUR', 'USD'])
    expect(txs.filter(porDecidir)).toEqual([])
    expect(await c01()).toBe(30_000)
  })

  it('los dólares no se llevan la clasificación de los euros', async () => {
    await importar(euros)
    await store.clasificar((await store.getTransactions()).map((t) => t.id), { tipo: 'ingreso', ivaPct: 0 })
    const { guardados } = await importar(dolares)
    expect(guardados.map((t) => [t.currency, t.fiscal?.tipo]).sort()).toEqual([['EUR', 'ingreso'], ['USD', undefined]])
  })

  it('datos guardados antes de este cambio: se pregunta, no se pierde ni se suma doble', async () => {
    const f = path.join(dir, 'viejo.n43')
    writeFileSync(f, fichero(euros), 'latin1')
    const [{ dia: _d, extracto: _e, ...viejo }] = (await new SantanderConnector().leerExtracto(f)).transactions
    // Así quedaban: el de dólares con el id sin divisa y el de euros con «-2».
    await store.mergeTransactions([{ ...viejo, currency: 'USD' }, { ...viejo, id: `${viejo.id}-2` }])
    const { guardados } = await importar(euros)
    expect(guardados).toHaveLength(3)
    await sinCifra()
    await decidir('mismo')
    expect(await c01()).toBe(30_000)
  })
})

describe('un fichero con dos extractos y el mismo cobro con otro texto', () => {
  const dos: Extracto[] = [{ movs: [COBRO] }, { movs: [['250120', 30_000, 'COBRO REF 77']] }]

  it('queda guardado como posible repetido, sin cifra hasta decidir', async () => {
    const { guardados, avisos } = await importar(...dos)
    expect(guardados.filter(porDecidir)).toHaveLength(1)
    expect(avisos.join()).toMatch(/1 posible repetido/)
    await sinCifra()
    await decidir('mismo')
    expect(await c01()).toBe(30_000)
    await decidir('distinto') // Ya no hay nada por decidir: no cambia.
    expect(await c01()).toBe(30_000)
    expect(await store.getTransactions()).toHaveLength(2)
  })

  it('importarlo otra vez no pregunta de nuevo', async () => {
    await importar(...dos)
    await decidir('distinto')
    const { guardados, avisos } = await importar(...dos)
    expect(guardados).toHaveLength(2)
    expect(avisos).toEqual([])
    expect(await c01()).toBe(60_000)
  })
})

describe('dos cobros iguales en ficheros separados', () => {
  // El segundo extracto empieza con el saldo que dejó el primero: no es el mismo cobro.
  const manana: Extracto = { movs: [COBRO] }
  const tarde: Extracto = { movs: [COBRO], saldo: 120_000 }

  it('se guardan los dos, avisa y no hay cifra', async () => {
    await importar(manana)
    const { guardados, avisos } = await importar(tarde)
    expect(guardados).toHaveLength(2)
    expect(avisos.join()).toMatch(/1 posible repetido/)
    await sinCifra()
  })

  it.each([['distinto', 60_000], ['mismo', 30_000]] as const)('«%s»: %i, y se recuerda', async (decision, total) => {
    await importar(manana)
    await importar(tarde)
    await decidir(decision)
    expect(await c01()).toBe(total)
    for (const e of [manana, tarde]) expect((await importar(e)).avisos).toEqual([])
    expect(await store.getTransactions()).toHaveLength(2)
    expect(await c01()).toBe(total)
  })

  it('cobro, devolución y cobro otra vez, con el mismo saldo final', async () => {
    await importar(manana)
    const r = await importar({ movs: [['250120', -30_000, 'DEVOLUCION'], COBRO], saldo: 120_000 })
    expect(r.guardados.filter(porDecidir)).toHaveLength(1)
  })

  it('si el banco no dice el saldo (0), solo es seguro el mismo extracto', async () => {
    await importar({ movs: [COBRO], saldo: 0 })
    expect((await importar({ movs: [COBRO], saldo: 0 })).avisos).toEqual([])
    const r = await importar({ movs: [COBRO, ['250121', 500, 'OTRO']], saldo: 0 })
    expect(r.guardados.filter(porDecidir)).toHaveLength(1)
  })
})

describe('extractos normales que se pisan: no pregunta', () => {
  it('descargado a mitad de día y después entero, en los dos órdenes', async () => {
    const antes: Mov = ['250110', -1_000, 'LUZ']
    const corto: Extracto = { movs: [antes, COBRO] }
    const largo: Extracto = { movs: [antes, COBRO, COBRO, ['250201', -700, 'AGUA']] }
    const desdeEl20: Extracto = { movs: largo.movs.slice(1), saldo: 89_000 }
    for (const e of [corto, largo, corto, desdeEl20]) expect((await importar(e)).avisos).toEqual([])
    expect(await store.getTransactions()).toHaveLength(4)
  })
})

it('lo que queda por decidir fuera del periodo elegido también se dice', async () => {
  await importar({ movs: [COBRO] })
  await importar({ movs: [COBRO], saldo: 120_000 })
  const s = await alAbrir({ from: '2025-04-01', to: '2025-06-30' })
  expect(s.avisos.join()).toMatch(/Fuera del periodo elegido quedan 1 por decidir.*2025-01-20/)
})

it('400 historias al azar: si no pregunta, están todos los movimientos una sola vez', () => {
  let semilla = 7
  const azar = (max: number): number => (semilla = (semilla * 48_271) % 2_147_483_647) % max
  let preguntas = 0
  for (let caso = 0; caso < 400; caso++) {
    let txs: BankTransaction[] = []
    const dias = Array.from({ length: 3 + azar(6) }, () => azar(3)).sort()
    const cuenta = dias.map((d): [string, number] => [`25012${d}`, 100 * (1 + azar(2))])
    const vistos = new Set<number>()
    for (let k = 0; k < 3; k++) {
      const desde = azar(cuenta.length)
      const hasta = desde + 1 + azar(cuenta.length - desde)
      const texto = azar(4) === 0 ? 'OTRO TEXTO' : 'COBRO'
      const movs = cuenta.slice(desde, hasta).map(([f, c]): Mov => [f, c, texto])
      const saldo = 5_000 + cuenta.slice(0, desde).reduce((a, [, c]) => a + c, 0)
      for (let i = desde; i < hasta; i++) vistos.add(i)
      // En memoria: cientos de escrituras en disco no caben en el tiempo de una prueba en Windows.
      txs = unirExtractos(txs, parseNorma43(fichero({ movs, saldo })).flatMap((e) => e.transactions))
    }
    expect(txs.length).toBeGreaterThanOrEqual(vistos.size)
    if (txs.some(porDecidir)) preguntas++
    else expect(txs, `caso ${caso}`).toHaveLength(vistos.size)
  }
  expect(preguntas).toBeGreaterThan(0)
  expect(preguntas).toBeLessThan(400)
})
