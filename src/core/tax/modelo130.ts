import type { BankTransaction, Invoice } from '../model/types'
import { esFecha } from '../model/fechas'
import { descartado, porDecidir, textoRepetidos } from '../model/repetidos'
import { clasificar } from './clasificacion'
import reglas from './config/es-modelo130.json'

/**
 * Pago fraccionado del IRPF, modelo 130, apartado I (estimación directa, actividades que no son
 * agrícolas, ganaderas, forestales ni pesqueras).
 *
 * Cada casilla sigue las instrucciones de la AEAT y los arts. 109 y 110 del Reglamento del IRPF.
 * Porcentajes, límites, años y enlaces: `config/es-modelo130.json`. Explicación: `docs/IRPF.md`.
 *
 * Si falta un dato no hay cifra: se devuelven los motivos. No es asesoramiento fiscal.
 */

export type Trimestre = 1 | 2 | 3 | 4

/** Lo que consta en el modelo 130 presentado en un trimestre anterior. */
export interface Presentado {
  casilla07Cents: number
  casilla15Cents: number
  casilla19Cents: number
  /**
   * Solo si se presentó lo que calculó TaxHound: todas las casillas de ese día, congeladas.
   * No se vuelven a calcular nunca, aunque después cambien los movimientos.
   */
  congelado?: { fecha: string; casillas: Casillas130; dificilJustificacionCents?: number }
}

export interface DatosTrimestre {
  /** Están todos los movimientos de la actividad en ese trimestre. */
  completo?: boolean
  /** Amortización deducible desde el 1 de enero hasta el fin del trimestre. */
  amortizacionAcumuladaCents?: number
  /**
   * Qué se presentó. Hace falta para calcular los trimestres siguientes.
   * - `igual`: petición de la pantalla. `congelarPresentados` la cambia por las casillas al guardar.
   * - `sin-guardar`: datos de una versión anterior que no guardó las casillas. Hay que volver a decirlo.
   */
  presentado?: 'igual' | 'sin-guardar' | 'sin-actividad' | Presentado
}

export interface PerfilFiscal {
  ejercicio: number
  /** `simplificada-sin-5`: se opta por la reducción del art. 32.2 LIRPF, incompatible con ese gasto. */
  modalidad?: 'simplificada' | 'simplificada-sin-5' | 'normal'
  /** Usa el criterio de cobros y pagos (art. 7.2 RIRPF): los datos salen del banco. */
  cobrosYPagos?: boolean
  /** Confirma que no está en ninguno de los casos que el programa no calcula. */
  casoGeneral?: boolean
  /** Rendimiento neto de actividades del año anterior. Sin actividad ese año: 0. */
  rendimientoAnteriorCents?: number
  /** Solo desde 2027: cifra de negocios del ejercicio de referencia (art. 101.11.a LIRPF). */
  cifraNegocios?: 'menos-del-limite' | 'limite-o-mas' | 'tipo-medio'
  trimestres?: Partial<Record<Trimestre, DatosTrimestre>>
}

export interface Casillas130 {
  c01: number
  c02: number
  c03: number
  c04: number
  c05: number
  c06: number
  c07: number
  c12: number
  c13: number
  c14: number
  c15: number
  c17: number
  c19: number
}

export interface Resultado130 {
  ejercicio: number
  trimestre: Trimestre
  /** Solo si se ha podido calcular. */
  casillas?: Casillas130
  /** Parte de la casilla 02 que es provisiones y gastos de difícil justificación. */
  dificilJustificacionCents?: number
  /** Normas aplicadas, para enseñarlas junto al resultado. */
  normas?: { texto: string; url: string }[]
  /** Por qué no hay cifra. Vacío si la hay. */
  motivos: string[]
  /** Fecha en que se guardó como presentado. Entonces las casillas son las de ese día, no las de hoy. */
  presentadoEl?: string
  /** Hay cifra, pero conviene mirar esto. */
  avisos?: string[]
}

interface TramoDificil {
  desdeTrimestre: number
  pct: number
  maximoCents: number
  norma: string
  fuente: string
}
interface ReglasEjercicio {
  tipo: {
    pct: number
    pctReducido?: number
    limiteCifraNegociosCents?: number
    ejercicioReferencia?: number
    norma: string
    fuente: string
  }
  dificilJustificacion: TramoDificil[]
}

const EJERCICIOS = reglas.ejercicios as Record<string, ReglasEjercicio>
const FUENTES = reglas.fuentes as Record<string, { titulo: string; url: string }>

export const EJERCICIOS_130 = Object.keys(EJERCICIOS).map(Number)
export const FUENTES_130 = Object.values(FUENTES)

const FIN_TRIMESTRE = { 1: '03-31', 2: '06-30', 3: '09-30', 4: '12-31' } as const
const INICIO_TRIMESTRE = { 1: '01-01', 2: '04-01', 3: '07-01', 4: '10-01' } as const

export const trimestreDe = (fecha: string): Trimestre =>
  (Math.floor((Number(fecha.slice(5, 7)) - 1) / 3) + 1) as Trimestre

/** Casilla 13: art. 110.3.c) RIRPF. */
export function minoracion(rendimientoAnteriorCents: number): number {
  return (
    reglas.minoracion.tramos.find((t) => rendimientoAnteriorCents <= t.hastaCents)?.importeCents ?? 0
  )
}

function motivosDelPerfil(perfil: PerfilFiscal, r: ReglasEjercicio): string[] {
  const m: string[] = []
  if (!perfil.modalidad) m.push('Indica la modalidad de estimación directa.')
  if (!perfil.casoGeneral) {
    m.push('Confirma que no estás en ninguno de los casos que TaxHound no calcula.')
  }
  if (!perfil.cobrosYPagos) {
    m.push(
      'TaxHound parte del banco: solo puede calcularlo con el criterio de cobros y pagos. Con devengo, no.'
    )
  }
  if (!Number.isFinite(perfil.rendimientoAnteriorCents)) {
    m.push('Indica el rendimiento neto de actividades del año anterior (0 si no hubo actividad).')
  }
  if (r.tipo.pctReducido !== undefined) {
    if (!perfil.cifraNegocios) {
      m.push(
        `Indica si la cifra de negocios de ${r.tipo.ejercicioReferencia} fue inferior a 250.000 €: de eso depende el porcentaje.`
      )
    } else if (perfil.cifraNegocios === 'tipo-medio') {
      m.push('Has optado por el tipo medio de gravamen: ese pago lo calcula la AEAT, no TaxHound.')
    }
  }
  return m
}

export const motivoSinFecha = (n: number): string =>
  `Hay ${n} ${n === 1 ? 'movimiento' : 'movimientos'} con una fecha que no existe: no se sabe en qué trimestre cuenta. ` +
  'Vuelve a descargar el extracto e impórtalo, y marca el de la fecha mala como «No cuenta».'

interface Previo {
  casilla07: number
  casilla15: number
  casilla19: number
}

const eurosTexto = (cents: number): string =>
  new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(cents / 100)

const casillasValidas = (p: Presentado): boolean =>
  [p.casilla07Cents, p.casilla15Cents, p.casilla19Cents].every(Number.isSafeInteger) &&
  p.casilla15Cents >= 0

/** Cambia cada «igual» por las casillas que salen hoy. Lo que no se puede calcular se devuelve como error. */
export function congelarPresentados(
  transactions: BankTransaction[],
  invoices: Invoice[],
  perfil: PerfilFiscal,
  hoy: string,
  perfilAnterior?: PerfilFiscal
): { perfil: PerfilFiscal; errores: string[] } {
  const errores: string[] = []
  const p: PerfilFiscal = { ...perfil, trimestres: { ...perfil.trimestres } }
  // En orden: cada trimestre se calcula con los anteriores ya congelados.
  for (const q of [1, 2, 3, 4] as Trimestre[]) {
    const d = p.trimestres![q]
    if (d?.presentado !== 'igual') continue
    const r = calcularConDatosDeHoy(transactions, invoices, p, p.ejercicio, q, hoy, perfilAnterior)
    if (!r.casillas) {
      errores.push(`No puedo guardar lo presentado en el ${q}T, porque aquí no sale cifra: ${r.motivos.join(' ')}`)
      continue
    }
    p.trimestres![q] = {
      ...d,
      presentado: {
        casilla07Cents: r.casillas.c07,
        casilla15Cents: r.casillas.c15,
        casilla19Cents: r.casillas.c19,
        congelado: {
          fecha: hoy,
          casillas: r.casillas,
          dificilJustificacionCents: r.dificilJustificacionCents
        }
      }
    }
  }
  return { perfil: p, errores }
}

/** ¿Lo presentado en un trimestre sigue siendo lo que sale con los datos de hoy? */
function diferencia(p: Presentado, q: Trimestre, r: Resultado130): string | undefined {
  if (!r.casillas) {
    // Si los importes los escribió la persona, puede que aquí nunca se pudieran calcular.
    if (!p.congelado) return undefined
    return `Con los datos de hoy, el ${q}T ya no se puede calcular. Se usa lo que presentaste.`
  }
  const { c07, c15, c19 } = r.casillas
  const iguales = p.congelado
    ? (Object.keys(r.casillas) as (keyof Casillas130)[]).every(
        (k) => r.casillas![k] === p.congelado!.casillas[k]
      )
    : c07 === p.casilla07Cents && c15 === p.casilla15Cents && c19 === p.casilla19Cents
  if (iguales) return undefined
  return (
    `El ${q}T se presentó con ${eurosTexto(p.casilla19Cents)} en la casilla 19 y con los datos de hoy ` +
    `saldría ${eurosTexto(c19)}. Se usa lo presentado. Revisa si tienes que corregir esa declaración.`
  )
}

/** Casillas de un trimestre: las presentadas si se guardaron; si no, las que salen hoy. */
export function calcular130(
  transactions: BankTransaction[],
  invoices: Invoice[],
  perfil: PerfilFiscal | undefined,
  ejercicio: number,
  trimestre: Trimestre,
  hoy: string,
  perfilAnterior?: PerfilFiscal
): Resultado130 {
  const calcular = (q: Trimestre): Resultado130 =>
    calcularConDatosDeHoy(transactions, invoices, perfil, ejercicio, q, hoy, perfilAnterior)
  const r = calcular(trimestre)

  const avisos: string[] = []
  for (const q of [1, 2, 3, 4] as Trimestre[]) {
    const p = perfil?.trimestres?.[q]?.presentado
    if (q > trimestre || typeof p !== 'object' || !casillasValidas(p)) continue
    const d = diferencia(p, q, q === trimestre ? r : calcular(q))
    if (d) avisos.push(d)
  }

  const propio = perfil?.trimestres?.[trimestre]?.presentado
  if (typeof propio === 'object' && propio.congelado && casillasValidas(propio)) {
    const { fecha, casillas, dificilJustificacionCents } = propio.congelado
    return {
      ejercicio,
      trimestre,
      casillas,
      dificilJustificacionCents,
      normas: r.normas,
      motivos: [],
      presentadoEl: fecha,
      avisos
    }
  }
  return r.casillas ? { ...r, avisos } : r
}

function calcularConDatosDeHoy(
  transactions: BankTransaction[],
  invoices: Invoice[],
  perfil: PerfilFiscal | undefined,
  ejercicio: number,
  trimestre: Trimestre,
  hoy: string,
  perfilAnterior?: PerfilFiscal
): Resultado130 {
  const resultado = (motivos: string[]): Resultado130 => ({ ejercicio, trimestre, motivos })

  const r = EJERCICIOS[String(ejercicio)]
  if (!r) return resultado([`No hay reglas comprobadas para ${ejercicio}. No se calcula.`])

  const fin = `${ejercicio}-${FIN_TRIMESTRE[trimestre]}`
  if (hoy <= fin) return resultado(['El trimestre aún no ha terminado.'])
  if (!perfil) return resultado([`Faltan tus datos fiscales de ${ejercicio}.`])

  const motivos = motivosDelPerfil(perfil, r)
  const datos = (q: Trimestre): DatosTrimestre => perfil.trimestres?.[q] ?? {}
  const anteriores = ([1, 2, 3] as Trimestre[]).filter((q) => q < trimestre)

  for (const q of [...anteriores, trimestre]) {
    if (q < trimestre && datos(q).presentado === 'sin-actividad') continue
    if (!datos(q).completo) {
      motivos.push(
        `Confirma que están todos los movimientos del ${q}T: el modelo 130 acumula desde el 1 de enero.`
      )
    }
  }

  // Sumas desde el 1 de enero (casillas 01, 02 y 06).
  const facturas = new Map(invoices.map((i) => [i.id, i]))
  let ingresos = 0
  let gastos = 0
  let retenciones = 0
  let pendientes = 0
  let repetidos = 0
  let hayInversion = false
  let sinFecha = 0
  const conActividad = new Set<Trimestre>()
  for (const tx of transactions) {
    if (descartado(tx)) continue
    const fechaBien = esFecha(tx.bookingDate)
    if (fechaBien && tx.bookingDate > fin) continue
    const c = clasificar(tx, tx.matchedInvoiceId ? facturas.get(tx.matchedInvoiceId) : undefined)
    if (!fechaBien) {
      // No se sabe de qué trimestre es. Solo estorba si puede contar.
      if (tx.fiscal?.tipo !== 'ajeno') sinFecha++
      continue
    }
    if (tx.bookingDate < `${ejercicio}-01-01`) {
      // Lo comprado otros años puede seguir amortizándose en este.
      hayInversion ||= c.ok && c.efecto.inversion
      continue
    }
    if (!c.ok) {
      if (porDecidir(tx)) repetidos++
      else pendientes++
      continue
    }
    const e = c.efecto
    ingresos += e.ingresoCents
    gastos += e.gastoCents
    retenciones += e.retencionCents
    hayInversion ||= e.inversion
    if (e.ingresoCents || e.gastoCents || e.retencionCents || e.inversion) {
      conActividad.add(trimestreDe(tx.bookingDate))
    }
  }
  if (pendientes > 0) {
    motivos.push(
      `Hay ${pendientes} ${pendientes === 1 ? 'movimiento' : 'movimientos'} por revisar entre el 1 de enero y el fin del trimestre.`
    )
  }
  if (repetidos > 0) motivos.push(textoRepetidos(repetidos))
  if (sinFecha > 0) motivos.push(motivoSinFecha(sinFecha))
  const amortizacion = datos(trimestre).amortizacionAcumuladaCents
  if (amortizacion !== undefined && !(Number.isFinite(amortizacion) && amortizacion >= 0)) {
    motivos.push('La amortización no es válida.')
  }
  // La amortización se acumula desde enero: no puede desaparecer ni bajar de un trimestre a otro.
  const conAmortizacion = anteriores.filter((q) => (datos(q).amortizacionAcumuladaCents ?? 0) > 0).at(-1)
  const amortizacionPrevia = conAmortizacion && datos(conAmortizacion).amortizacionAcumuladaCents!
  if (amortizacion === undefined) {
    if (conAmortizacion) {
      motivos.push(
        `Falta la amortización acumulada hasta el ${trimestre}T: en el ${conAmortizacion}T pusiste ${eurosTexto(amortizacionPrevia!)}.`
      )
    } else if (hayInversion) {
      motivos.push(
        `Hay bienes de inversión: indica la amortización acumulada hasta el ${trimestre}T (0 si no corresponde).`
      )
    } else if (
      Object.values(perfilAnterior?.trimestres ?? {}).some((t) => (t.amortizacionAcumuladaCents ?? 0) > 0)
    ) {
      motivos.push(
        `En ${ejercicio - 1} pusiste amortización: indica la acumulada hasta el ${trimestre}T de ${ejercicio} (0 si ya no corresponde).`
      )
    }
  } else if (amortizacionPrevia && amortizacion < amortizacionPrevia) {
    motivos.push(
      `La amortización acumulada hasta el ${trimestre}T es menor que la del ${conAmortizacion}T (${eurosTexto(amortizacionPrevia)}). Se cuenta desde el 1 de enero.`
    )
  }

  // Trimestres anteriores: hacen falta sus casillas 07, 15 y 19.
  const previos: Previo[] = []
  for (const q of anteriores) {
    const p = datos(q).presentado
    if (p === undefined) {
      motivos.push(`Indica qué presentaste en el ${q}T: se resta en este trimestre.`)
    } else if (p === 'sin-actividad') {
      if (conActividad.has(q)) {
        motivos.push(`Dices que no había actividad en el ${q}T, pero hay movimientos de la actividad.`)
      }
    } else if (p === 'igual' || p === 'sin-guardar') {
      motivos.push(
        `No quedó guardado qué presentaste en el ${q}T. Míralo en tu justificante y vuelve a indicarlo.`
      )
    } else if (casillasValidas(p)) {
      previos.push({
        casilla07: p.casilla07Cents,
        casilla15: p.casilla15Cents,
        casilla19: p.casilla19Cents
      })
    } else {
      motivos.push(`Las casillas que has escrito para el ${q}T no son válidas.`)
    }
  }
  if (motivos.length > 0) return resultado(motivos)

  // Provisiones y gastos de difícil justificación: % del rendimiento positivo, con máximo anual.
  // Se aplica al acumulado del año, así que el máximo no se reparte por trimestres.
  const tramo = r.dificilJustificacion.filter((t) => t.desdeTrimestre <= trimestre).at(-1)!
  const c01 = ingresos
  const gastosSinDificil = gastos + (amortizacion ?? 0)
  const dificil =
    perfil.modalidad === 'simplificada'
      ? Math.min(
          tramo.maximoCents,
          Math.round((Math.max(0, c01 - gastosSinDificil) * tramo.pct) / 100)
        )
      : 0
  const c02 = gastosSinDificil + dificil
  const c03 = c01 - c02

  const pct = perfil.cifraNegocios === 'menos-del-limite' ? (r.tipo.pctReducido ?? r.tipo.pct) : r.tipo.pct
  const c04 = Math.round((Math.max(0, c03) * pct) / 100)
  // Solo cuentan las casillas 07 positivas. La 16 (vivienda) queda fuera del alcance.
  const c05 = previos.reduce((s, p) => s + Math.max(0, p.casilla07), 0)
  const c06 = retenciones
  const c07 = c04 - c05 - c06
  const c12 = Math.max(0, c07) // No hay apartado II.
  const c13 = minoracion(perfil.rendimientoAnteriorCents!)
  const c14 = c12 - c13
  const negativosPendientes = previos.reduce(
    (s, p) => Math.max(0, s - p.casilla15) + Math.max(0, -p.casilla19),
    0
  )
  const c15 = c14 > 0 ? Math.min(c14, negativosPendientes) : 0
  const c17 = c14 - c15

  const cita = (norma: string, fuente: string): { texto: string; url: string } => ({
    texto: norma,
    url: FUENTES[fuente].url
  })
  return {
    ejercicio,
    trimestre,
    casillas: { c01, c02, c03, c04, c05, c06, c07, c12, c13, c14, c15, c17, c19: c17 },
    dificilJustificacionCents: dificil,
    normas: [
      cita(`${pct} %: ${r.tipo.norma}`, r.tipo.fuente),
      ...(perfil.modalidad === 'simplificada'
        ? [cita(`Difícil justificación ${tramo.pct} %: ${tramo.norma}`, tramo.fuente)]
        : []),
      cita('Casillas: instrucciones del modelo 130', 'instrucciones')
    ],
    motivos: []
  }
}

/** Trimestres naturales que toca el periodo elegido. */
export function trimestresDe(desde: string, hasta: string): { ejercicio: number; trimestre: Trimestre }[] {
  const lista: { ejercicio: number; trimestre: Trimestre }[] = []
  const fecha = /^\d{4}-\d{2}-\d{2}$/
  if (!fecha.test(desde) || !fecha.test(hasta)) return lista
  for (let a = Number(desde.slice(0, 4)); a <= Number(hasta.slice(0, 4)); a++) {
    for (const q of [1, 2, 3, 4] as Trimestre[]) {
      if (`${a}-${FIN_TRIMESTRE[q]}` >= desde && `${a}-${INICIO_TRIMESTRE[q]}` <= hasta) {
        lista.push({ ejercicio: a, trimestre: q })
      }
    }
  }
  return lista
}
