import type { Casillas130, Resultado130 } from '../tax/modelo130'

export const AVISO =
  'Resumen orientativo. No es asesoramiento fiscal, no sustituye a un asesor o gestor y no presenta ' +
  'nada a la Agencia Tributaria. Revísalo antes de usarlo.'

/** Casillas que se enseñan, con el texto corto de cada una. */
export const FILAS_130: { clave: keyof Casillas130; texto: string }[] = [
  { clave: 'c01', texto: '01 Ingresos desde el 1 de enero' },
  { clave: 'c02', texto: '02 Gastos deducibles desde el 1 de enero' },
  { clave: 'c03', texto: '03 Rendimiento neto' },
  { clave: 'c04', texto: '04 Porcentaje sobre la casilla 03' },
  { clave: 'c05', texto: '05 Pagos de trimestres anteriores' },
  { clave: 'c06', texto: '06 Retenciones desde el 1 de enero' },
  { clave: 'c07', texto: '07 Resultado del apartado I' },
  { clave: 'c12', texto: '12 Suma (sin negativos)' },
  { clave: 'c13', texto: '13 Minoración por rendimiento del año anterior' },
  { clave: 'c14', texto: '14 Diferencia' },
  { clave: 'c15', texto: '15 Negativos de trimestres anteriores' },
  { clave: 'c17', texto: '17 Total' },
  { clave: 'c19', texto: '19 Resultado' }
]

export const titulo130 = (r: Resultado130): string => `${r.trimestre}T ${r.ejercicio}`

export function lectura130(r: Resultado130): string {
  if (!r.casillas) return 'No se puede calcular'
  if (r.presentadoEl) return `Presentado (guardado el ${r.presentadoEl})`
  if (r.casillas.c19 > 0) return 'Saldría a ingresar'
  if (r.casillas.c19 === 0) return 'Saldría cero'
  return r.trimestre === 4
    ? 'Saldría negativa: no pasa al año siguiente'
    : 'Saldría a deducir en los trimestres siguientes del mismo año'
}
