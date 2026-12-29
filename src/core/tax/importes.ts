/** «1.234,56», «1234,5» o «1234.56» → céntimos. Si no se entiende, `undefined`: nunca se adivina. */
export function aCentimos(texto: string): number | undefined {
  const t = texto.replace(/[\s€]/g, '').replace('−', '-')
  const espanol = /^-?(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/
  const conPunto = /^-?\d+\.\d{1,2}$/
  let limpio: string
  if (espanol.test(t)) limpio = t.replace(/\./g, '').replace(',', '.')
  else if (conPunto.test(t)) limpio = t
  else return undefined
  return Math.round(Number(limpio) * 100)
}

export const aTexto = (cents?: number): string =>
  cents === undefined ? '' : (cents / 100).toFixed(2).replace('.', ',')
