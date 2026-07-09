import type { TaxSummary } from '../../../core/tax/types'

function euros(cents: number): string {
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(cents / 100)
}

export function Summary({ summary }: { summary: TaxSummary | null }): JSX.Element {
  if (!summary || summary.transactionCount === 0) {
    return (
      <div className="panel">
        <h2>Tax summary</h2>
        <p className="hint">
          No movements in the selected period yet — sync your bank or import a Norma 43 file.
        </p>
      </div>
    )
  }

  return (
    <div className="panel">
      <div className="row spread">
        <h2>Tax summary — España, autónomo</h2>
        <span className="hint">
          {summary.transactionCount} movements · {summary.matchedCount} matched to invoices
          {summary.unreconciledInvoiceIds.length > 0 &&
            ` · ${summary.unreconciledInvoiceIds.length} invoices unreconciled`}
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <th>Quarter</th>
            <th className="num">Income base</th>
            <th className="num">IVA repercutido</th>
            <th className="num">Expense base</th>
            <th className="num">IVA soportado</th>
            <th className="num">IRPF withheld</th>
            <th className="num">IVA (Modelo 303)</th>
            <th className="num">IRPF est. (Modelo 130)</th>
          </tr>
        </thead>
        <tbody>
          {[...summary.quarters, summary.totals].map((q) => (
            <tr key={q.quarter} className={q.quarter === 'TOTAL' ? 'total' : ''}>
              <td>{q.quarter}</td>
              <td className="num pos">{euros(q.incomeBaseCents)}</td>
              <td className="num">{euros(q.vatChargedCents)}</td>
              <td className="num neg">{euros(q.expenseBaseCents)}</td>
              <td className="num">{euros(q.vatPaidCents)}</td>
              <td className="num">{euros(q.withholdingCents)}</td>
              <td className="num">{euros(q.vatReturnCents)}</td>
              <td className="num">{euros(q.estimatedIncomeTaxCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {summary.expensesByCategory.length > 0 && (
        <>
          <h2 style={{ marginTop: 16 }}>Expenses by category</h2>
          <table>
            <tbody>
              {summary.expensesByCategory.map((c) => (
                <tr key={c.category}>
                  <td>{c.category}</td>
                  <td className="num">{euros(c.totalCents)}</td>
                  <td className="num hint">{c.count} movs</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}
