import { createHash } from 'crypto'
import { esFecha } from '../../model/fechas'
import type { BankAccount, BankTransaction, TransactionCategory } from '../../model/types'

/**
 * Parser for AEB Norma 43 (Cuaderno 43 / CSB43) bank statement files —
 * the Spanish banking standard for machine-readable account movements.
 * Fixed-width records identified by their first two characters:
 *
 *   11  account header (entity, office, account, period, opening balance)
 *   22  movement (dates, common/own concept codes, debit/credit flag, amount)
 *   23  complementary description lines (up to 5 per movement)
 *   24  currency equivalence (ignored)
 *   33  account footer (totals, closing balance)
 *   88  end of file (record count)
 *
 * Si algo no se entiende o no cuadra, se rechaza el fichero entero diciendo por qué:
 * un extracto leído a medias daría una cifra equivocada sin que nadie lo note.
 *
 * Spec: AEB "Cuaderno 43 — Información normalizada de cuenta corriente".
 */

export interface Norma43Statement {
  account: BankAccount
  openingBalanceCents: number
  closingBalanceCents?: number
  currency: string
  /** Periodo que dice cubrir el propio fichero. Sin valor si el banco lo deja en blanco. */
  desde?: string
  hasta?: string
  transactions: BankTransaction[]
}

const NADA_IMPORTADO = 'No se ha importado nada.'

/** ISO 4217 numeric → alpha for the currencies Spanish banks actually emit. */
const CURRENCIES: Record<string, string> = {
  '978': 'EUR',
  '840': 'USD',
  '826': 'GBP',
  '756': 'CHF'
}

/** AEB "concepto común" codes → coarse category. */
const CONCEPT_CATEGORIES: Record<string, TransactionCategory> = {
  '01': 'other', // talones / reintegros
  '02': 'other', // abonarés / entregas
  '03': 'utilities', // recibos domiciliados
  '04': 'transfer', // giros y transferencias
  '05': 'other', // amortización préstamos
  '12': 'card', // tarjetas
  '15': 'social-security', // nómina / seguros sociales
  '17': 'bank-fees' // intereses y comisiones
}

/** AAMMDD → fecha ISO. Una fecha que no existe no se arregla ni se descarta: se rechaza el fichero. */
function leerFecha(s: string, campo: string, linea: number): string {
  // Statements are always recent history; two-digit years are 20xx.
  const fecha = `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)}`
  if (!esFecha(fecha)) {
    throw new Error(`Norma 43, línea ${linea}: la ${campo} «${s}» no existe. ${NADA_IMPORTADO}`)
  }
  return fecha
}

/** `parseInt` leería «0000000ABC6050» como 0: aquí solo valen cifras. */
function leerCifras(s: string, largo: number, campo: string, linea: number): number {
  if (s.length !== largo || !/^\d+$/.test(s)) {
    throw new Error(`Norma 43, línea ${linea}: ${campo} no válido («${s}»). ${NADA_IMPORTADO}`)
  }
  return Number(s)
}

function leerImporte(digits: string, debitCredit: string, campo: string, linea: number): number {
  const cents = leerCifras(digits, 14, campo, linea)
  if (debitCredit !== '1' && debitCredit !== '2') {
    throw new Error(
      `Norma 43, línea ${linea}: no se sabe si ${campo} suma o resta («${debitCredit}»). ${NADA_IMPORTADO}`
    )
  }
  return debitCredit === '1' && cents !== 0 ? -cents : cents // 1 = debe (debit), 2 = haber (credit)
}

function leerDivisa(codigo: string, linea: number): string {
  const divisa = CURRENCIES[codigo]
  if (!divisa) {
    throw new Error(`Norma 43, línea ${linea}: no conozco la divisa «${codigo}». ${NADA_IMPORTADO}`)
  }
  return divisa
}

/** El registro 33 dice cuántos movimientos hay y cuánto suman. Si no cuadra, falta algo. */
function comprobarCierre(s: Norma43Statement, line: string, linea: number): void {
  if (line.slice(2, 20) !== s.account.id.replace(/-/g, '')) {
    throw new Error(`Norma 43, línea ${linea}: el cierre es de otra cuenta. ${NADA_IMPORTADO}`)
  }
  const suma = (l: BankTransaction[]): number => l.reduce((a, t) => a + Math.abs(t.amountCents), 0)
  // Un movimiento de 0 € cuenta en uno de los dos lados, y su importe no dice en cuál.
  const debe = s.transactions.filter((t) => t.amountCents < 0)
  const haber = s.transactions.filter((t) => t.amountCents > 0)
  const nDebe = leerCifras(line.slice(20, 25), 5, 'número de cargos', linea)
  const totalDebe = leerCifras(line.slice(25, 39), 14, 'total de cargos', linea)
  const nHaber = leerCifras(line.slice(39, 44), 5, 'número de abonos', linea)
  const totalHaber = leerCifras(line.slice(44, 58), 14, 'total de abonos', linea)
  const cierre = leerImporte(line.slice(59, 73), line.slice(58, 59), 'el saldo final', linea)
  if (
    nDebe + nHaber !== s.transactions.length ||
    nDebe < debe.length ||
    nHaber < haber.length ||
    totalDebe !== suma(debe) ||
    totalHaber !== suma(haber) ||
    s.openingBalanceCents + totalHaber - totalDebe !== cierre
  ) {
    throw new Error(
      `Norma 43: el extracto no cuadra. El banco dice ${nDebe + nHaber} movimientos y en el fichero hay ` +
        `${s.transactions.length}, o sus sumas no dan el saldo final. Puede estar cortado: ` +
        `vuelve a descargarlo. ${NADA_IMPORTADO}`
    )
  }
  s.closingBalanceCents = cierre
}

const sinCierre = (): Error =>
  new Error(
    `Norma 43: falta el final del extracto (registros 33 y 88). Está cortado: vuelve a descargarlo. ${NADA_IMPORTADO}`
  )

export function parseNorma43(content: string): Norma43Statement[] {
  // \x1a: marca de fin de fichero que añaden algunos programas antiguos.
  const lines = content.split(/\r?\n/).map((l) => l.replace(/[\s\x1a]+$/, ''))
  if (!lines.some((l) => l.startsWith('11'))) {
    throw new Error('Not a Norma 43 file: no account header (record 11) found')
  }

  const statements: Norma43Statement[] = []
  let current: Norma43Statement | null = null
  /** Registros desde el principio del fichero o desde el último 88. */
  let registros = 0
  let terminado = false
  let lastTx: BankTransaction | null = null
  /** Two identical movements on the same day are two movements, not a duplicate. */
  const seen = new Map<string, number>()

  for (const [i, line] of lines.entries()) {
    if (line === '') continue
    const linea = i + 1
    registros++
    terminado = false
    const record = line.slice(0, 2)
    switch (record) {
      case '11': {
        if (current) throw sinCierre()
        const entity = line.slice(2, 6)
        const office = line.slice(6, 10)
        const account = line.slice(10, 20)
        const currency = leerDivisa(line.slice(47, 50), linea)
        const openingBalanceCents = leerImporte(line.slice(33, 47), line.slice(32, 33), 'el saldo inicial', linea)
        const periodo = (s: string): string | undefined =>
          /^[0 ]*$/.test(s) ? undefined : leerFecha(s, 'fecha del periodo', linea)
        const holder = line.slice(51, 77).trim()
        current = {
          account: {
            id: `${entity}-${office}-${account}`,
            bank: entity,
            name: holder || `${entity} ${account}`
          },
          openingBalanceCents,
          currency,
          desde: periodo(line.slice(20, 26)),
          hasta: periodo(line.slice(26, 32)),
          transactions: []
        }
        statements.push(current)
        lastTx = null
        break
      }
      case '22': {
        if (!current) {
          throw new Error(
            `Norma 43, línea ${linea}: hay un movimiento fuera de una cuenta. ${NADA_IMPORTADO}`
          )
        }
        const bookingDate = leerFecha(line.slice(10, 16), 'fecha de operación', linea)
        const valueDate = leerFecha(line.slice(16, 22), 'fecha valor', linea)
        const conceptCode = line.slice(22, 24)
        const amountCents = leerImporte(line.slice(28, 42), line.slice(27, 28), 'el importe', linea)
        const document = line.slice(42, 52).trim()
        const reference = `${line.slice(52, 64).trim()} ${line.slice(64, 80).trim()}`.trim()
        const hash = createHash('sha1')
          .update(
            `${current.account.id}|${bookingDate}|${valueDate}|${conceptCode}|${amountCents}|${document}|${reference}`
          )
          .digest('hex')
          .slice(0, 16)
        const repeats = seen.get(hash) ?? 0
        seen.set(hash, repeats + 1)
        const id = repeats === 0 ? hash : `${hash}-${repeats + 1}`
        lastTx = {
          id,
          accountId: current.account.id,
          bookingDate,
          valueDate,
          amountCents,
          currency: current.currency,
          description: reference || document,
          conceptCode,
          category: amountCents > 0 ? 'income' : (CONCEPT_CATEGORIES[conceptCode] ?? 'other')
        }
        current.transactions.push(lastTx)
        break
      }
      case '23': {
        if (!lastTx) break
        const text = line.slice(4).trim()
        if (text) {
          lastTx.description = lastTx.description ? `${lastTx.description} ${text}`.trim() : text
        }
        break
      }
      case '24':
        break // Equivalencia en otra divisa: no hace falta.
      case '33': {
        if (!current) {
          throw new Error(`Norma 43, línea ${linea}: hay un cierre sin cuenta. ${NADA_IMPORTADO}`)
        }
        comprobarCierre(current, line, linea)
        current = null
        lastTx = null
        break
      }
      case '88': {
        if (current) throw sinCierre()
        // Unos bancos cuentan este mismo registro y otros no.
        const total = leerCifras(line.slice(20, 26), 6, 'número de registros', linea)
        if (total !== registros && total !== registros - 1) {
          throw new Error(
            `Norma 43: el fichero dice tener ${total} registros y hay ${registros}. ` +
              `Puede estar cortado: vuelve a descargarlo. ${NADA_IMPORTADO}`
          )
        }
        registros = 0
        terminado = true
        break
      }
      default:
        throw new Error(
          `Norma 43, línea ${linea}: registro «${record}» desconocido. ${NADA_IMPORTADO}`
        )
    }
  }

  if (current || !terminado) throw sinCierre()
  return statements
}
