import type { BankTransaction } from './types'

/** Falta que la persona diga si es el mismo movimiento o son dos. */
export const porDecidir = (t: BankTransaction): boolean => t.repetido !== undefined && !t.repetido.decision

/** La persona ha dicho que es el mismo que otro: se guarda, pero no cuenta en ningún sitio. */
export const descartado = (t: BankTransaction): boolean => t.repetido?.decision === 'mismo'

const clave = (t: BankTransaction): string =>
  JSON.stringify([t.accountId, t.currency, t.bookingDate, t.amountCents])

/**
 * Un banco puede dar el mismo movimiento con otro texto, otra referencia u otra codificación en cada
 * extracto. Entonces su id cambia y entraría dos veces. Se marca lo nuevo que coincide en cuenta, divisa,
 * fecha e importe con algo guardado que NO viene en este extracto. Si viene, el propio extracto dice que
 * son dos: su cierre lo confirma.
 */
export function marcarRepetidos(
  guardados: BankTransaction[],
  entrantes: BankTransaction[]
): BankTransaction[] {
  const idsGuardados = new Set(guardados.map((t) => t.id))
  const idsEntrantes = new Set(entrantes.map((t) => t.id))
  const candidatos = new Map<string, string[]>()
  for (const t of guardados) {
    if (idsEntrantes.has(t.id)) continue
    candidatos.set(clave(t), [...(candidatos.get(clave(t)) ?? []), t.id])
  }
  return entrantes.map((t) => {
    const de = idsGuardados.has(t.id) ? undefined : candidatos.get(clave(t))
    return de ? { ...t, repetido: { de } } : t
  })
}

export const textoRepetidos = (n: number): string =>
  `Hay ${n} ${n === 1 ? 'posible repetido' : 'posibles repetidos'}: ` +
  `${n === 1 ? 'coincide' : 'coinciden'} en cuenta, fecha e importe con otro movimiento guardado. ` +
  'Di en «Movimientos» si es el mismo o son dos. Hasta entonces no hay cifra.'

/** Aviso al importar, solo de lo que traía este extracto. */
export function avisosDeRepetidos(guardados: BankTransaction[], entrantes: BankTransaction[]): string[] {
  const ids = new Set(entrantes.map((t) => t.id))
  const n = guardados.filter((t) => ids.has(t.id) && porDecidir(t)).length
  return n > 0 ? [textoRepetidos(n)] : []
}
