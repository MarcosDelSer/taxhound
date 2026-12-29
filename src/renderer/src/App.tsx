import { useCallback, useEffect, useState } from 'react'
import type {
  BankTransaction,
  DateRange,
  Invoice,
  ProviderConfig,
  ReportFormat
} from '../../core/model/types'
import type { PerfilFiscal } from '../../core/tax/modelo130'
import type { TaxSummary } from '../../core/tax/types'
import { localToday } from '../../core/tax/engine'
import { Irpf } from './components/Irpf'
import { Movimientos } from './components/Movimientos'
import { Providers } from './components/Providers'
import { Summary } from './components/Summary'

function defaultRange(): DateRange {
  const now = new Date()
  return {
    from: `${now.getFullYear()}-01-01`,
    to: localToday(now)
  }
}

/** Electron antepone «Error invoking remote method…» a los errores del proceso principal. */
const mensaje = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).replace(
    /^Error invoking remote method '[^']*': (\w+: )?/,
    ''
  )

export default function App(): JSX.Element {
  const [providers, setProviders] = useState<ProviderConfig[]>([])
  const [range, setRange] = useState<DateRange>(defaultRange())
  const [summary, setSummary] = useState<TaxSummary | null>(null)
  const [data, setData] = useState<{ invoices: Invoice[]; transactions: BankTransaction[] }>({
    invoices: [],
    transactions: []
  })
  const [perfiles, setPerfiles] = useState<PerfilFiscal[]>([])
  const [format, setFormat] = useState<ReportFormat>('pdf')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [avisos, setAvisos] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const refreshSummary = useCallback(async (r: DateRange) => {
    try {
      const s = await window.taxhound.getSummary(r)
      setData(await window.taxhound.getData())
      setSummary(s)
    } catch (err) {
      // Si no se pueden leer los datos, ninguna cifra anterior sigue a la vista.
      setSummary(null)
      setData({ invoices: [], transactions: [] })
      throw err
    }
  }, [])

  const refrescar = useCallback(
    async (r: DateRange) => {
      setError('')
      await refreshSummary(r).catch((err) => setError(mensaje(err)))
    },
    [refreshSummary]
  )

  useEffect(() => {
    const fallo = (err: unknown): void => setError(mensaje(err))
    void refrescar(range).then(() => {
      window.taxhound.listProviders().then(setProviders).catch(fallo)
      window.taxhound.listPerfiles().then(setPerfiles).catch(fallo)
    })
    return window.taxhound.onStatus(setStatus)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Si `fn` devuelve un texto, se enseña al acabar. */
  const run = useCallback(
    async (label: string, fn: () => Promise<unknown>) => {
      setBusy(true)
      setError('')
      setAvisos([])
      setStatus(label)
      try {
        const final = await fn()
        await refreshSummary(range)
        setStatus(typeof final === 'string' ? final : `${label} — done`)
      } catch (err) {
        setError(mensaje(err))
        setStatus('')
        // Lo que se ve debe ser lo que hay guardado; si no se puede leer, no se ve ninguna cifra.
        await refreshSummary(range).catch(() => undefined)
      } finally {
        setBusy(false)
      }
    },
    [range, refreshSummary]
  )

  return (
    <div className="app">
      <div className="row spread">
        <h1>
          🐾 TaxHound
          <small>your invoices + bank movements → tax summary, all on your machine</small>
        </h1>
      </div>

      <Providers
        providers={providers}
        busy={busy}
        onChange={(next) =>
          run('Guardar cuentas', async () =>
            setProviders(await window.taxhound.saveProviders(next))
          )
        }
        onConnect={(id) => run(`Connecting ${id}`, () => window.taxhound.connectProvider(id))}
        onSync={(id) =>
          run(`Syncing ${id}`, async () => {
            const result = await window.taxhound.syncProvider(id, range)
            if (!result.ok) throw new Error(result.error)
            setAvisos(result.avisos ?? [])
          })
        }
      />

      <div className="panel">
        <h2>Period & data</h2>
        <div className="row">
          <label>
            From{' '}
            <input
              type="date"
              value={range.from}
              onChange={(e) => setRange({ ...range, from: e.target.value })}
            />
          </label>
          <label>
            To{' '}
            <input
              type="date"
              value={range.to}
              onChange={(e) => setRange({ ...range, to: e.target.value })}
            />
          </label>
          <button disabled={busy} onClick={() => void refrescar(range)}>
            Refresh
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run('Importing statement', async () => {
                const r = await window.taxhound.importBankFile(range)
                if (!r) return 'Importación cancelada'
                setAvisos(r.avisos)
                return `Extracto leído: ${r.leidos} movimientos, ${r.nuevos} nuevos y ${r.leidos - r.nuevos} que ya estaban.`
              })
            }
          >
            Import Norma 43 file…
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run('Reconciling invoices with movements', () => window.taxhound.reconcile())
            }
          >
            Reconcile
          </button>
        </div>
        <p className="hint">
          If automatic download fails (bank redesign, expired session), export the movements
          manually from your web banking as “Norma 43” and import the file here — everything else
          keeps working.
        </p>
      </div>

      <div className="status" role="status">
        {status}
        {avisos.map((a) => (
          <div className="aviso" key={a}>
            ⚠ {a}
          </div>
        ))}
        {error && <div className="error">⚠ {error}</div>}
      </div>

      {summary && (
        <>
          <Movimientos
            transactions={data.transactions}
            invoices={data.invoices}
            range={summary.range}
            busy={busy}
            onClasificar={(ids, fiscal) =>
              void run('Clasificar', () => window.taxhound.clasificar(ids, fiscal))
            }
            onDecidir={(ids, decision) =>
              void run('Decidir repetido', () => window.taxhound.decidirRepetido(ids, decision))
            }
          />

          <Summary summary={summary} />

          <Irpf
            resultados={summary.modelo130}
            perfiles={perfiles}
            ejercicioInicial={Number(range.to.slice(0, 4))}
            busy={busy}
            onGuardar={(perfil) =>
              void run('Guardar datos fiscales', async () =>
                setPerfiles(await window.taxhound.savePerfil(perfil))
              )
            }
          />
        </>
      )}

      <div className="panel">
        <h2>Generate report</h2>
        <div className="row">
          <select value={format} onChange={(e) => setFormat(e.target.value as ReportFormat)}>
            <option value="pdf">PDF</option>
            <option value="csv">CSV</option>
            <option value="xlsx">Excel (xlsx)</option>
          </select>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              run(`Generating ${format.toUpperCase()} report`, async () => {
                const out = await window.taxhound.generateReport(range, format)
                return out ? `Report saved: ${out}` : 'Informe cancelado'
              })
            }
          >
            Generate
          </button>
        </div>
      </div>
    </div>
  )
}
