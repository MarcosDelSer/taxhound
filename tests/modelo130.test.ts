import { describe, expect, it } from 'vitest'
import {
  calcular130,
  congelarPresentados,
  minoracion,
  trimestresDe,
  type Casillas130,
  type PerfilFiscal,
  type Trimestre
} from '../src/core/tax/modelo130'
import type { BankTransaction, ClasificacionFiscal } from '../src/core/model/types'

/**
 * Casos hechos a mano, con datos inventados. En los comentarios, las cuentas en euros.
 * Reglas: instrucciones de la AEAT y arts. 30 y 110 RIRPF; enlaces en es-modelo130.json.
 */
let n = 0
const mov = (fecha: string, euros: number, fiscal?: ClasificacionFiscal): BankTransaction => ({
  id: `m${++n}`,
  accountId: 'inventada',
  bookingDate: fecha,
  valueDate: fecha,
  amountCents: Math.round(euros * 100),
  currency: 'EUR',
  description: 'Movimiento inventado',
  fiscal
})
const ingreso = (fecha: string, euros: number): BankTransaction =>
  mov(fecha, euros, { tipo: 'ingreso', ivaPct: 0 })
const gasto = (fecha: string, euros: number): BankTransaction =>
  mov(fecha, -euros, { tipo: 'gasto', ivaPct: 0 })
/** Cobro con 21 % de IVA y 15 % de retención: base + 21 % − 15 % = 106 % de la base. */
const conRetencion = (fecha: string, base: number): BankTransaction =>
  mov(fecha, base * 1.06, { tipo: 'ingreso', ivaPct: 21, retencionPct: 15 })

const perfil = (ejercicio: number, over: Partial<PerfilFiscal> = {}): PerfilFiscal => ({
  ejercicio,
  modalidad: 'simplificada',
  cobrosYPagos: true,
  casoGeneral: true,
  rendimientoAnteriorCents: 3_000_000,
  trimestres: {
    1: { completo: true, presentado: 'igual' },
    2: { completo: true, presentado: 'igual' },
    3: { completo: true, presentado: 'igual' },
    4: { completo: true }
  },
  ...over
})

const HOY = '2028-06-01'
/** Como al pulsar Guardar: «igual» se cambia por las casillas de ese momento. */
const alGuardar = (txs: BankTransaction[], p: PerfilFiscal, hoy: string): PerfilFiscal =>
  congelarPresentados(txs, [], p, hoy).perfil
const calcular = (txs: BankTransaction[], p: PerfilFiscal, q: Trimestre, hoy = HOY) =>
  calcular130(txs, [], alGuardar(txs, p, hoy), p.ejercicio, q, hoy)

/** Casillas en euros, para leer el caso como en el papel. */
function casillas(txs: BankTransaction[], p: PerfilFiscal, q: Trimestre): Record<keyof Casillas130, number> {
  const r = calcular(txs, p, q)
  expect(r.motivos).toEqual([])
  return Object.fromEntries(
    Object.entries(r.casillas!).map(([k, v]) => [k, v / 100])
  ) as Record<keyof Casillas130, number>
}

describe('modelo 130: casos hechos a mano', () => {
  const profesional = [
    conRetencion('2025-02-10', 10_000),
    gasto('2025-03-05', 2_000),
    conRetencion('2025-05-10', 10_000),
    gasto('2025-06-30', 1_000)
  ]

  it('caso 1: primer trimestre con retenciones', () => {
    // 10.000 − 2.000 = 8.000; 5 % = 400; gastos 2.400; neto 7.600; 20 % = 1.520; − 1.500 = 20
    expect(casillas(profesional, perfil(2025), 1)).toMatchObject({
      c01: 10_000, c02: 2_400, c03: 7_600, c04: 1_520, c05: 0, c06: 1_500, c07: 20, c19: 20
    })
  })

  it('caso 2: el segundo trimestre acumula el año y resta el primero', () => {
    // 20.000 − 3.000 = 17.000; 5 % = 850; neto 16.150; 20 % = 3.230; − 20 − 3.000 = 210
    expect(casillas(profesional, perfil(2025), 2)).toMatchObject({
      c01: 20_000, c02: 3_850, c03: 16_150, c04: 3_230, c05: 20, c06: 3_000, c07: 210, c19: 210
    })
  })

  const irregular = [
    ingreso('2025-01-15', 5_000),
    gasto('2025-02-15', 1_000),
    ingreso('2025-04-15', 1_000),
    gasto('2025-05-15', 4_000),
    ingreso('2025-08-15', 9_000)
  ]
  const conMinoracion = perfil(2025, { rendimientoAnteriorCents: 800_000 })

  it('caso 3: minoración de 100 € por rendimiento anterior de hasta 9.000 €', () => {
    // 4.000 − 200 = 3.800; 20 % = 760; − 100 = 660
    expect(casillas(irregular, conMinoracion, 1)).toMatchObject({
      c03: 3_800, c07: 760, c13: 100, c14: 660, c19: 660
    })
  })

  it('caso 4: un trimestre con pérdidas baja el acumulado y queda a deducir', () => {
    // 6.000 − 5.000 = 1.000; 5 % = 50; neto 950; 20 % = 190; − 760 = −570 → 0; − 100 = −100
    expect(casillas(irregular, conMinoracion, 2)).toMatchObject({
      c03: 950, c04: 190, c05: 760, c07: -570, c12: 0, c14: -100, c15: 0, c19: -100
    })
  })

  it('caso 5: el negativo se deduce después, y la casilla 05 resta la 07, no lo pagado', () => {
    // 10.000 − 500 = 9.500; 20 % = 1.900; − 760 = 1.140; − 100 = 1.040; − 100 del 2T = 940
    expect(casillas(irregular, conMinoracion, 3)).toMatchObject({
      c04: 1_900, c05: 760, c07: 1_140, c14: 1_040, c15: 100, c17: 940, c19: 940
    })
  })

  it('caso 6: el negativo ya usado en el 3T no se resta otra vez en el 4T', () => {
    // Entran 10.000 más: 20.000 − 1.000 = 19.000; 3.800 − (760 + 1.140) = 1.900; − 100 = 1.800
    expect(casillas([...irregular, ingreso('2025-11-02', 10_000)], conMinoracion, 4)).toMatchObject({
      c04: 3_800, c05: 1_900, c07: 1_900, c14: 1_800, c15: 0, c19: 1_800
    })
  })

  it('caso 7: con pérdidas desde enero no hay 5 % ni pago', () => {
    const r = calcular([ingreso('2025-01-10', 1_000), gasto('2025-01-11', 3_000)], perfil(2025), 1)
    expect(r.dificilJustificacionCents).toBe(0)
    expect(r.casillas).toMatchObject({ c03: -200_000, c04: 0, c19: 0 })
  })

  const grande = [ingreso('2026-02-01', 100_000)]
  it('caso 8: hasta el 3T de 2026, 5 % con máximo de 2.000 €', () => {
    // 5 % de 100.000 = 5.000 → 2.000; neto 98.000; 20 % = 19.600
    expect(casillas(grande, perfil(2026), 1)).toMatchObject({ c02: 2_000, c04: 19_600, c19: 19_600 })
    expect(casillas(grande, perfil(2026), 3)).toMatchObject({ c02: 2_000, c07: 0 })
  })

  it('caso 9: en el 4T de 2026, 10 % con máximo de 3.000 € sobre todo el año (RDL 43/2026)', () => {
    // 10 % = 10.000 → 3.000; neto 97.000; 20 % = 19.400; − 19.600 = −200 → 0
    expect(casillas(grande, perfil(2026), 4)).toMatchObject({
      c02: 3_000, c04: 19_400, c05: 19_600, c07: -200, c19: 0
    })
    // 20.000: 10 % = 2.000; neto 18.000; 3.600 − 3.800 del 1T
    expect(casillas([ingreso('2026-02-01', 20_000)], perfil(2026), 4)).toMatchObject({
      c02: 2_000, c04: 3_600, c05: 3_800
    })
  })

  it('caso 10: en 2027, 19 % por debajo de 250.000 € y 20 % desde ahí', () => {
    // 10.000 − 500 = 9.500; 19 % = 1.805; 20 % = 1.900
    const txs = [ingreso('2027-01-20', 10_000)]
    expect(casillas(txs, perfil(2027, { cifraNegocios: 'menos-del-limite' }), 1).c04).toBe(1_805)
    expect(casillas(txs, perfil(2027, { cifraNegocios: 'limite-o-mas' }), 1).c04).toBe(1_900)
    // Antes de 2027 ese dato no cambia nada.
    const p2026 = perfil(2026, { cifraNegocios: 'menos-del-limite' })
    expect(casillas([ingreso('2026-01-20', 10_000)], p2026, 1).c04).toBe(1_900)
  })

  it('caso 11: sin el 5 % en la modalidad normal ni con la reducción del art. 32.2', () => {
    for (const modalidad of ['normal', 'simplificada-sin-5'] as const) {
      expect(casillas([ingreso('2025-01-20', 10_000)], perfil(2025, { modalidad }), 1).c04).toBe(2_000)
    }
  })

  it('caso 12: usa lo presentado de verdad si no coincide', () => {
    const p = perfil(2025, {
      trimestres: {
        1: { completo: true, presentado: { casilla07Cents: 0, casilla15Cents: 0, casilla19Cents: -10_000 } },
        2: { completo: true, presentado: { casilla07Cents: 15_000, casilla15Cents: 4_000, casilla19Cents: 1_000 } },
        3: { completo: true }
      }
    })
    // 10.000 → 1.900; − 150 = 1.750; quedaban 100 − 40 = 60 por deducir → 1.690
    expect(casillas([ingreso('2025-07-20', 10_000)], p, 3)).toMatchObject({
      c05: 150, c07: 1_750, c15: 60, c19: 1_690
    })
  })

  it('caso 13: el bien de inversión solo resta por su amortización', () => {
    const txs = [
      ingreso('2025-01-20', 10_000),
      mov('2025-01-25', -1_210, { tipo: 'inversion', ivaPct: 21 })
    ]
    expect(calcular(txs, perfil(2025), 1).motivos.join()).toContain('amortización')
    const p = perfil(2025, { trimestres: { 1: { completo: true, amortizacionAcumuladaCents: 6_000 } } })
    // 10.000 − 60 = 9.940; 5 % = 497; neto 9.443; 20 % = 1.888,60
    expect(casillas(txs, p, 1)).toMatchObject({ c02: 557, c03: 9_443, c04: 1_888.6 })
  })

  it('caso 14: si se empezó en julio, los trimestres sin actividad no estorban', () => {
    const p = perfil(2025, {
      rendimientoAnteriorCents: 0,
      trimestres: {
        1: { presentado: 'sin-actividad' },
        2: { presentado: 'sin-actividad' },
        3: { completo: true }
      }
    })
    // 1.900 − 100 = 1.800
    expect(casillas([ingreso('2025-07-20', 10_000)], p, 3)).toMatchObject({ c05: 0, c13: 100, c19: 1_800 })
    expect(calcular([ingreso('2025-02-20', 10)], p, 3).motivos.join()).toContain('no había actividad en el 1T')
  })
})

describe('modelo 130: minoración (art. 110.3.c RIRPF)', () => {
  it.each([
    [-5_000, 100], [0, 100], [9_000, 100], [9_000.01, 75], [10_000, 75], [10_000.01, 50],
    [11_000, 50], [11_000.01, 25], [12_000, 25], [12_000.01, 0]
  ])('%d € → %d €', (anterior, esperado) => {
    expect(minoracion(Math.round(anterior * 100))).toBe(esperado * 100)
  })
})

describe('modelo 130: sin datos no hay cifra', () => {
  const txs = [ingreso('2025-02-01', 1_000)]
  const sinCifra = (p: PerfilFiscal, q: Trimestre, texto: string, movs = txs): void => {
    const r = calcular(movs, p, q)
    expect(r.casillas).toBeUndefined()
    expect(r.motivos.join(' ')).toContain(texto)
  }

  it('faltan los trimestres anteriores', () => {
    sinCifra(perfil(2025, { trimestres: { 2: { completo: true } } }), 2, 'movimientos del 1T')
    sinCifra(
      perfil(2025, { trimestres: { 1: { completo: true }, 2: { completo: true } } }),
      2,
      'qué presentaste en el 1T'
    )
  })
  it('hay movimientos por revisar, aunque sean de un trimestre anterior', () => {
    sinCifra(perfil(2025), 2, '1 movimiento por revisar', [...txs, mov('2025-01-03', 500)])
  })
  it('los movimientos posteriores al trimestre no estorban', () => {
    expect(calcular([...txs, mov('2025-04-01', 500)], perfil(2025), 1).casillas).toBeDefined()
  })
  it('falta cualquier dato fiscal', () => {
    sinCifra(perfil(2025, { modalidad: undefined }), 1, 'modalidad')
    sinCifra(perfil(2025, { cobrosYPagos: false }), 1, 'cobros y pagos')
    sinCifra(perfil(2025, { casoGeneral: false }), 1, 'no calcula')
    sinCifra(perfil(2025, { rendimientoAnteriorCents: undefined }), 1, 'año anterior')
    sinCifra(perfil(2027), 1, 'cifra de negocios de 2025')
    sinCifra(perfil(2027, { cifraNegocios: 'tipo-medio' }), 1, 'AEAT')
  })
  it('no hay datos fiscales de ese año', () => {
    expect(calcular130(txs, [], undefined, 2025, 1, HOY).casillas).toBeUndefined()
  })
  it('no hay reglas comprobadas para el año', () => {
    sinCifra(perfil(2023), 1, 'No hay reglas comprobadas')
    sinCifra(perfil(2028), 1, 'No hay reglas comprobadas')
  })
  it('el trimestre no ha terminado', () => {
    expect(calcular(txs, perfil(2025), 1, '2025-03-31').casillas).toBeUndefined()
    expect(calcular(txs, perfil(2025), 1, '2025-04-01').casillas).toBeDefined()
  })
})

describe('trimestresDe', () => {
  it('da los trimestres que toca el periodo', () => {
    expect(trimestresDe('2025-11-15', '2026-04-01')).toEqual([
      { ejercicio: 2025, trimestre: 4 },
      { ejercicio: 2026, trimestre: 1 },
      { ejercicio: 2026, trimestre: 2 }
    ])
  })
  it('con una fecha a medio escribir no da ninguno', () => {
    expect(trimestresDe('', '2026-04-01')).toEqual([])
  })
})
