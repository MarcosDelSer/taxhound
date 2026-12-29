import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { BankTransaction } from '../src/core/model/types'
import * as pantalla from '../src/renderer/src/components/Movimientos'

// Todos los datos son inventados. Fuera de electron-vite, el JSX busca `React` a la vista.
vi.stubGlobal('React', React)

const nada = (): void => undefined
const mov = (id: string, extra: Partial<BankTransaction> = {}): BankTransaction => ({
  id, accountId: 'c', bookingDate: '2025-01-20', valueDate: '2025-01-20', amountCents: 30_000, currency: 'EUR',
  description: `COBRO ${id}`, dia: '0:30000,30000', ...extra
})
const html = (transactions: BankTransaction[]): string =>
  renderToStaticMarkup(
    <pantalla.Movimientos
      transactions={transactions} invoices={[]} range={{ from: '2025-01-01', to: '2025-03-31' }} busy={false}
      onClasificar={nada} onDecidir={nada}
    />
  )

it('ofrece elegir todos y apaga «Es el mismo» cuando ya no cabe, diciendo por qué', () => {
  const a = mov('a', { dia: '9:30000' })
  const c = mov('c', { repetido: { de: ['a'] } })
  const antes = html([a, mov('b', { repetido: { de: ['a'] } }), c])
  expect(antes).toContain('Elegir todos los posibles repetidos')
  expect(antes).not.toContain('no puede ser el mismo')
  const despues = html([a, mov('b', { repetido: { de: ['a'], decision: 'mismo' } }), c])
  expect(despues).toMatch(/Este no puede ser el mismo.*trae 2 iguales/)
  expect(despues).toMatch(/<button disabled="">Es el mismo/)
  expect(despues).toMatch(/<button>Son dos distintos/)
})

it('antes de decidir muchos dice cuántos cambian y cuántos se quedan fuera', () => {
  const pide = (decision: 'mismo' | 'distinto'): string =>
    renderToStaticMarkup(
      <pantalla.ConfirmarRepetidos
        decision={decision} elegidos={3} busy={false} onSi={nada} onNo={nada}
        reparto={{ caben: ['x'], noCaben: new Map([['b', 'Motivo.'], ['c', 'Motivo.']]) }}
      />
    )
  expect(pide('mismo')).toMatch(/1 no contará,.*2 se quedan por decidir.*Motivo\..*Sí, marcar 1<.*Cancelar/)
  expect(pide('distinto')).toMatch(/3 contarán aparte.*Sí, marcar 3</)
})
