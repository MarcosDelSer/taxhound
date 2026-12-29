import type { BankTransaction, DecisionRepetido } from './types'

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

/** Id que dio el banco, sin el número de orden entre iguales (-2) ni el de una copia guardada aparte (@2). */
const idDeBanco = (id: string): string => id.replace(/@\d+$/, '').replace(/^([0-9a-f]{16})-\d+$/, '$1')

/** Cuántos movimientos de este importe enseña ese día el extracto del que viene. */
function igualesEnSuDia(t: BankTransaction): number {
  const importes = t.dia?.slice(t.dia.indexOf(':') + 1).split(',') ?? []
  return importes.filter((x) => x === String(t.amountCents)).length
}

/** ¿Hay un movimiento guardado distinto para cada uno de los descartados? (Emparejamiento por caminos.) */
function hayUnoParaCadaUno(grupo: BankTransaction[]): boolean {
  const elegidoPor = new Map<string, BankTransaction>()
  const buscar = (t: BankTransaction, vistos: Set<string>): boolean =>
    (t.repetido?.de ?? []).some((id) => {
      if (vistos.has(id)) return false
      vistos.add(id)
      const otro = elegidoPor.get(id)
      if (otro && !buscar(otro, vistos)) return false
      elegidoPor.set(id, t)
      return true
    })
  return grupo.filter(descartado).every((t) => buscar(t, new Set()))
}

/**
 * Por qué las decisiones de un grupo (misma cuenta, divisa, fecha e importe) no pueden ser ciertas a la vez.
 * Un movimiento guardado solo puede ser el mismo que uno de cada extracto: si un extracto trae dos iguales,
 * son dos. Sin valor: no se contradicen.
 */
function contradiccion(grupo: BankTransaction[]): string | undefined {
  const cuentan = grupo.filter((t) => !descartado(t)).length
  const hay = Math.max(0, ...grupo.map(igualesEnSuDia))
  if (cuentan < hay) {
    return `Un mismo extracto trae ${hay} iguales ese día, así que no pueden contar menos de ${hay}.`
  }
  return hayUnoParaCadaUno(grupo)
    ? undefined
    : 'Cada movimiento guardado solo puede ser el mismo que uno, y no queda ninguno sin elegir.'
}

function porGrupos(txs: Iterable<BankTransaction>): Map<string, BankTransaction[]> {
  const grupos = new Map<string, BankTransaction[]>()
  for (const t of txs) {
    const grupo = grupos.get(clave(t))
    if (grupo) grupo.push(t)
    else grupos.set(clave(t), [t])
  }
  return grupos
}

const con = (t: BankTransaction, decision: DecisionRepetido | undefined): BankTransaction => ({
  ...t,
  repetido: { de: t.repetido?.de ?? [], decision }
})

export interface Reparto {
  /** Se les puede poner «es el mismo» a la vez. */
  caben: string[]
  /** No se puede, y por qué. Si en un grupo no caben todos los elegidos, no se elige por la persona. */
  noCaben: Map<string, string>
}

/** De los elegidos, a cuáles se les puede poner «es el mismo» a la vez. */
export function repartirMismos(all: BankTransaction[], ids: string[]): Reparto {
  const elegidos = new Set(ids)
  const r: Reparto = { caben: [], noCaben: new Map() }
  for (const grupo of porGrupos(all).values()) {
    const suyos = grupo.filter((t) => t.repetido && elegidos.has(t.id))
    if (suyos.length === 0) continue
    const motivo = contradiccion(grupo.map((t) => (suyos.includes(t) ? con(t, 'mismo') : t)))
    for (const { id } of suyos) {
      if (motivo) r.noCaben.set(id, motivo)
      else r.caben.push(id)
    }
  }
  return r
}

/** Los que ya no pueden ser «el mismo», mirados de uno en uno, y por qué. */
export function sinSitio(all: BankTransaction[]): Map<string, string> {
  const r = new Map<string, string>()
  for (const grupo of porGrupos(all).values()) {
    for (const t of grupo) {
      if (!t.repetido || descartado(t)) continue
      const motivo = contradiccion(grupo.map((g) => (g === t ? con(t, 'mismo') : g)))
      if (motivo) r.set(t.id, motivo)
    }
  }
  return r
}

/**
 * La única regla para unir extractos. Cada extracto, también dentro de un mismo fichero, se compara con todo
 * lo guardado antes:
 * 1. Es seguro el mismo movimiento si tiene los mismos datos del banco, el mismo texto y la misma divisa, y los
 *    dos extractos enseñan el mismo día. Entonces se actualiza y conserva lo que decidió la persona. El orden
 *    dentro del día no cuenta: puede cambiar entre descargas, y la clasificación pasaría a otro igual.
 * 2. Cualquier otro se guarda aparte. Si coincide en cuenta, divisa, fecha e importe con uno guardado que
 *    este extracto no ha reconocido, queda «por decidir»: no hay cifra hasta que la persona diga qué es.
 * 3. Si un extracto trae dos y la persona había dicho que eran el mismo, se le vuelve a preguntar.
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
    const porClave = porGrupos(todos.values())

    const reconocidos = new Set<string>()
    const nuevos: BankTransaction[] = []
    for (const { extracto: _, ...tx } of extracto) {
      const iguales = (porClave.get(clave(tx)) ?? []).filter(
        (g) =>
          idDeBanco(g.id) === idDeBanco(tx.id) &&
          g.description === tx.description &&
          !reconocidos.has(g.id) &&
          mismoDia(g.dia, tx.dia)
      )
      const parecido = (g: BankTransaction): number => (g.dia === tx.dia ? 2 : 0) + (g.id === tx.id ? 1 : 0)
      const prev = iguales.sort((a, b) => parecido(b) - parecido(a))[0]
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
    for (const grupo of porGrupos(todos.values()).values()) {
      const vistos = grupo.filter((t) => descartado(t) && reconocidos.has(t.id))
      if (vistos.length === 0 || !contradiccion(grupo)) continue
      for (const t of vistos) todos.set(t.id, con(t, undefined))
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
  const quien = (t: BankTransaction): string => JSON.stringify([idDeBanco(t.id), t.description])
  const traidos = new Set(entrantes.map(quien))
  const n = guardados.filter((t) => porDecidir(t) && traidos.has(quien(t))).length
  return n > 0 ? [textoRepetidos(n)] : []
}
