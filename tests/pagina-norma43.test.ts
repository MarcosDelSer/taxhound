import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'
import { parseNorma43 } from '../src/core/connectors/santander/norma43'

const carpeta = path.join(__dirname, '../docs/norma43-a-excel')
const pagina = readFileSync(path.join(carpeta, 'index.html'), 'utf8')
const ejemplo = readFileSync(path.join(carpeta, 'ejemplo-norma43.txt'), 'latin1')

/** Como lo enseña Excel en español: 1.210,00 €. */
const dinero = (cents: number): string =>
  `${(cents / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')} €`

describe('página «De Norma 43 a Excel»', () => {
  it('el ejemplo descargable se importa y es el que enseña la página', () => {
    const [extracto, ...resto] = parseNorma43(ejemplo)
    expect(resto).toHaveLength(0)
    expect(extracto.transactions).toHaveLength(6)
    expect(pagina).toContain('id="descarga-ejemplo" href="ejemplo-norma43.txt" download')

    const filas = [...pagina.matchAll(/<tr><td>(.*?)<\/td><td>(.*?)<\/td><td class="n">(.*?)<\/td><td>(.*?)<\/td><\/tr>/g)]
    expect(filas.map((f) => f.slice(1))).toEqual(
      extracto.transactions.map((t) => [t.bookingDate, t.description, dinero(t.amountCents), t.category])
    )
    expect(pagina).toContain(`<span id="saldo-inicial">${dinero(extracto.openingBalanceCents)}</span>`)
    expect(pagina).toContain(`<span id="saldo-final">${dinero(extracto.closingBalanceCents!)}</span>`)
  })

  it('el ejemplo es inventado: el banco 9999 no existe', () => {
    expect(parseNorma43(ejemplo)[0].account.id).toBe('9999-0001-0000000001')
    expect(pagina).toContain('<strong>inventado</strong>')
  })

  it('dice qué no hace y que no sustituye a un gestor', () => {
    expect(pagina).toContain('No sustituye a un gestor')
    expect(pagina).toContain('No presenta nada')
    expect(pagina).toContain('No te fíes todavía de esa cifra')
  })

  it('los botones llevan al código y los demás enlaces a fuentes oficiales', () => {
    const enlaces = [...pagina.matchAll(/<a\b([^>]*)href="([^"]+)"/g)].map((m) => ({ clase: m[1], url: m[2] }))
    const botones = enlaces.filter((e) => e.clase.includes('class="boton"'))
    expect(botones.length).toBeGreaterThan(0)
    for (const b of botones) expect(b.url).toBe('https://github.com/MarcosDelSer/taxhound')

    const externos = enlaces.filter((e) => /^https?:/.test(e.url) && !e.clase.includes('class="boton"'))
    expect(externos.length).toBeGreaterThanOrEqual(3)
    for (const e of externos) {
      expect(e.url).toMatch(/^https:\/\/(sede\.agenciatributaria\.gob\.es|www\.boe\.es)\//)
    }
  })
})
