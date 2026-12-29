import { promises as fs } from 'fs'
import path from 'path'
import type { BankTransaction, ClasificacionFiscal, Invoice, ProviderConfig } from './types'
import type { PerfilFiscal } from '../tax/modelo130'

/**
 * Minimal JSON file store. Everything lives under a single data directory
 * (Electron's userData in the app, a temp dir in tests). No external DB —
 * the whole point is that your financial data never leaves your machine.
 */
export class Store {
  constructor(private readonly dataDir: string) {}

  private file(name: string): string {
    return path.join(this.dataDir, `${name}.json`)
  }

  private async read<T>(name: string, fallback: T): Promise<T> {
    try {
      const raw = await fs.readFile(this.file(name), 'utf8')
      return JSON.parse(raw) as T
    } catch {
      return fallback
    }
  }

  private async write(name: string, value: unknown): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true })
    const tmp = this.file(name) + '.tmp'
    await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8')
    await fs.rename(tmp, this.file(name))
  }

  getProviders(): Promise<ProviderConfig[]> {
    return this.read<ProviderConfig[]>('providers', [])
  }

  async saveProviders(providers: ProviderConfig[]): Promise<void> {
    await this.write('providers', providers)
  }

  getInvoices(): Promise<Invoice[]> {
    return this.read<Invoice[]>('invoices', [])
  }

  /** Upsert by id so re-syncing a period never duplicates. */
  async mergeInvoices(incoming: Invoice[]): Promise<Invoice[]> {
    const existing = await this.getInvoices()
    const byId = new Map(existing.map((i) => [i.id, i]))
    for (const inv of incoming) byId.set(inv.id, inv)
    const all = [...byId.values()].sort((a, b) => a.issueDate.localeCompare(b.issueDate))
    await this.write('invoices', all)
    return all
  }

  getTransactions(): Promise<BankTransaction[]> {
    return this.read<BankTransaction[]>('transactions', [])
  }

  async mergeTransactions(incoming: BankTransaction[]): Promise<BankTransaction[]> {
    const existing = await this.getTransactions()
    const byId = new Map(existing.map((t) => [t.id, t]))
    for (const tx of incoming) {
      const prev = byId.get(tx.id)
      // Keep reconciliation results across re-syncs.
      byId.set(
        tx.id,
        prev
          ? {
              ...tx,
              matchedInvoiceId: prev.matchedInvoiceId,
              category: prev.category ?? tx.category,
              fiscal: prev.fiscal
            }
          : tx
      )
    }
    const all = [...byId.values()].sort((a, b) => a.bookingDate.localeCompare(b.bookingDate))
    await this.write('transactions', all)
    return all
  }

  async saveTransactions(all: BankTransaction[]): Promise<void> {
    await this.write('transactions', all)
  }

  /** `null` borra la clasificación y devuelve el movimiento a «por revisar». */
  async clasificar(ids: string[], fiscal: ClasificacionFiscal | null): Promise<BankTransaction[]> {
    const elegidos = new Set(ids)
    const all = (await this.getTransactions()).map((t) =>
      elegidos.has(t.id) ? { ...t, fiscal: fiscal ?? undefined } : t
    )
    await this.write('transactions', all)
    return all
  }

  getPerfiles(): Promise<PerfilFiscal[]> {
    return this.read<PerfilFiscal[]>('perfiles-fiscales', [])
  }

  async guardarPerfil(perfil: PerfilFiscal): Promise<PerfilFiscal[]> {
    const otros = (await this.getPerfiles()).filter((p) => p.ejercicio !== perfil.ejercicio)
    const all = [...otros, perfil].sort((a, b) => a.ejercicio - b.ejercicio)
    await this.write('perfiles-fiscales', all)
    return all
  }
}
