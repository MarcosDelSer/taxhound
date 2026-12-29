/**
 * Comprueba que lo leído del disco tiene la forma que el cálculo espera.
 * Un fichero que es JSON pero al que le falta un importe daría una cifra equivocada: también está dañado.
 */
type Obj = Record<string, unknown>

const esObjeto = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)
const texto = (x: unknown): boolean => typeof x === 'string'
const id = (x: unknown): boolean => typeof x === 'string' && x !== ''
const centimos = (x: unknown): boolean => Number.isSafeInteger(x)
const opcional = (x: unknown, ok: (x: unknown) => boolean): boolean => x === undefined || ok(x)

const TIPOS = ['ingreso', 'gasto', 'inversion', 'ajeno']

const esFiscal = (x: unknown): boolean => esObjeto(x) && TIPOS.includes(x.tipo as string)

const esRepetido = (x: unknown): boolean =>
  esObjeto(x) &&
  Array.isArray(x.de) &&
  x.de.every(id) &&
  opcional(x.decision, (d) => d === 'mismo' || d === 'distinto')

// Las fechas solo se miran como texto: una versión anterior pudo guardar una imposible.
// Eso no es un fichero dañado; el cálculo la detecta y lo dice.
const esMovimiento = (x: unknown): boolean =>
  esObjeto(x) &&
  id(x.id) &&
  texto(x.bookingDate) &&
  centimos(x.amountCents) &&
  id(x.currency) &&
  texto(x.description) &&
  opcional(x.fiscal, esFiscal) &&
  opcional(x.dia, texto) &&
  opcional(x.repetido, esRepetido)

const esFactura = (x: unknown): boolean =>
  esObjeto(x) &&
  id(x.id) &&
  texto(x.issueDate) &&
  centimos(x.totalCents) &&
  id(x.currency) &&
  opcional(x.baseCents, centimos) &&
  opcional(x.vatCents, centimos) &&
  opcional(x.irpfCents, centimos)

const esTrimestre = (x: unknown): boolean =>
  esObjeto(x) &&
  opcional(x.amortizacionAcumuladaCents, centimos) &&
  opcional(x.presentado, (p) => typeof p === 'string' || esObjeto(p))

const esPerfil = (x: unknown): boolean =>
  esObjeto(x) &&
  centimos(x.ejercicio) &&
  opcional(x.rendimientoAnteriorCents, centimos) &&
  opcional(x.trimestres, (t) => esObjeto(t) && Object.values(t).every(esTrimestre))

const esProveedor = (x: unknown): boolean => esObjeto(x) && id(x.id) && id(x.connector)

const lista =
  (ok: (x: unknown) => boolean) =>
  (x: unknown): boolean =>
    Array.isArray(x) && x.every(ok)

export const VALIDAR = {
  transactions: lista(esMovimiento),
  invoices: lista(esFactura),
  'perfiles-fiscales': lista(esPerfil),
  providers: lista(esProveedor)
}

export type Fichero = keyof typeof VALIDAR
export const FICHEROS = Object.keys(VALIDAR) as Fichero[]
