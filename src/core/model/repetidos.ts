import type { BankTransaction } from './types'

/** Falta que la persona diga si es el mismo movimiento o son dos. */
export const porDecidir = (t: BankTransaction): boolean => t.repetido !== undefined && !t.repetido.decision

/** La persona ha dicho que es el mismo que otro: se guarda, pero no cuenta en ningún sitio. */
export const descartado = (t: BankTransaction): boolean => t.repetido?.decision === 'mismo'

const clave = (t: BankTransaction): string =>
  JSON.stringify([t.accountId, t.currency, t.bookingDate, t.amountCents])

/** Lo que un extracto enseña de un día: saldo al empezarlo y sus importes. Ver `BankTransaction.dia`. */
export const pruebaDelDia = (inicio: string, importes: number[]): string =>
  `${inicio}:${[...importes].sort((a, b) => a - b).join(',')}`

/**
 * Dos extractos enseñan el mismo día si parten del mismo saldo y uno trae todos los importes del otro
 * (el más corto se descargó antes de acabar el día). Con otro saldo pueden ser dos partes del día.
 */
function mismoDia(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return a === b // Sin extracto, el id es lo único que hay.
  const [inicioA, listaA] = a.split(':')
  const [inicioB, listaB] = b.split(':')
  if (inicioA !== inicioB) return false
  const [corta, larga] = [listaA.split(','), listaB.split(',')].sort((x, y) => x.length - y.length)
  return corta.every((x) => {
    const i = larga.indexOf(x)
    if (i >= 0) larga.splice(i, 1)
    return i >= 0
  })
}

/** Id que dio el banco, sin el número que se añade a una copia guardada aparte. */
const idDeBanco = (id: string): string => id.replace(/@\d+$/, '')

/**
 * La única regla para unir extractos. Cada extracto, también dentro de un mismo fichero, se compara con todo
 * lo guardado antes:
 * 1. Es seguro el mismo movimiento si tiene el mismo id y la misma divisa, y los dos extractos enseñan el
 *    mismo día. Entonces se actualiza y conserva lo que decidió la persona.
 * 2. Cualquier otro se guarda aparte. Si coincide en cuenta, divisa, fecha e importe con uno guardado que
 *    este extracto no ha reconocido, queda «por decidir»: no hay cifra hasta que la persona diga qué es.
 * Nada se descarta en silencio, sea por el texto, por la divisa o por venir en otro fichero.
 */
export function unirExtractos(
  guardados: BankTransaction[],
  entrantes: BankTransaction[]
): BankTransaction[] {
  const todos = new Map(guardados.map((t) => [t.id, t]))
  const extractos = new Map<number | undefined, BankTransaction[]>()
  for (const t of entrantes) extractos.set(t.extracto, [...(extractos.get(t.extracto) ?? []), t])

  for (const extracto of extractos.values()) {
    const porClave = new Map<string, BankTransaction[]>()
    for (const t of todos.values()) porClave.set(clave(t), [...(porClave.get(clave(t)) ?? []), t])

    const reconocidos = new Set<string>()
    const nuevos: BankTransaction[] = []
    for (const { extracto: _, ...tx } of extracto) {
      const iguales = (porClave.get(clave(tx)) ?? []).filter(
        (g) => idDeBanco(g.id) === tx.id && !reconocidos.has(g.id) && mismoDia(g.dia, tx.dia)
      )
      const prev = iguales.find((g) => g.dia === tx.dia) ?? iguales[0]
      if (!prev) {
        nuevos.push(tx)
        continue
      }
      reconocidos.add(prev.id)
      todos.set(prev.id, {
        ...tx,
        id: prev.id,
        // El día más completo de los dos.
        dia: (prev.dia?.length ?? 0) > (tx.dia?.length ?? 0) ? prev.dia : tx.dia,
        matchedInvoiceId: prev.matchedInvoiceId,
        category: prev.category ?? tx.category,
        fiscal: prev.fiscal,
        repetido: prev.repetido
      })
    }
    for (const tx of nuevos) {
      const de = (porClave.get(clave(tx)) ?? []).map((g) => g.id).filter((id) => !reconocidos.has(id))
      let id = tx.id
      for (let n = 2; todos.has(id); n++) id = `${tx.id}@${n}`
      todos.set(id, { ...tx, id, ...(de.length > 0 && { repetido: { de } }) })
    }
  }
  return [...todos.values()]
}

export const textoRepetidos = (n: number): string =>
  `Hay ${n} ${n === 1 ? 'posible repetido' : 'posibles repetidos'}: ` +
  `${n === 1 ? 'coincide' : 'coinciden'} en cuenta, fecha e importe con otro movimiento guardado. ` +
  'Di en «Movimientos» si es el mismo o son dos. Hasta entonces no hay cifra.'

/** Aviso al importar, solo de lo que traía este extracto. */
export function avisosDeRepetidos(guardados: BankTransaction[], entrantes: BankTransaction[]): string[] {
  const ids = new Set(entrantes.map((t) => t.id))
  const n = guardados.filter((t) => ids.has(idDeBanco(t.id)) && porDecidir(t)).length
  return n > 0 ? [textoRepetidos(n)] : []
}
