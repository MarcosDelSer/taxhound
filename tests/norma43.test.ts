import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'
import { parseNorma43 } from '../src/core/connectors/santander/norma43'

const fixture = readFileSync(path.join(__dirname, 'fixtures/sample.n43'), 'latin1')

describe('parseNorma43', () => {
  it('parses the account header', () => {
    const [stmt] = parseNorma43(fixture)
    expect(stmt.account.id).toBe('0049-1234-0123456789')
    expect(stmt.account.name).toBe('NOMBRE FICTICI')
    expect(stmt.currency).toBe('EUR')
    expect(stmt.openingBalanceCents).toBe(12_345_678)
  })

  it('parses movements with sign, dates and concept codes', () => {
    const [stmt] = parseNorma43(fixture)
    expect(stmt.transactions).toHaveLength(3)

    const [recibo, transferencia, tarjeta] = stmt.transactions
    expect(recibo.bookingDate).toBe('2026-01-15')
    expect(recibo.amountCents).toBe(-6050)
    expect(recibo.conceptCode).toBe('03')
    expect(recibo.category).toBe('utilities')

    expect(transferencia.bookingDate).toBe('2026-02-01')
    expect(transferencia.amountCents).toBe(121_000)
    expect(transferencia.category).toBe('income')

    expect(tarjeta.amountCents).toBe(-2500)
    expect(tarjeta.category).toBe('card')
  })

  it('appends complementary description records (23) to the movement', () => {
    const [stmt] = parseNorma43(fixture)
    expect(stmt.transactions[0].description).toContain('RECIBO LUZ')
    expect(stmt.transactions[0].description).toContain('ENDESA ENERGIA XXI SLU')
    expect(stmt.transactions[1].description).toContain('FACTURA 2026-001 CLIENTE ACME')
  })

  it('parses the closing balance and it reconciles with the movements', () => {
    const [stmt] = parseNorma43(fixture)
    expect(stmt.closingBalanceCents).toBe(12_458_128)
    const sum = stmt.transactions.reduce((acc, t) => acc + t.amountCents, 0)
    expect(stmt.openingBalanceCents + sum).toBe(stmt.closingBalanceCents)
  })

  it('produces stable, unique transaction ids', () => {
    const a = parseNorma43(fixture)[0].transactions.map((t) => t.id)
    const b = parseNorma43(fixture)[0].transactions.map((t) => t.id)
    expect(a).toEqual(b)
    expect(new Set(a).size).toBe(a.length)
  })

  it('rejects files that are not Norma 43', () => {
    expect(() => parseNorma43('hello,world\n1,2,3')).toThrow(/not a norma 43/i)
  })

  it('keeps two identical movements on the same day as two movements', () => {
    const lines = fixture.split('\n')
    const at = lines.findIndex((l) => l.startsWith('22'))
    // Con su cierre al día: 3 cargos, 146,00 €, saldo final 124.520,78 €, 9 registros.
    const twice = [...lines.slice(0, at + 1), lines[at], ...lines.slice(at + 1)]
      .join('\n')
      .replace('0000200000000008550', '0000300000000014600')
      .replace('00000012458128', '00000012452078')
      .replace('000008', '000009')
    const ids = parseNorma43(twice)[0].transactions.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
    // The first one keeps its old id, so data already saved is not duplicated.
    expect(ids[0]).toBe(parseNorma43(lines.join('\n'))[0].transactions[0].id)
  })
})
