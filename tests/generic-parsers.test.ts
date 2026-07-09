import { describe, expect, it } from 'vitest'
import { parseAmountToCents, parseSiteDate } from '../src/core/connectors/providers/generic'

describe('parseAmountToCents', () => {
  it('parses Spanish format', () => {
    expect(parseAmountToCents('1.234,56 €')).toBe(123_456)
    expect(parseAmountToCents('12,50')).toBe(1250)
    expect(parseAmountToCents('-12,50 €')).toBe(-1250)
  })

  it('parses English format', () => {
    expect(parseAmountToCents('€1,234.56')).toBe(123_456)
    expect(parseAmountToCents('99.99')).toBe(9999)
  })

  it('parses integers and thousands-only values', () => {
    expect(parseAmountToCents('45')).toBe(4500)
    expect(parseAmountToCents('1.234')).toBe(123_400)
  })
})

describe('parseSiteDate', () => {
  it('parses dd/mm/yyyy', () => {
    expect(parseSiteDate('15/01/2026', 'dd/mm/yyyy')).toBe('2026-01-15')
    expect(parseSiteDate('3/2/2026', 'dd/mm/yyyy')).toBe('2026-02-03')
  })

  it('passes through ISO dates', () => {
    expect(parseSiteDate('2026-01-15', 'yyyy-mm-dd')).toBe('2026-01-15')
  })

  it('throws on garbage', () => {
    expect(() => parseSiteDate('sin fecha', 'dd/mm/yyyy')).toThrow()
  })
})
