import { useState } from 'react'
import type { ProviderConfig } from '../../../core/model/types'

interface Props {
  providers: ProviderConfig[]
  busy: boolean
  onChange: (next: ProviderConfig[]) => Promise<void> | void
  onConnect: (id: string) => void
  onSync: (id: string) => void
}

export function Providers({ providers, busy, onChange, onConnect, onSync }: Props): JSX.Element {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [templateJson, setTemplateJson] = useState('')
  const [addError, setAddError] = useState('')

  const hasSantander = providers.some((p) => p.connector === 'santander')

  const addSantander = (): void => {
    void onChange([
      ...providers,
      {
        id: 'santander',
        name: 'Banco Santander',
        kind: 'bank',
        connector: 'santander',
        enabled: true
      }
    ])
  }

  const addGeneric = (): void => {
    setAddError('')
    let template: unknown
    try {
      template = JSON.parse(templateJson)
    } catch {
      setAddError('Template must be valid JSON (see providers/templates/example-provider.json)')
      return
    }
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
    if (!id) {
      setAddError('Give the provider a name')
      return
    }
    void onChange([
      ...providers,
      { id, name, kind: 'provider', connector: 'generic', settings: { template }, enabled: true }
    ])
    setAdding(false)
    setName('')
    setTemplateJson('')
  }

  return (
    <div className="panel">
      <div className="row spread">
        <h2>Accounts</h2>
        <div className="row">
          {!hasSantander && (
            <button disabled={busy} onClick={addSantander}>
              + Banco Santander
            </button>
          )}
          <button disabled={busy} onClick={() => setAdding(!adding)}>
            + Provider from template
          </button>
        </div>
      </div>

      {adding && (
        <div className="row" style={{ marginBottom: 12, alignItems: 'flex-start' }}>
          <input
            placeholder="Provider name (e.g. Endesa)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <textarea
            placeholder='Template JSON: {"loginUrl": "...", "loggedInSelector": "...", ...}'
            value={templateJson}
            onChange={(e) => setTemplateJson(e.target.value)}
            rows={4}
            style={{ flex: 1, minWidth: 320, font: 'inherit' }}
          />
          <button className="primary" onClick={addGeneric}>
            Add
          </button>
          {addError && <span className="error">{addError}</span>}
        </div>
      )}

      {providers.length === 0 ? (
        <p className="hint">
          No accounts yet. Add your bank and the service providers whose invoices you want to
          collect.
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {providers.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>
                  <span className={`badge ${p.kind}`}>{p.kind}</span>
                </td>
                <td>
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <button disabled={busy} onClick={() => onConnect(p.id)}>
                      Connect
                    </button>
                    <button disabled={busy} onClick={() => onSync(p.id)}>
                      Sync
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => void onChange(providers.filter((x) => x.id !== p.id))}
                    >
                      Remove (and its session)
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
