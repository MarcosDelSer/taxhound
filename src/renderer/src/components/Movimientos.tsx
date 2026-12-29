import { useState } from 'react'
import type {
  BankTransaction,
  ClasificacionFiscal,
  DateRange,
  DecisionRepetido,
  Invoice,
  TipoFiscal
} from '../../../core/model/types'
import { esFecha } from '../../../core/model/fechas'
import { descartado, porDecidir } from '../../../core/model/repetidos'
import { clasificar } from '../../../core/tax/clasificacion'

const euros = (cents: number, currency: string): string =>
  new Intl.NumberFormat('es-ES', { style: 'currency', currency }).format(cents / 100)

const TIPOS: Record<TipoFiscal, string> = {
  ingreso: 'Ingreso de la actividad',
  gasto: 'Gasto deducible',
  inversion: 'Bien de inversión (se amortiza)',
  ajeno: 'No cuenta (traspaso propio, personal, impuestos…)'
}

interface Props {
  transactions: BankTransaction[]
  invoices: Invoice[]
  range: DateRange
  busy: boolean
  onClasificar: (ids: string[], fiscal: ClasificacionFiscal | null) => void
  onDecidir: (ids: string[], decision: DecisionRepetido) => void
}

export function Movimientos({
  transactions,
  invoices,
  range,
  busy,
  onClasificar,
  onDecidir
}: Props): JSX.Element {
  const [soloPendientes, setSoloPendientes] = useState(true)
  const [elegidos, setElegidos] = useState<Set<string>>(new Set())
  const [tipo, setTipo] = useState<TipoFiscal>('ingreso')
  const [iva, setIva] = useState('')
  const [retencion, setRetencion] = useState('0')
  const [deducible, setDeducible] = useState('100')
  const [error, setError] = useState('')

  const facturas = new Map(invoices.map((i) => [i.id, i]))
  const textoDe = new Map(transactions.map((t) => [t.id, t.description]))
  const enPeriodo = transactions
    // Los de fecha imposible se enseñan siempre: no se sabe a qué periodo pertenecen.
    .filter(
      (t) => !esFecha(t.bookingDate) || (t.bookingDate >= range.from && t.bookingDate <= range.to)
    )
    .map((t) => ({
      t,
      sinFecha: !esFecha(t.bookingDate) && !descartado(t) && t.fiscal?.tipo !== 'ajeno',
      c: clasificar(t, t.matchedInvoiceId ? facturas.get(t.matchedInvoiceId) : undefined)
    }))
  const pendientes = enPeriodo.filter((x) => !x.c.ok || x.sinFecha)
  const visibles = soloPendientes ? pendientes : enPeriodo
  const ids = visibles.filter((x) => elegidos.has(x.t.id)).map((x) => x.t.id)

  const repetidosElegidos = visibles.filter((x) => porDecidir(x.t) && elegidos.has(x.t.id)).map((x) => x.t.id)
  const decidirElegidos = (decision: DecisionRepetido): void => {
    onDecidir(repetidosElegidos, decision)
    setElegidos(new Set())
  }

  const alternar = (id: string): void => {
    const s = new Set(elegidos)
    if (!s.delete(id)) s.add(id)
    setElegidos(s)
  }

  const aplicar = (): void => {
    setError('')
    const fiscal: ClasificacionFiscal = { tipo }
    if (tipo !== 'ajeno') {
      if (iva === '') return setError('Elige el IVA.')
      if (iva !== 'factura') fiscal.ivaPct = Number(iva)
      if (tipo === 'ingreso') fiscal.retencionPct = Number(retencion)
      if (tipo === 'gasto') {
        const pct = Number(deducible.replace(',', '.'))
        if (deducible.trim() === '' || !(pct >= 0 && pct <= 100)) {
          return setError('El porcentaje deducible va de 0 a 100.')
        }
        if (pct < 100 && iva !== '0') {
          return setError('Con deducción parcial, elige «Sin IVA»: el reparto del IVA no se calcula.')
        }
        fiscal.deduciblePct = pct
      }
    }
    onClasificar(ids, fiscal)
    setElegidos(new Set())
  }

  return (
    <div className="panel">
      <div className="row spread">
        <h2>Movimientos: {pendientes.length} por revisar</h2>
        <label>
          <input
            type="checkbox"
            checked={soloPendientes}
            onChange={(e) => setSoloPendientes(e.target.checked)}
          />{' '}
          Solo los que faltan
        </label>
      </div>
      <p className="hint">
        Un movimiento no suma hasta que dices qué es. Marca varios a la vez si son iguales. Los pagos
        de IRPF e IVA no son gasto: van en «No cuenta».
      </p>

      <div className="row">
        <select
          aria-label="Qué es"
          value={tipo}
          onChange={(e) => {
            setTipo(e.target.value as TipoFiscal)
            setIva('')
          }}
        >
          {(Object.keys(TIPOS) as TipoFiscal[]).map((k) => (
            <option key={k} value={k}>
              {TIPOS[k]}
            </option>
          ))}
        </select>
        {tipo !== 'ajeno' && (
          <select aria-label="IVA" value={iva} onChange={(e) => setIva(e.target.value)}>
            <option value="">{tipo === 'ingreso' ? 'IVA cobrado…' : 'IVA que deduces…'}</option>
            <option value="21">21 %</option>
            <option value="10">10 %</option>
            <option value="4">4 %</option>
            <option value="0">{tipo === 'ingreso' ? 'Sin IVA' : 'Sin IVA o no deducible'}</option>
            <option value="factura">El de la factura casada</option>
          </select>
        )}
        {tipo === 'ingreso' && (
          <select
            aria-label="Retención"
            value={retencion}
            disabled={iva === 'factura'}
            onChange={(e) => setRetencion(e.target.value)}
          >
            <option value="0">Sin retención</option>
            <option value="15">Retención 15 %</option>
            <option value="7">Retención 7 %</option>
          </select>
        )}
        {tipo === 'gasto' && (
          <label>
            Deducible{' '}
            <input
              aria-label="Porcentaje deducible"
              size={4}
              value={deducible}
              onChange={(e) => setDeducible(e.target.value)}
            />{' '}
            %
          </label>
        )}
        <button className="primary" disabled={busy || ids.length === 0} onClick={aplicar}>
          Aplicar a {ids.length}
        </button>
        <button
          disabled={busy || ids.length === 0}
          onClick={() => {
            onClasificar(ids, null)
            setElegidos(new Set())
          }}
        >
          Quitar clasificación
        </button>
      </div>
      {repetidosElegidos.length > 0 && (
        <div className="row">
          <span>Posibles repetidos elegidos: {repetidosElegidos.length}</span>
          <button disabled={busy} onClick={() => decidirElegidos('mismo')}>
            Son los mismos
          </button>
          <button disabled={busy} onClick={() => decidirElegidos('distinto')}>
            Son distintos
          </button>
        </div>
      )}
      {error && <p className="error">⚠ {error}</p>}

      <div className="lista">
        <table>
          <tbody>
            {visibles.map(({ t, c, sinFecha }) => (
              <tr key={t.id}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Elegir ${t.description}`}
                    checked={elegidos.has(t.id)}
                    onChange={() => alternar(t.id)}
                  />
                </td>
                <td>{t.bookingDate}</td>
                <td>{t.description}</td>
                <td className={`num ${t.amountCents < 0 ? 'neg' : 'pos'}`}>
                  {euros(t.amountCents, t.currency)}
                </td>
                <td className="hint">
                  {sinFecha
                    ? 'La fecha no existe'
                    : descartado(t)
                      ? 'Repetido: no cuenta'
                      : c.ok
                        ? t.fiscal
                          ? TIPOS[t.fiscal.tipo]
                          : 'Factura emitida'
                        : c.motivo}
                  {t.repetido && (
                    <div className="row">
                      {porDecidir(t) && (
                        <span>
                          Ya estaba: {t.repetido.de.map((id) => `«${textoDe.get(id) ?? id}»`).join(', ')}
                        </span>
                      )}
                      {t.repetido.decision !== 'mismo' && (
                        <button disabled={busy} onClick={() => onDecidir([t.id], 'mismo')}>
                          Es el mismo
                        </button>
                      )}
                      {t.repetido.decision !== 'distinto' && (
                        <button disabled={busy} onClick={() => onDecidir([t.id], 'distinto')}>
                          Son dos distintos
                        </button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {visibles.length === 0 && <p className="hint">Nada que enseñar en este periodo.</p>}
      </div>
    </div>
  )
}
