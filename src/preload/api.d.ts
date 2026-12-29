import type {
  BankTransaction,
  ClasificacionFiscal,
  DateRange,
  DecisionRepetido,
  Invoice,
  ProviderConfig,
  ReportFormat,
  SyncResult
} from '../core/model/types'
import type { PerfilFiscal } from '../core/tax/modelo130'
import type { TaxSummary } from '../core/tax/types'

declare global {
  interface Window {
    taxhound: {
      listProviders(): Promise<ProviderConfig[]>
      saveProviders(providers: ProviderConfig[]): Promise<ProviderConfig[]>
      connectProvider(id: string): Promise<boolean>
      syncProvider(id: string, range: DateRange): Promise<SyncResult>
      importBankFile(
        range?: DateRange
      ): Promise<{ leidos: number; nuevos: number; avisos: string[] } | null>
      getData(): Promise<{ invoices: Invoice[]; transactions: BankTransaction[] }>
      reconcile(): Promise<{ matched: number; transactions: BankTransaction[] }>
      clasificar(ids: string[], fiscal: ClasificacionFiscal | null): Promise<BankTransaction[]>
      decidirRepetido(ids: string[], decision: DecisionRepetido | null): Promise<BankTransaction[]>
      listPerfiles(): Promise<PerfilFiscal[]>
      savePerfil(perfil: PerfilFiscal): Promise<PerfilFiscal[]>
      getSummary(range: DateRange): Promise<TaxSummary>
      generateReport(range: DateRange, format: ReportFormat): Promise<string | null>
      onStatus(cb: (message: string) => void): () => void
    }
  }
}

export {}
