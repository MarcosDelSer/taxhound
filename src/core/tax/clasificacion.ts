import type { BankTransaction, Invoice } from '../model/types'
import { descartado, porDecidir } from '../model/repetidos'

/** Importes con signo: un ingreso devuelto o un gasto reembolsado restan. */
export interface EfectoFiscal {
  ingresoCents: number
  ivaRepercutidoCents: number
  retencionCents: number
  gastoCents: number
  ivaSoportadoCents: number
  inversion: boolean
}

export type Clasificado = { ok: true; efecto: EfectoFiscal } | { ok: false; motivo: string }

const NADA: EfectoFiscal = {
  ingresoCents: 0,
  ivaRepercutidoCents: 0,
  retencionCents: 0,
  gastoCents: 0,
  ivaSoportadoCents: 0,
  inversion: false
}

interface Desglose {
  base: number
  iva: number
  retencion: number
}

const pctValido = (n: number): boolean => Number.isFinite(n) && n >= 0 && n <= 100

/** Evita el -0 de JavaScript, que se escribiría «-0,00 €». */
const conSigno = (signo: number, n: number): number => (n === 0 ? 0 : signo * n)

/** cobrado = base + IVA − retención. Los redondeos se quedan en el IVA para que la suma cuadre. */
function desglosar(total: number, ivaPct: number, retencionPct: number): Desglose {
  const base = Math.round((total * 100) / (100 + ivaPct - retencionPct))
  if (ivaPct === 0) return { base, iva: 0, retencion: base - total }
  const retencion = Math.round((base * retencionPct) / 100)
  return { base, iva: total - base + retencion, retencion }
}

/** Solo vale una factura con el desglose completo y que sume lo que dice el banco. */
function desgloseDeFactura(factura: Invoice | undefined, total: number): Desglose | undefined {
  if (!factura || factura.currency !== 'EUR') return undefined
  const { baseCents: base, vatCents: iva } = factura
  const retencion = factura.irpfCents ?? 0
  if (base === undefined || iva === undefined) return undefined
  if (!factura.irpfCents && factura.irpfRate) return undefined
  return base + iva - retencion === total ? { base, iva, retencion } : undefined
}

/**
 * Decide qué suma un movimiento. Si falta un dato no lo supone: lo deja pendiente con su motivo.
 * Un cobro sin factura puede ser una venta, un traspaso propio o una devolución; solo lo sabe la persona.
 */
export function clasificar(tx: BankTransaction, factura?: Invoice): Clasificado {
  if (descartado(tx)) return { ok: true, efecto: NADA }
  if (porDecidir(tx)) return { ok: false, motivo: 'Posible repetido' }
  const c = tx.fiscal
  if (c?.tipo === 'ajeno') return { ok: true, efecto: NADA }
  if (tx.currency !== 'EUR') return { ok: false, motivo: 'No está en euros' }

  const total = Math.abs(tx.amountCents)
  if (total === 0) return { ok: true, efecto: NADA }
  const deFactura = desgloseDeFactura(factura, total)

  if (!c) {
    // Una factura emitida por la persona y cobrada por su importe exacto ya dice lo que es.
    if (factura?.direction === 'issued' && tx.amountCents > 0 && deFactura) {
      return {
        ok: true,
        efecto: {
          ...NADA,
          ingresoCents: deFactura.base,
          ivaRepercutidoCents: deFactura.iva,
          retencionCents: deFactura.retencion
        }
      }
    }
    return { ok: false, motivo: 'Sin clasificar' }
  }

  if (c.ivaPct === undefined && !deFactura) {
    return { ok: false, motivo: 'Falta decir el IVA' }
  }
  const retencionPct = c.retencionPct ?? 0
  const deduciblePct = c.deduciblePct ?? 100
  if (!pctValido(c.ivaPct ?? 0) || !pctValido(retencionPct) || !pctValido(deduciblePct)) {
    return { ok: false, motivo: 'Porcentaje no válido' }
  }
  if (100 + (c.ivaPct ?? 0) - retencionPct <= 0) return { ok: false, motivo: 'Porcentaje no válido' }
  if (c.tipo !== 'ingreso' && retencionPct > 0) {
    return { ok: false, motivo: 'Un pago con retención practicada por ti no se sabe tratar' }
  }
  const d = c.ivaPct === undefined ? deFactura! : desglosar(total, c.ivaPct, retencionPct)

  if (c.tipo === 'ingreso') {
    const signo = tx.amountCents > 0 ? 1 : -1
    return {
      ok: true,
      efecto: {
        ...NADA,
        ingresoCents: conSigno(signo, d.base),
        ivaRepercutidoCents: conSigno(signo, d.iva),
        retencionCents: conSigno(signo, d.retencion)
      }
    }
  }

  if (d.retencion > 0) {
    return { ok: false, motivo: 'Factura recibida con retención: no se sabe tratar' }
  }
  if (deduciblePct < 100 && d.iva > 0) {
    // El IVA y el IRPF no usan la misma regla de afectación parcial (art. 30.2.5.ª b LIRPF).
    return { ok: false, motivo: 'Con deducción parcial, indica IVA 0: el reparto del IVA no se calcula' }
  }
  const signo = tx.amountCents < 0 ? 1 : -1
  return {
    ok: true,
    efecto: {
      ...NADA,
      gastoCents:
        c.tipo === 'inversion' ? 0 : conSigno(signo, Math.round((d.base * deduciblePct) / 100)),
      ivaSoportadoCents: conSigno(signo, d.iva),
      inversion: c.tipo === 'inversion'
    }
  }
}
