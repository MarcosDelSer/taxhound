import { useEffect, useState } from 'react'
import type {
  DatosTrimestre,
  PerfilFiscal,
  Presentado,
  Resultado130,
  Trimestre
} from '../../../core/tax/modelo130'
import { EJERCICIOS_130 } from '../../../core/tax/modelo130'
import { aCentimos, aTexto } from '../../../core/tax/importes'
import { AVISO, FILAS_130, lectura130, titulo130 } from '../../../core/report/modelo130'

const euros = (cents: number): string =>
  new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(cents / 100)

interface FormTrimestre {
  completo: boolean
  amortizacion: string
  presentado: '' | 'igual' | 'congelado' | 'sin-actividad' | 'otros'
  c07: string
  c15: string
  c19: string
  /** Lo que ya se guardó como presentado. Se conserva tal cual. */
  guardado?: Presentado
}
interface Form {
  modalidad: '' | NonNullable<PerfilFiscal['modalidad']>
  cobrosYPagos: boolean
  casoGeneral: boolean
  anterior: string
  cifraNegocios: '' | NonNullable<PerfilFiscal['cifraNegocios']>
  t: Record<Trimestre, FormTrimestre>
}

const TRIMESTRES: Trimestre[] = [1, 2, 3, 4]

function aForm(p?: PerfilFiscal): Form {
  const trimestre = (q: Trimestre): FormTrimestre => {
    const d = p?.trimestres?.[q]
    const guardado = typeof d?.presentado === 'object' ? d.presentado : undefined
    const congelado = guardado?.congelado ? guardado : undefined
    const otros = congelado ? undefined : guardado
    return {
      completo: d?.completo ?? false,
      amortizacion: aTexto(d?.amortizacionAcumuladaCents),
      presentado: congelado
        ? 'congelado'
        : otros
          ? 'otros'
          : d?.presentado === 'sin-actividad'
            ? 'sin-actividad'
            : '',
      guardado: congelado,
      c07: aTexto(otros?.casilla07Cents),
      c15: aTexto(otros?.casilla15Cents),
      c19: aTexto(otros?.casilla19Cents)
    }
  }
  return {
    modalidad: p?.modalidad ?? '',
    cobrosYPagos: p?.cobrosYPagos ?? false,
    casoGeneral: p?.casoGeneral ?? false,
    anterior: aTexto(p?.rendimientoAnteriorCents),
    cifraNegocios: p?.cifraNegocios ?? '',
    t: { 1: trimestre(1), 2: trimestre(2), 3: trimestre(3), 4: trimestre(4) }
  }
}

/** Lanza un error con el campo concreto si un importe no se entiende. */
function aPerfil(ejercicio: number, f: Form): PerfilFiscal {
  const importe = (texto: string, campo: string): number => {
    const c = aCentimos(texto)
    if (c === undefined) throw new Error(`No entiendo el importe de «${campo}». Ejemplo: 1234,56`)
    return c
  }
  const trimestres: Partial<Record<Trimestre, DatosTrimestre>> = {}
  for (const q of TRIMESTRES) {
    const t = f.t[q]
    trimestres[q] = {
      completo: t.completo,
      amortizacionAcumuladaCents: t.amortizacion.trim()
        ? importe(t.amortizacion, `amortización ${q}T`)
        : undefined,
      presentado:
        t.presentado === 'otros'
          ? {
              casilla07Cents: importe(t.c07, `casilla 07 del ${q}T`),
              casilla15Cents: importe(t.c15, `casilla 15 del ${q}T`),
              casilla19Cents: importe(t.c19, `casilla 19 del ${q}T`)
            }
          : t.presentado === 'congelado'
            ? t.guardado
            : t.presentado || undefined
    }
  }
  return {
    ejercicio,
    modalidad: f.modalidad || undefined,
    cobrosYPagos: f.cobrosYPagos,
    casoGeneral: f.casoGeneral,
    rendimientoAnteriorCents: f.anterior.trim()
      ? importe(f.anterior, 'rendimiento del año anterior')
      : undefined,
    cifraNegocios: f.cifraNegocios || undefined,
    trimestres
  }
}

interface Props {
  resultados: Resultado130[]
  perfiles: PerfilFiscal[]
  ejercicioInicial: number
  busy: boolean
  onGuardar: (perfil: PerfilFiscal) => void
}

export function Irpf({
  resultados,
  perfiles,
  ejercicioInicial,
  busy,
  onGuardar
}: Props): JSX.Element {
  const [ejercicio, setEjercicio] = useState(
    EJERCICIOS_130.includes(ejercicioInicial) ? ejercicioInicial : Math.max(...EJERCICIOS_130)
  )
  const [f, setF] = useState<Form>(aForm())
  const [error, setError] = useState('')

  useEffect(() => {
    setF(aForm(perfiles.find((p) => p.ejercicio === ejercicio)))
    setError('')
  }, [ejercicio, perfiles])

  const setT = (q: Trimestre, cambio: Partial<FormTrimestre>): void =>
    setF({ ...f, t: { ...f.t, [q]: { ...f.t[q], ...cambio } } })

  const guardar = (): void => {
    setError('')
    try {
      onGuardar(aPerfil(ejercicio, f))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="panel">
      <h2>IRPF: pago fraccionado (modelo 130)</h2>
      <p className="aviso">{AVISO}</p>

      <details>
        <summary>Tus datos fiscales</summary>
        <div className="campos">
          <label>
            Año{' '}
            <select value={ejercicio} onChange={(e) => setEjercicio(Number(e.target.value))}>
              {EJERCICIOS_130.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
          <label>
            Estimación directa{' '}
            <select
              value={f.modalidad}
              onChange={(e) => setF({ ...f, modalidad: e.target.value as Form['modalidad'] })}
            >
              <option value="">Elige…</option>
              <option value="simplificada">Simplificada</option>
              <option value="simplificada-sin-5">
                Simplificada, con la reducción del art. 32.2 de la Ley (cliente único y similares)
              </option>
              <option value="normal">Normal</option>
            </select>
          </label>
          <label>
            Rendimiento neto de actividades del año anterior (0 si no hubo){' '}
            <input
              size={10}
              value={f.anterior}
              onChange={(e) => setF({ ...f, anterior: e.target.value })}
            />{' '}
            €
          </label>
          {ejercicio >= 2027 && (
            <label>
              Cifra de negocios de {ejercicio - 2}{' '}
              <select
                value={f.cifraNegocios}
                onChange={(e) =>
                  setF({ ...f, cifraNegocios: e.target.value as Form['cifraNegocios'] })
                }
              >
                <option value="">Elige…</option>
                <option value="menos-del-limite">
                  Menos de 250.000 € al año, o sin actividad ese año
                </option>
                <option value="limite-o-mas">250.000 € o más</option>
                <option value="tipo-medio">He optado por el tipo medio de gravamen</option>
              </select>
            </label>
          )}
          <label>
            <input
              type="checkbox"
              checked={f.cobrosYPagos}
              onChange={(e) => setF({ ...f, cobrosYPagos: e.target.checked })}
            />{' '}
            Uso el criterio de cobros y pagos en el IRPF.
          </label>
          <label>
            <input
              type="checkbox"
              checked={f.casoGeneral}
              onChange={(e) => setF({ ...f, casoGeneral: e.target.checked })}
            />{' '}
            Estoy obligado a presentar el 130 y no tengo ninguno de estos casos: módulos; actividad
            agrícola, ganadera, forestal o pesquera; Ceuta, Melilla, La Palma, País Vasco o Navarra;
            deducción por vivienda; rendimientos irregulares; declaración complementaria. Si te
            retuvieron en el 70 % o más de tus ingresos profesionales del año pasado, puede que no
            estés obligado: míralo antes.
          </label>
        </div>

        <table>
          <thead>
            <tr>
              <th>Trimestre</th>
              <th>Están todos los movimientos</th>
              <th>Amortización desde el 1 de enero</th>
              <th>Qué presentaste</th>
            </tr>
          </thead>
          <tbody>
            {TRIMESTRES.map((q) => (
              <tr key={q}>
                <td>{q}T</td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`${q}T completo`}
                    checked={f.t[q].completo}
                    onChange={(e) => setT(q, { completo: e.target.checked })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Amortización ${q}T`}
                    size={10}
                    value={f.t[q].amortizacion}
                    onChange={(e) => setT(q, { amortizacion: e.target.value })}
                  />{' '}
                  €
                </td>
                <td>
                    <>
                      <select
                        aria-label={`Presentado ${q}T`}
                        value={f.t[q].presentado}
                        onChange={(e) =>
                          setT(q, { presentado: e.target.value as FormTrimestre['presentado'] })
                        }
                      >
                        <option value="">Sin indicar</option>
                        {f.t[q].guardado?.congelado && (
                          <option value="congelado">
                            Guardado el {f.t[q].guardado!.congelado!.fecha}:{' '}
                            {euros(f.t[q].guardado!.casilla19Cents)}
                          </option>
                        )}
                        <option value="igual">Lo mismo que sale hoy aquí</option>
                        <option value="otros">Otros importes</option>
                        {q < 4 && <option value="sin-actividad">Aún no tenía actividad</option>}
                      </select>
                      {f.t[q].presentado === 'otros' &&
                        (['c07', 'c15', 'c19'] as const).map((k) => (
                          <label key={k}>
                            {' '}
                            {k.slice(1)}{' '}
                            <input
                              size={8}
                              value={f.t[q][k]}
                              onChange={(e) => setT(q, { [k]: e.target.value })}
                            />
                          </label>
                        ))}
                    </>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">
          «Lo mismo que sale hoy aquí» guarda esas casillas al pulsar Guardar. Después no cambian, aunque
          añadas movimientos.
        </p>
        <button className="primary" disabled={busy} onClick={guardar}>
          Guardar
        </button>
        {error && <p className="error">⚠ {error}</p>}
      </details>

      {resultados.map((r) => (
        <div key={titulo130(r)} className="trimestre">
          <h3>
            {titulo130(r)}: {lectura130(r)}
            {r.casillas && ` · ${euros(r.casillas.c19)}`}
          </h3>
          {r.avisos?.map((a) => (
            <p className="error" key={a}>
              ⚠ {a}
            </p>
          ))}
          {r.casillas ? (
            <details>
              <summary>Ver las casillas</summary>
              <table>
                <tbody>
                  {FILAS_130.map((fila) => (
                    <tr key={fila.clave}>
                      <td>{fila.texto}</td>
                      <td className="num">{euros(r.casillas![fila.clave])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="hint">
                {r.normas?.map((n) => (
                  <span key={n.texto}>
                    <a href={n.url} target="_blank" rel="noreferrer">
                      {n.texto}
                    </a>
                    {'. '}
                  </span>
                ))}
              </p>
            </details>
          ) : (
            <ul>
              {r.motivos.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  )
}
