import type { TaxSummary } from '../../../core/tax/types'
import { ivaNeto } from '../../../core/report/format'

function euros(cents: number): string {
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(cents / 100)
}

export function Summary({ summary }: { summary: TaxSummary | null }): JSX.Element {
  if (!summary) return <></>
  const avisos = summary.avisos.map((a) => (
    <p className="error" key={a}>
      ⚠ {a}
    </p>
  ))
  if (summary.transactionCount === 0) {
    return (
      <div className="panel">
        <h2>Tax summary</h2>
        {avisos}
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
      {avisos}
      <table>
        <thead>
          <tr>
            <th>Quarter</th>
            <th className="num">Income base</th>
            <th className="num">IVA repercutido</th>
            <th className="num">Expense base</th>
            <th className="num">IVA soportado</th>
            <th className="num">IRPF withheld</th>
            <th className="num">IVA neto (orientativo)</th>
            <th className="num">Por revisar</th>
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
              <td className="num">{ivaNeto(q.vatReturnCents)}</td>
              <td className="num">
                {q.pendingCount > 0 ? `${q.pendingCount} · ${euros(q.pendingCents)}` : '0'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">
        Solo suman los movimientos clasificados. Mientras quede alguno por revisar no hay IVA neto. El IVA neto no es el modelo 303: no mira devengo,
        prorrata ni operaciones exteriores.
      </p>
      {summary.expensesByCategory.length > 0 && (
        <>
          <h2 style={{ marginTop: 16 }}>Outflows by category</h2>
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
