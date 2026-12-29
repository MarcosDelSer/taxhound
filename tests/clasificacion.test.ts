import { describe, expect, it } from 'vitest'
import { clasificar } from '../src/core/tax/clasificacion'
import { aCentimos } from '../src/core/tax/importes'
import type { BankTransaction, ClasificacionFiscal, Invoice } from '../src/core/model/types'

const mov = (amountCents: number, fiscal?: ClasificacionFiscal, currency = 'EUR'): BankTransaction => ({
  id: 'm', accountId: 'inventada', bookingDate: '2026-01-15', valueDate: '2026-01-15',
  amountCents, currency, description: 'Movimiento inventado', fiscal
})
const factura = (over: Partial<Invoice>): Invoice => ({
  id: 'f', providerId: 'p', providerName: 'Empresa Inventada', issueDate: '2026-01-10',
  totalCents: 106_000, baseCents: 100_000, vatCents: 21_000, irpfCents: 15_000,
  currency: 'EUR', direction: 'issued', ...over
})
const efecto = (tx: BankTransaction, f?: Invoice) => {
  const c = clasificar(tx, f)
  if (!c.ok) throw new Error(c.motivo)
  return c.efecto
}

describe('clasificar', () => {
  it('un cobro sin factura no suma: puede ser un traspaso', () => {
    expect(clasificar(mov(121_000)).ok).toBe(false)
  })
  it('un traspaso propio no suma nada', () => {
    expect(efecto(mov(500_000, { tipo: 'ajeno' }))).toMatchObject({ ingresoCents: 0, gastoCents: 0 })
  })
  it('un cobro con IVA 21 % y retención 15 %: 1.060 € son 1.000 de base, 210 y 150', () => {
    expect(efecto(mov(106_000, { tipo: 'ingreso', ivaPct: 21, retencionPct: 15 }))).toMatchObject({
      ingresoCents: 100_000, ivaRepercutidoCents: 21_000, retencionCents: 15_000
    })
  })
  it('sin IVA y con retención 15 %: 850 € son 1.000 de base', () => {
    expect(efecto(mov(85_000, { tipo: 'ingreso', ivaPct: 0, retencionPct: 15 }))).toMatchObject({
      ingresoCents: 100_000, ivaRepercutidoCents: 0, retencionCents: 15_000
    })
  })
  it('las devoluciones restan del lado que toca', () => {
    expect(efecto(mov(-12_100, { tipo: 'ingreso', ivaPct: 21 })).ingresoCents).toBe(-10_000)
    expect(efecto(mov(12_100, { tipo: 'gasto', ivaPct: 21 }))).toMatchObject({
      gastoCents: -10_000, ivaSoportadoCents: -2_100, ingresoCents: 0
    })
  })
  it('una factura emitida y cobrada suma sola si su desglose cuadra', () => {
    expect(efecto(mov(106_000), factura({})).ingresoCents).toBe(100_000)
    expect(clasificar(mov(106_000), factura({ baseCents: 99_000 })).ok).toBe(false)
    expect(clasificar(mov(106_000), factura({ vatCents: undefined })).ok).toBe(false)
  })
  it('una factura recibida no basta: hay que decir que el gasto es deducible', () => {
    const f = factura({ direction: 'received', totalCents: 6_050, baseCents: 5_000, vatCents: 1_050, irpfCents: 0 })
    expect(clasificar(mov(-6_050), f).ok).toBe(false)
    expect(efecto(mov(-6_050, { tipo: 'gasto' }), f)).toMatchObject({ gastoCents: 5_000, ivaSoportadoCents: 1_050 })
    expect(clasificar(mov(-6_050, { tipo: 'gasto' })).ok).toBe(false)
  })
  it('la deducción parcial solo vale sin IVA', () => {
    expect(efecto(mov(-10_000, { tipo: 'gasto', ivaPct: 0, deduciblePct: 7.5 })).gastoCents).toBe(750)
    expect(clasificar(mov(-10_000, { tipo: 'gasto', ivaPct: 21, deduciblePct: 30 })).ok).toBe(false)
  })
  it('otra moneda o un porcentaje imposible quedan por revisar', () => {
    expect(clasificar(mov(100, { tipo: 'ingreso', ivaPct: 0 }, 'USD')).ok).toBe(false)
    expect(clasificar(mov(100, { tipo: 'ingreso', ivaPct: 0, retencionPct: 100 })).ok).toBe(false)
    expect(clasificar(mov(100, { tipo: 'ingreso', ivaPct: NaN })).ok).toBe(false)
  })
  it('base + IVA − retención da siempre lo cobrado', () => {
    for (let total = 1; total < 4_000; total += 7) {
      for (const ivaPct of [0, 4, 10, 21]) {
        for (const retencionPct of [0, 7, 15]) {
          const e = efecto(mov(total, { tipo: 'ingreso', ivaPct, retencionPct }))
          expect(e.ingresoCents + e.ivaRepercutidoCents - e.retencionCents).toBe(total)
        }
      }
    }
  })
})

describe('aCentimos', () => {
  it.each([
    ['1234,56', 123_456], ['1.234,56 €', 123_456], ['1234.56', 123_456], ['1.234', 123_400],
    ['-20', -2_000], ['0', 0], ['0,1', 10]
  ])('%s', (texto, cents) => expect(aCentimos(texto)).toBe(cents))
  it.each(['', 'mil', '1,2,3', '1.23.4', '12,345'])('no adivina «%s»', (t) =>
    expect(aCentimos(t)).toBeUndefined()
  )
})
