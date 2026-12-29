import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { SantanderConnector } from '../src/core/connectors/santander'
import { parseNorma43 } from '../src/core/connectors/santander/norma43'
import { parseAmountToCents, parseSiteDate } from '../src/core/connectors/providers/generic'
import { borrarSesionesSinProveedor } from '../src/core/connectors/sesiones'
import { Store } from '../src/core/model/store'
import type { BankTransaction, ClasificacionFiscal } from '../src/core/model/types'
import { buildCsv } from '../src/core/report/csv'
import { buildReportHtml } from '../src/core/report/pdf'
import { computeTaxSummary } from '../src/core/tax/engine'
import {
  calcular130,
  congelarPresentados,
  type PerfilFiscal,
  type Trimestre
} from '../src/core/tax/modelo130'

/**
 * Un grupo por cada cargo del juicio del 29-12-2026: cifras equivocadas sin aviso o datos perdidos.
 * Todos los datos son inventados.
 */
const HOY = '2028-06-01'
let n = 0
const mov = (fecha: string, euros: number, fiscal?: ClasificacionFiscal): BankTransaction => ({
  id: `c${++n}`, accountId: 'inventada', bookingDate: fecha, valueDate: fecha,
  amountCents: Math.round(euros * 100), currency: 'EUR', description: 'Movimiento inventado', fiscal
})
const ingreso = (fecha: string, euros: number): BankTransaction =>
  mov(fecha, euros, { tipo: 'ingreso', ivaPct: 0 })

const perfil = (ejercicio: number, trimestres: PerfilFiscal['trimestres']): PerfilFiscal => ({
  ejercicio, modalidad: 'simplificada', cobrosYPagos: true, casoGeneral: true,
  rendimientoAnteriorCents: 3_000_000, trimestres
})
const guardar = (txs: BankTransaction[], p: PerfilFiscal): PerfilFiscal => {
  const r = congelarPresentados(txs, [], p, '2025-04-15')
  expect(r.errores).toEqual([])
  return r.perfil
}
const calcular = (txs: BankTransaction[], p: PerfilFiscal, q: Trimestre) =>
  calcular130(txs, [], p, p.ejercicio, q, HOY)
const sinCifra = (r: ReturnType<typeof calcular>, texto: string): void => {
  expect(r.casillas).toBeUndefined()
  expect(r.motivos.join(' ')).toContain(texto)
}

const muestra = readFileSync(path.join(__dirname, 'fixtures/sample.n43'), 'latin1').split(/\r?\n/)
const cambiar = (linea: number, desde: number, texto: string): string =>
  muestra
    .map((l, i) => (i === linea ? l.slice(0, desde) + texto + l.slice(desde + texto.length) : l))
    .join('\n')

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'taxhound-cargos-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('cargo 1: lo presentado queda congelado con sus casillas', () => {
  const antes = [ingreso('2025-01-15', 10_000)]
  const p = perfil(2025, { 1: { completo: true, presentado: 'igual' }, 2: { completo: true } })

  it('un ingreso olvidado y añadido después no cambia lo que se resta', () => {
    const guardado = guardar(antes, p)
    const despues = [...antes, ingreso('2025-03-20', 5_000)]
    // 15.000 − 5 % = 14.250; 20 % = 2.850; se restan los 1.900 presentados = 950
    const r = calcular(despues, guardado, 2)
    expect(r.casillas).toMatchObject({ c04: 285_000, c05: 190_000, c19: 95_000 })
    expect(r.avisos?.join()).toContain('El 1T se presentó con')
    // Y el 1T enseña lo presentado, no lo recalculado.
    const primero = calcular(despues, guardado, 1)
    expect(primero.casillas).toEqual(calcular(antes, guardado, 1).casillas)
    expect(primero.casillas?.c19).toBe(190_000)
    expect(primero.presentadoEl).toBe('2025-04-15')
    expect(primero.avisos).toHaveLength(1)
  })
  it('sigue ahí aunque después quede algo por revisar', () => {
    const r = calcular([...antes, mov('2025-02-02', 300)], guardar(antes, p), 1)
    expect(r.casillas?.c19).toBe(190_000)
    expect(r.avisos?.join()).toContain('ya no se puede calcular')
  })
  it('sin cambios no hay avisos, y sobrevive a guardar y leer', async () => {
    const store = new Store(dir)
    await store.guardarPerfil(guardar(antes, p))
    const [leido] = await new Store(dir).getPerfiles()
    expect(calcular(antes, leido, 2)).toMatchObject({ avisos: [], casillas: { c05: 190_000 } })
  })
  it('no se puede congelar lo que no tiene cifra', () => {
    const r = congelarPresentados([mov('2025-01-15', 10)], [], p, HOY)
    expect(r.errores.join()).toContain('por revisar')
    sinCifra(calcular(antes, r.perfil, 2), 'No quedó guardado qué presentaste en el 1T')
  })
})

describe('cargo 2: amortización acumulada olvidada', () => {
  const txs = [ingreso('2025-01-10', 10_000)]
  const con = (t1?: number, t2?: number): PerfilFiscal =>
    guardar(txs, perfil(2025, {
      1: { completo: true, presentado: 'igual', amortizacionAcumuladaCents: t1 },
      2: { completo: true, amortizacionAcumuladaCents: t2 }
    }))
  it('si el 1T la tiene y el 2T no, se pide y no hay cifra', () =>
    sinCifra(calcular(txs, con(100_000), 2), 'Falta la amortización acumulada hasta el 2T'))
  it('no puede bajar de un trimestre a otro', () =>
    sinCifra(calcular(txs, con(100_000, 0), 2), 'menor que la del 1T'))
  it('con el dato, hay cifra', () => {
    // 10.000 − 2.000 = 8.000; 5 % = 400 → casilla 02: 2.400
    expect(calcular(txs, con(100_000, 200_000), 2).casillas?.c02).toBe(240_000)
  })
  it('también se pide si viene de una compra o de datos del año anterior', () => {
    const p = perfil(2025, { 1: { completo: true } })
    sinCifra(
      calcular([...txs, mov('2024-05-01', -5_000, { tipo: 'inversion', ivaPct: 0 })], p, 1),
      'amortización'
    )
    const previo = perfil(2024, { 4: { amortizacionAcumuladaCents: 50_000 } })
    sinCifra(calcular130(txs, [], p, 2025, 1, HOY, previo), 'En 2024 pusiste amortización')
  })
})

describe('cargo 3: fecha imposible', () => {
  it.each(['269915', '260230', '260010', '26  15'])('el Norma 43 con fecha «%s» se rechaza', (f) => {
    expect(() => parseNorma43(cambiar(1, 10, f))).toThrow(/línea 2: la fecha de operación .* no existe/)
  })
  it('también la fecha valor', () => {
    expect(() => parseNorma43(cambiar(1, 16, '269915'))).toThrow(/fecha valor/)
  })
  it('si ya estaba guardada de antes: sin cifra y con aviso, hasta marcarla «No cuenta»', () => {
    const p = perfil(2026, { 1: { completo: true } })
    const bueno = ingreso('2026-01-10', 1_000)
    const malo = mov('2026-99-15', -60.5, { tipo: 'gasto', ivaPct: 0 })
    sinCifra(calcular([bueno, malo], p, 1), 'fecha que no existe')
    const resumen = computeTaxSummary([bueno, malo], [], { from: '2026-01-01', to: '2026-03-31' })
    expect(resumen.avisos.join()).toContain('fecha que no existe')
    expect(resumen.totals.vatReturnCents).toBeUndefined()
    expect(calcular([bueno, { ...malo, fiscal: { tipo: 'ajeno' } }], p, 1).casillas).toBeDefined()
  })
  it('las facturas de proveedores tampoco aceptan fechas ni importes ilegibles', () => {
    expect(() => parseSiteDate('45/13/2026', 'dd/mm/yyyy')).toThrow()
    expect(() => parseAmountToCents('pendiente')).toThrow()
  })
})

describe('cargo 4: fichero de datos dañado', () => {
  const fichero = (): string => path.join(dir, 'transactions.json')

  it.each([
    ['cortado', '[{"id":"x1",'],
    ['vacío', ''],
    ['con otra forma', '{}'],
    ['sin importe', '[{"id":"x","bookingDate":"2025-01-01","currency":"EUR","description":""}]']
  ])('%s: se dice y no se pisa', async (_n, contenido) => {
    await new Store(dir).mergeTransactions([ingreso('2025-01-10', 10_000)])
    writeFileSync(fichero(), contenido)
    const store = new Store(dir)
    await expect(store.getTransactions()).rejects.toThrow(/dañado/)
    await expect(store.mergeTransactions([ingreso('2025-02-10', 1)])).rejects.toThrow(/dañado/)
    await expect(store.saveTransactions([])).rejects.toThrow(/dañado/)
    expect(readFileSync(fichero(), 'utf8')).toBe(contenido)
  })
  it('si el fichero desaparece después de haber guardado, no es «vacío»', async () => {
    await new Store(dir).mergeTransactions([ingreso('2025-01-10', 10_000)])
    rmSync(fichero())
    await expect(new Store(dir).getTransactions()).rejects.toThrow(/dañado/)
  })
  it('una instalación nueva sí está vacía', async () => {
    expect(await new Store(path.join(dir, 'nueva')).getTransactions()).toEqual([])
  })
  it('queda la copia anterior al último cambio', async () => {
    const store = new Store(dir)
    await store.mergeTransactions([ingreso('2025-01-10', 1)])
    await store.mergeTransactions([ingreso('2025-01-11', 2)])
    expect(JSON.parse(readFileSync(`${fichero()}.anterior`, 'utf8'))).toHaveLength(1)
  })
  it('dos cambios a la vez no se pierden', async () => {
    const store = new Store(dir)
    const [a, b] = [mov('2025-01-01', 1), mov('2025-01-02', 2)]
    await store.mergeTransactions([a, b])
    await Promise.all([a, b].map((t) => store.clasificar([t.id], { tipo: 'ajeno' })))
    expect((await store.getTransactions()).map((t) => t.fiscal?.tipo)).toEqual(['ajeno', 'ajeno'])
  })
})

describe('actualizar desde la versión anterior', () => {
  const viejos = (): { txs: BankTransaction[]; perfiles: PerfilFiscal[] } => {
    const txs = [ingreso('2025-01-10', 10_000)]
    const perfiles = [
      perfil(2025, { 1: { completo: true, presentado: 'igual' }, 2: { completo: true } })
    ]
    writeFileSync(path.join(dir, 'transactions.json'), JSON.stringify(txs))
    writeFileSync(path.join(dir, 'perfiles-fiscales.json'), JSON.stringify(perfiles))
    return { txs, perfiles }
  }
  it('conserva todo, guarda copia y pide lo presentado en vez de inventarlo', async () => {
    const { txs, perfiles } = viejos()
    const store = new Store(dir)
    expect(await store.getTransactions()).toEqual(txs)
    const [p] = await store.getPerfiles()
    expect(p).toMatchObject({ ejercicio: 2025, modalidad: 'simplificada', rendimientoAnteriorCents: 3_000_000 })
    sinCifra(calcular(txs, p, 2), 'No quedó guardado qué presentaste en el 1T')

    const [copia] = readdirSync(path.join(dir, 'copias'))
    const leer = (f: string): unknown => JSON.parse(readFileSync(path.join(dir, 'copias', copia, f), 'utf8'))
    expect(leer('transactions.json')).toEqual(txs)
    expect(leer('perfiles-fiscales.json')).toEqual(perfiles)

    await new Store(dir).getTransactions()
    expect(readdirSync(path.join(dir, 'copias'))).toHaveLength(1)
  })
  it('no toca datos de una versión más nueva', async () => {
    writeFileSync(path.join(dir, 'version.json'), '{"version":99}')
    await expect(new Store(dir).mergeTransactions([ingreso('2025-01-10', 1)])).rejects.toThrow(/más nueva/)
    expect(existsSync(path.join(dir, 'transactions.json'))).toBe(false)
  })
})

describe('cargo 5: extracto cortado', () => {
  const sin = (...lineas: number[]): string => muestra.filter((_, i) => !lineas.includes(i)).join('\n')
  it('falta un movimiento', () => expect(() => parseNorma43(sin(3, 4))).toThrow(/no cuadra/))
  it('faltan los registros 33 y 88', () => expect(() => parseNorma43(sin(6, 7))).toThrow(/Está cortado/))
  it('falta solo el 88', () => expect(() => parseNorma43(sin(7))).toThrow(/Está cortado/))
  it('falta solo el 33', () => expect(() => parseNorma43(sin(6))).toThrow(/Está cortado/))
  it('falta una cuenta entera', () => {
    const total = cambiar(7, 20, '000015')
    expect(() => parseNorma43(total)).toThrow(/dice tener 15 registros/)
  })
  it('entero, se lee', () => expect(parseNorma43(muestra.join('\n'))[0].transactions).toHaveLength(3))
})

describe('cargo 6: divisa desconocida e importes ilegibles', () => {
  it('un código que no se conoce no son euros', () =>
    expect(() => parseNorma43(cambiar(0, 47, '392'))).toThrow(/no conozco la divisa «392»/))
  it('un importe con letras no es 0', () =>
    expect(() => parseNorma43(cambiar(1, 28, '0000000ABC6050'))).toThrow(/el importe no válido/))
  it('un signo que no es debe ni haber no es un ingreso', () =>
    expect(() => parseNorma43(cambiar(1, 27, '9'))).toThrow(/suma o resta/))
})

describe('cargo 7: movimientos fuera del periodo elegido', () => {
  const fichero = path.join(__dirname, 'fixtures/sample.n43')
  it('se guardan todos y se dice cuántos quedan fuera', async () => {
    const r = await new SantanderConnector().leerExtracto(fichero, { from: '2026-01-01', to: '2026-01-31' })
    expect(r.transactions).toHaveLength(3)
    expect(r.avisos.join()).toContain('2 movimientos caen fuera del periodo elegido')
  })
  it('avisa si el extracto no llega a cubrir el periodo', async () => {
    const r = await new SantanderConnector().leerExtracto(fichero, { from: '2026-01-01', to: '2026-06-30' })
    expect(r.avisos.join()).toContain('solo cubre del 2026-01-01 al 2026-03-31')
  })
  it('sin nada raro, no avisa', async () => {
    const r = await new SantanderConnector().leerExtracto(fichero, { from: '2026-01-01', to: '2026-03-31' })
    expect(r.avisos).toEqual([])
  })
})

describe('cargo 8: al quitar un proveedor se borra su sesión', () => {
  it('borra la suya y deja las demás', async () => {
    const sesiones = path.join(dir, 'sessions')
    mkdirSync(sesiones)
    for (const id of ['banco', 'luz']) writeFileSync(path.join(sesiones, `${id}.json`), '{}')
    await borrarSesionesSinProveedor(sesiones, ['luz'])
    expect(readdirSync(sesiones)).toEqual(['luz.json'])
  })
  it('sin carpeta de sesiones no falla', async () =>
    expect(await borrarSesionesSinProveedor(path.join(dir, 'nada'), [])).toEqual([]))
})

describe('cargo 10: fórmulas en el CSV', () => {
  const range = { from: '2025-01-01', to: '2025-03-31' }
  const csv = (description: string, euros = -10): string => {
    const transactions = [{ ...mov('2025-01-10', euros), description }]
    return buildCsv({
      summary: computeTaxSummary(transactions, [], range), transactions, invoices: [], generatedAt: ''
    })
  }
  it.each(['=1+1', '@SUM(1+1)*cmd|x', '+34+cmd', '-2+3+cmd', '\t=1+1', ' =1+1', '＝1+1'])(
    '«%s» queda como texto',
    (d) => expect(csv(d)).toContain(`;'${d}`)
  )
  it('con comillas dentro, el apóstrofo va dentro del campo', () =>
    expect(csv('=HYPERLINK("http://ejemplo.invalid/";"ver")')).toContain(`;"'=HYPERLINK(""http`))
  it('los importes negativos siguen siendo importes', () => {
    expect(csv('Recibo')).toMatch(/;Recibo;-10,00\s€;/)
    expect(csv('Recibo', -12_345.6)).toMatch(/;Recibo;-12\.345,60\s€;/)
  })
})

describe('IVA neto con movimientos sin clasificar', () => {
  const range = { from: '2025-01-01', to: '2025-06-30' }
  const transactions = [
    mov('2025-01-10', 121, { tipo: 'ingreso', ivaPct: 21 }),
    mov('2025-04-10', 121, { tipo: 'ingreso', ivaPct: 21 }),
    mov('2025-04-11', 99_999)
  ]
  it('no da cifra en ese trimestre ni en el total', () => {
    const s = computeTaxSummary(transactions, [], range)
    expect(s.quarters.map((q) => q.vatReturnCents)).toEqual([2_100, undefined])
    expect(s.totals.vatReturnCents).toBeUndefined()
    const datos = { summary: s, transactions, invoices: [], generatedAt: '' }
    expect(buildCsv(datos)).toMatch(/TOTAL;.*;Sin cifra: falta revisar;1;/)
    expect(buildReportHtml(datos)).toContain('Sin cifra: falta revisar')
  })
})

describe('cargo 9: Electron con parches', () => {
  it('va dentro del instalador: nada de una versión sin soporte', () => {
    const lock = JSON.parse(readFileSync(path.join(__dirname, '../package-lock.json'), 'utf8')) as {
      packages: Record<string, { version: string }>
    }
    // A 29-12-2026, Electron mantiene las versiones 43, 44 y 45.
    expect(Number(lock.packages['node_modules/electron'].version.split('.')[0])).toBeGreaterThanOrEqual(43)
  })
})
