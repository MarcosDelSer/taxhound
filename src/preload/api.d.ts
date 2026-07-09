import type {
  BankTransaction,
  DateRange,
  Invoice,
  ProviderConfig,
  ReportFormat,
  SyncResult
} from '../core/model/types'
import type { TaxSummary } from '../core/tax/types'

declare global {
  interface Window {
    taxhound: {
      listProviders(): Promise<ProviderConfig[]>
      saveProviders(providers: ProviderConfig[]): Promise<ProviderConfig[]>
      connectProvider(id: string): Promise<boolean>
      syncProvider(id: string, range: DateRange): Promise<SyncResult>
      importBankFile(range?: DateRange): Promise<BankTransaction[] | null>
      getData(): Promise<{ invoices: Invoice[]; transactions: BankTransaction[] }>
      reconcile(): Promise<{ matched: number; transactions: BankTransaction[] }>
      getSummary(range: DateRange): Promise<TaxSummary>
      generateReport(range: DateRange, format: ReportFormat): Promise<string | null>
      onStatus(cb: (message: string) => void): () => void
    }
  }
}

export {}
