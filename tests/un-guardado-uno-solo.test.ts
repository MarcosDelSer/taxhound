import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { parseNorma43 } from '../src/core/connectors/santander/norma43'
import * as repetidos from '../src/core/model/repetidos'
import { Store } from '../src/core/model/store'
import type { BankTransaction } from '../src/core/model/types'
import { computeTaxSummary } from '../src/core/tax/engine'

// Todos los datos son inventados.

const { descartado, porDecidir, unirExtractos } = repetidos

/** `extra` va en el registro 23: el id no lo mira. */
type Mov = [fecha: string, cents: number, texto: string, extra?: string]
const n = (v: number, largo: number): string => String(Math.abs(v)).padStart(largo, '0')

function leer(movs: Mov[], saldo = 90_000): BankTransaction[] {
  const id = '004912340123456789'
  const suma = (x: Mov[]): number => x.reduce((a, m) => a + m[1], 0)
  const debe = movs.filter((m) => m[1] < 0)
  const haber = movs.filter((m) => m[1] >= 0)
  const l = [
    `11${id}${''.padEnd(12)}2${n(saldo, 14)}9781${'TITULAR INVENTADO'.padEnd(26)}`,
    ...movs.flatMap(([f, c, t, extra]) => [
      `22    1234${f}${f}03000${c < 0 ? 1 : 2}${n(c, 14)}${'0'.repeat(10)}${''.padEnd(12)}${t}`,
      ...(extra ? [`2301${extra}`] : [])
    ]),
    `33${id}${n(debe.length, 5)}${n(suma(debe), 14)}${n(haber.length, 5)}${n(suma(haber), 14)}2${n(saldo + suma(movs), 14)}978`
  ]
  return parseNorma43([...l, `88${'9'.repeat(18)}${n(l.length, 6)}`].join('\n')).flatMap((e) => e.transactions)
}

const COBRO: Mov = ['250120', 30_000, 'COBRO']
const OTRO: Mov = ['250120', 30_000, 'COBRO REF 77']

let dir: string
let store: Store
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'taxhound-uno-'))
  store = new Store(path.join(dir, 'data'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const pendientes = async (): Promise<string[]> => (await store.getTransactions()).filter(porDecidir).map((t) => t.id)
const cuentan = async (): Promise<number> => (await store.getTransactions()).filter((t) => !descartado(t)).length

describe('un guardado solo puede ser el mismo que uno', () => {
  it.each([
    ['mismo texto, otro saldo', [COBRO], [COBRO, COBRO], 0],
    ['otro texto', [COBRO], [OTRO, OTRO], 90_000],
    ['dos textos', [COBRO], [OTRO, ['250120', 30_000, 'COBRO REF 78']], 90_000]
  ] as [string, Mov[], Mov[], number][])('había 1 y vienen 2 (%s): el segundo «mismo» no se guarda', async (_n, a, b, saldo) => {
    await store.mergeTransactions(leer(a))
    await store.mergeTransactions(leer(b, saldo))
    const [uno, dos] = await pendientes()
    await expect(store.decidirRepetido([uno, dos], 'mismo')).rejects.toThrow(/No puede ser el mismo.*trae 2 iguales.*No he guardado nada/)
    expect(await pendientes()).toEqual([uno, dos])

    await store.decidirRepetido([uno], 'mismo')
    await expect(store.decidirRepetido([dos], 'mismo')).rejects.toThrow(/No puede ser el mismo/)
    expect(await pendientes()).toEqual([dos])
    // Sin decidirlo no hay cifra; decidido, salen los dos cobros.
    const resumen = async () => {
      const txs = await store.clasificar((await store.getTransactions()).map((t) => t.id), { tipo: 'ingreso', ivaPct: 0 })
      return computeTaxSummary(txs, [], { from: '2025-01-01', to: '2025-03-31' }).totals
    }
    expect((await resumen()).vatReturnCents).toBeUndefined()
    await store.decidirRepetido([dos], 'distinto')
    expect((await resumen()).incomeBaseCents).toBe(60_000)
  })

  it('si se eligió el que no era, se corrige marcándolo antes como distinto', async () => {
    await store.mergeTransactions(leer([COBRO]))
    await store.mergeTransactions(leer([OTRO, OTRO]))
    const [uno, dos] = await pendientes()
    await store.decidirRepetido([uno], 'mismo')
    await store.decidirRepetido([uno], 'distinto')
    await store.decidirRepetido([dos], 'mismo')
    expect(await cuentan()).toBe(2)
  })

  it('sin lo que enseñaba el día tampoco se elige dos veces el mismo', async () => {
    const [t] = leer([COBRO])
    const suelto = { ...t, dia: undefined, extracto: undefined }
    await store.saveTransactions([
      { ...suelto, id: 'a' },
      { ...suelto, id: 'b', repetido: { de: ['a'], decision: 'mismo' } },
      { ...suelto, id: 'c', repetido: { de: ['a'] } }
    ])
    await expect(store.decidirRepetido(['c'], 'mismo')).rejects.toThrow(/solo puede ser el mismo que uno/)
  })

  it('un mismo movimiento bajado cinco veces se puede unir entero', async () => {
    for (let mes = 1; mes <= 5; mes++) {
      const resto = Array.from({ length: mes }, (_, i): Mov => [`25020${i + 1}`, 100, 'OTRA COSA'])
      await store.mergeTransactions(leer([COBRO, COBRO, ...resto], 0))
    }
    await store.decidirRepetido(await pendientes(), 'mismo')
    expect(await cuentan()).toBe(2 + 5)
  })

  it('dicho «el mismo», llega un extracto que trae los dos: se vuelve a preguntar', async () => {
    await store.mergeTransactions(leer([COBRO]))
    await store.mergeTransactions(leer([OTRO]))
    await store.decidirRepetido(await pendientes(), 'mismo')
    await store.mergeTransactions(leer([COBRO, OTRO]))
    const p = await pendientes()
    expect(p).toHaveLength(1)
    await expect(store.decidirRepetido(p, 'mismo')).rejects.toThrow(/trae 2 iguales/)
  })
})

describe('la clasificación se queda en su movimiento', () => {
  const PEPE: Mov = ['250120', 30_000, 'TRANSFERENCIA', 'PEPE']
  const TRASPASO: Mov = ['250120', 30_000, 'TRANSFERENCIA', 'TRASPASO']

  it.each([
    ['en orden inverso', [TRASPASO, PEPE]],
    ['en el mismo orden', [PEPE, TRASPASO]]
  ])('llega el día completo %s', async (_n, completo) => {
    const [pepe] = await store.mergeTransactions(leer([PEPE]))
    await store.clasificar([pepe.id], { tipo: 'ingreso', ivaPct: 0 })
    for (let vez = 0; vez < 2; vez++) {
      const txs = await store.mergeTransactions(leer(completo))
      expect(txs.map((t) => [t.description, t.fiscal?.tipo]).sort()).toEqual([
        ['TRANSFERENCIA PEPE', 'ingreso'],
        ['TRANSFERENCIA TRASPASO', undefined]
      ])
      expect(txs.filter(porDecidir)).toEqual([])
    }
  })

  it('con otro texto no se da por el mismo: pregunta y no hereda la clasificación', async () => {
    const [pepe] = await store.mergeTransactions(leer([PEPE]))
    await store.clasificar([pepe.id], { tipo: 'ingreso', ivaPct: 0 })
    const entrantes = leer([TRASPASO])
    const txs = await store.mergeTransactions(entrantes)
    expect(txs.find((t) => t.description.includes('TRASPASO'))).toMatchObject({ repetido: { de: [pepe.id] } })
    expect(txs.map((t) => t.fiscal?.tipo)).toEqual(['ingreso', undefined])
    expect(repetidos.avisosDeRepetidos(txs, entrantes).join()).toMatch(/1 posible repetido/)
  })
})

describe('elegir todos', () => {
  it('separa los que caben de los que no, sin elegir por la persona', async () => {
    await store.mergeTransactions(leer([COBRO, ['250121', 500, 'CAFE']]))
    const txs = await store.mergeTransactions(leer([COBRO, COBRO, ['250121', 500, 'CAFE']], 0))
    const { caben, noCaben } = repetidos.repartirMismos(txs, await pendientes())
    const fecha = (ids: Iterable<string>): string[] => [...ids].map((id) => txs.find((t) => t.id === id)!.bookingDate)
    expect(fecha(caben)).toEqual(['2025-01-21'])
    expect(fecha(noCaben.keys())).toEqual(['2025-01-20', '2025-01-20'])
  })
})

it('600 historias al azar: quien acierta nunca choca, y quien dice «mismo» a todo no baja de lo que enseña un extracto', () => {
  let semilla = 11
  const azar = (max: number): number => (semilla = (semilla * 48_271) % 2_147_483_647) % max
  let frenos = 0
  for (let caso = 0; caso < 600; caso++) {
    const cuenta = Array.from({ length: 3 + azar(5) }, () => azar(2)).sort()
      .map((d): [string, number] => [`25012${d}`, 100 * (1 + azar(2))])
    type Real = BankTransaction & { real: number }
    let acierta: Real[] = []
    let todoMismo: BankTransaction[] = []
    const vistos = new Set<number>()
    let mayor = 0
    for (let k = 0; k < 4; k++) {
      const desde = azar(cuenta.length)
      const hasta = desde + 1 + azar(cuenta.length - desde)
      const texto = azar(3) === 0 ? 'OTRO TEXTO' : 'COBRO'
      const saldo = azar(4) === 0 ? 0 : 5_000 + cuenta.slice(0, desde).reduce((a, [, c]) => a + c, 0)
      const txs = leer(cuenta.slice(desde, hasta).map(([f, c]): Mov => [f, c, texto]), saldo)
      for (let i = desde; i < hasta; i++) vistos.add(i)
      mayor = Math.max(mayor, txs.length)

      acierta = unirExtractos(acierta, txs.map((t, i) => ({ ...t, real: desde + i }))) as Real[]
      for (const { id } of acierta.filter(porDecidir)) {
        const t = acierta.find((x) => x.id === id)!
        const ya = acierta.some((x) => x.id !== id && x.real === t.real && !descartado(x) && !porDecidir(x))
        if (ya) expect(repetidos.repartirMismos(acierta, [id]).caben, `caso ${caso}`).toEqual([id])
        acierta = acierta.map((x) => x.id === id ? { ...x, repetido: { de: x.repetido!.de, decision: ya ? 'mismo' : 'distinto' } } : x)
      }

      todoMismo = unirExtractos(todoMismo, txs)
      for (const { id } of todoMismo.filter(porDecidir)) {
        const cabe = repetidos.repartirMismos(todoMismo, [id]).caben.length > 0
        if (!cabe) frenos++
        todoMismo = todoMismo.map((x) => x.id === id ? { ...x, repetido: { de: x.repetido!.de, decision: cabe ? 'mismo' : 'distinto' } } : x)
      }
      expect(todoMismo.filter((t) => !descartado(t)).length, `caso ${caso}`).toBeGreaterThanOrEqual(mayor)
    }
    expect(acierta.filter((t) => !descartado(t)), `caso ${caso}`).toHaveLength(vistos.size)
  }
  expect(frenos).toBeGreaterThan(0)
})
