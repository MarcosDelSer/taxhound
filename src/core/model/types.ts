/** Core domain types shared by main process, engine and (via preload) the renderer. */

export interface Money {
  /** Amount in cents to avoid floating point drift. Negative = outflow. */
  cents: number
  currency: string
}

export interface Invoice {
  id: string
  providerId: string
  providerName: string
  issueDate: string // ISO yyyy-mm-dd
  totalCents: number
  currency: string
  /** Taxable base in cents, if known (totalCents = base + vat - irpf withholding). */
  baseCents?: number
  vatRate?: number // e.g. 21
  vatCents?: number
  irpfRate?: number // Spanish retención, e.g. 15
  irpfCents?: number
  direction: 'received' | 'issued'
  description?: string
  /** Absolute path of the downloaded file (PDF), inside the app data dir. */
  filePath?: string
  sourceUrl?: string
}

export interface BankTransaction {
  id: string
  accountId: string
  bookingDate: string // ISO yyyy-mm-dd
  valueDate: string
  amountCents: number // negative = expense, positive = income
  currency: string
  description: string
  /** Norma 43 "concepto común" code when available (01 talón, 03 recibo, 04 transferencia, 12 tarjeta…). */
  conceptCode?: string
  balanceCents?: number
  /** Filled by the reconciler when matched to an invoice. */
  matchedInvoiceId?: string
  category?: TransactionCategory
  /** Lo que la persona dice que es este movimiento a efectos fiscales. Sin esto (ni factura emitida casada) no suma. */
  fiscal?: ClasificacionFiscal
  /**
   * Lo que el extracto enseñaba de ese día (saldo al empezar e importes). Sirve para saber si otro extracto
   * trae este mismo movimiento o uno igual.
   */
  dia?: string
  /** Solo al leer un fichero: en cuál de sus extractos viene. No se guarda. */
  extracto?: number
  /** Coincide con otro ya guardado de otro extracto. Mientras la persona no decida, no hay cifra. */
  repetido?: PosibleRepetido
}

export type DecisionRepetido = 'mismo' | 'distinto'

export interface PosibleRepetido {
  /** Movimientos que ya estaban, con la misma cuenta, divisa, fecha e importe. */
  de: string[]
  /** `mismo`: es el mismo, y no cuenta (pero no se borra). `distinto`: son dos. Sin valor: por decidir. */
  decision?: DecisionRepetido
}

/**
 * - `ingreso`: cobro de la actividad (con importe negativo, devolución a un cliente).
 * - `gasto`: gasto deducible de la actividad (con importe positivo, devolución de un proveedor).
 * - `inversion`: bien de inversión. En IRPF se deduce por amortización, no por el pago.
 * - `ajeno`: no cuenta (traspaso propio, gasto personal, pago de impuestos, préstamo…).
 */
export type TipoFiscal = 'ingreso' | 'gasto' | 'inversion' | 'ajeno'

export interface ClasificacionFiscal {
  tipo: TipoFiscal
  /** % de IVA incluido (en gastos: IVA que se deduce; 0 = nada deducible). Sin valor: el de la factura casada. */
  ivaPct?: number
  /** % de retención de IRPF que aplicó el cliente. Solo en ingresos. */
  retencionPct?: number
  /** % del gasto que es deducible en IRPF (p. ej. suministros de la vivienda). Por defecto, 100. */
  deduciblePct?: number
}

export type TransactionCategory =
  | 'income'
  | 'supplier'
  | 'utilities'
  | 'telecom'
  | 'rent'
  | 'insurance'
  | 'taxes'
  | 'social-security'
  | 'bank-fees'
  | 'salary'
  | 'transfer'
  | 'card'
  | 'other'

export interface BankAccount {
  id: string
  bank: string
  iban?: string
  name: string
}

export interface ProviderConfig {
  id: string
  name: string
  kind: 'provider' | 'bank'
  connector: string // registered connector key, e.g. 'santander', 'generic'
  /** Extra connector-specific settings (selectors for the generic connector, etc.). */
  settings?: Record<string, unknown>
  enabled: boolean
}

export interface DateRange {
  from: string // ISO yyyy-mm-dd inclusive
  to: string // ISO yyyy-mm-dd inclusive
}

export type ReportFormat = 'pdf' | 'csv' | 'xlsx'

export interface SyncResult {
  providerId: string
  ok: boolean
  invoices?: Invoice[]
  transactions?: BankTransaction[]
  /** Lo que la persona debe saber aunque haya ido bien. */
  avisos?: string[]
  error?: string
}
