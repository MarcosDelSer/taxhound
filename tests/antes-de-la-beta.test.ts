import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { createRequire } from 'module'
import path from 'path'
import { avisosDelExtracto } from '../src/core/connectors/santander'
import { parseNorma43 } from '../src/core/connectors/santander/norma43'

// Todos los datos son inventados.

type Mov = [fecha: string, cents: number, concepto: string]
interface Bloque {
  /** AAMMDD. En blanco: el banco no dice el periodo. */
  desde?: string
  hasta?: string
  movs: Mov[]
  cuenta?: string
  divisa?: string
}

const n = (v: number, largo: number): string => String(Math.abs(v)).padStart(largo, '0')

function lineasDe({ desde = '', hasta = '', movs, cuenta = '0123456789', divisa = '978' }: Bloque): string[] {
  const id = `00491234${cuenta}`
  const suma = (l: Mov[]): number => l.reduce((a, m) => a + m[1], 0)
  const debe = movs.filter((m) => m[1] < 0)
  const haber = movs.filter((m) => m[1] >= 0)
  const cierre = 100_000 + suma(movs)
  return [
    `11${id}${desde.padEnd(6)}${hasta.padEnd(6)}2${n(100_000, 14)}${divisa}1${'TITULAR INVENTADO'.padEnd(26)}`,
    ...movs.map(
      ([f, c, texto]) => `22    1234${f}${f}03000${c < 0 ? 1 : 2}${n(c, 14)}${'0'.repeat(10)}${''.padEnd(12)}${texto}`
    ),
    `33${id}${n(debe.length, 5)}${n(suma(debe), 14)}${n(haber.length, 5)}${n(suma(haber), 14)}${cierre < 0 ? 1 : 2}${n(cierre, 14)}${divisa}`
  ]
}

/** Varias cuentas en un fichero, con un solo registro 88 al final. */
function fichero(...bloques: Bloque[]): string {
  const l = bloques.flatMap(lineasDe)
  return [...l, `88${'9'.repeat(18)}${n(l.length, 6)}`].join('\n')
}
const leer = (...b: Bloque[]) => parseNorma43(fichero(...b))
const total = (...b: Bloque[]): number => leer(...b).flatMap((s) => s.transactions).length

const LUZ: Mov = ['260110', -5000, 'LUZ']
const COBRO: Mov = ['260120', 121_000, 'COBRO']
const CAFE: Mov = ['260125', -200, 'CAFE']
const FEBRERO: Mov = ['260210', -3000, 'TELEFONO']
const enero: Bloque = { desde: '260101', hasta: '260131', movs: [LUZ, COBRO, CAFE] }
const eneroFebrero: Bloque = { desde: '260101', hasta: '260228', movs: [LUZ, COBRO, CAFE, FEBRERO] }

describe('Norma 43: la misma cuenta dos veces en un fichero', () => {
  it('enero, y enero-febrero: se rechaza en vez de sumar doble', () => {
    expect(() => leer(enero, eneroFebrero)).toThrow(/la cuenta 0049-1234-0123456789 .*más de una vez.*No se ha importado nada/)
    expect(() => leer(eneroFebrero, enero)).toThrow(/más de una vez/)
  })

  it('también si el banco no dice el periodo', () => {
    expect(() => leer({ movs: enero.movs }, { movs: eneroFebrero.movs })).toThrow(/más de una vez/)
  })

  it('también si son dos ficheros pegados, cada uno con su 88', () => {
    expect(() => parseNorma43(`${fichero(enero)}\n${fichero(eneroFebrero)}`)).toThrow(/más de una vez/)
  })

  it('también con otra cuenta en medio', () => {
    expect(() => leer(enero, { ...enero, cuenta: '9999999999' }, eneroFebrero)).toThrow(/más de una vez/)
  })

  it('dos movimientos iguales dentro del mismo extracto son dos', () => {
    const [s] = leer({ ...enero, movs: [CAFE, CAFE, LUZ] })
    expect(s.transactions).toHaveLength(3)
    expect(new Set(s.transactions.map((t) => t.id)).size).toBe(3)
  })

  it('el mismo importe y concepto en meses seguidos son dos', () => {
    const febrero = { desde: '260201', hasta: '260228', movs: [['260225', -200, 'CAFE'] as Mov] }
    expect(total(enero, febrero)).toBe(4)
    expect(avisosDelExtracto(leer(enero, febrero))).toEqual([])
  })

  it('movimientos iguales en cuentas distintas, o en la misma cuenta con otra divisa, son dos', () => {
    expect(total(enero, { ...enero, cuenta: '9999999999' })).toBe(6)
    expect(total(enero, { ...enero, divisa: '840' })).toBe(6)
    expect(avisosDelExtracto(leer(enero, { ...enero, divisa: '840' }))).toEqual([])
  })

  it('periodos solapados sin ningún movimiento igual: se importa, pero se avisa', () => {
    const otro = { desde: '260115', hasta: '260228', movs: [['260120', 121_000, 'COBRO REF 7'] as Mov, FEBRERO] }
    expect(total(enero, otro)).toBe(5)
    const avisos = avisosDelExtracto(leer(enero, otro))
    expect(avisos).toHaveLength(1)
    expect(avisos[0]).toMatch(/0049-1234-0123456789.*2026-01-15 al 2026-01-31.*repetido/)
  })
})

const raiz = path.join(__dirname, '..')
const yaml = createRequire(__filename)('js-yaml')
const flujos = path.join(raiz, '.github/workflows')
const flujo = (f: string) => yaml.load(readFileSync(path.join(flujos, f), 'utf8'))

interface Paso { run?: string; if?: string; [k: string]: unknown }
const INSTALADORES = ['linux-amd64.deb', 'linux-x86_64.AppImage', 'mac-arm64.dmg', 'mac-x64.dmg', 'win-x64.exe']

describe('una etiqueta nunca publica', () => {
  it('antes de crear nada mira que esté en main y prueba los cinco instaladores', () => {
    const { jobs } = flujo('release.yml')
    expect(Object.keys(jobs).sort()).toEqual(['borrador', 'etiqueta', 'instaladores'])
    expect(jobs.instaladores.uses).toBe('./.github/workflows/instaladores.yml')
    expect(jobs.etiqueta.steps.at(-1).run).toMatch(/comprobar-etiqueta\.sh/)
    expect(jobs.etiqueta.steps[0].with['fetch-depth']).toBe(0)
    expect(jobs.instaladores.needs).toBe('etiqueta')
    expect(jobs.borrador.needs).toBe('instaladores')
    // Un «if: always()» se saltaría lo anterior.
    for (const j of Object.values<Paso>(jobs)) expect(j.if).toBeUndefined()

    const inst = flujo('instaladores.yml')
    expect(inst.on).toHaveProperty('workflow_call')
    const matriz: { os: string; sistema: string; archivo: string }[] = inst.jobs.probar.strategy.matrix.include
    expect(matriz.map((m) => m.archivo).sort()).toEqual(INSTALADORES)
    expect(matriz.find((m) => m.archivo === 'mac-x64.dmg')!.os).toMatch(/-intel$/)
    for (const job of Object.values<{ [k: string]: unknown; steps: Paso[] }>(inst.jobs)) {
      expect(job['continue-on-error']).toBeUndefined()
      for (const s of job.steps) expect(s['continue-on-error']).toBeUndefined()
    }
    // A cada instalador le toca exactamente un paso con autoprueba, que mira el resultado.
    const pruebas: Paso[] = inst.jobs.probar.steps.filter((s: Paso) => s.run?.includes('--autoprueba='))
    for (const m of matriz) {
      const suyos = pruebas.filter((s) => s.if === `matrix.archivo == '${m.archivo}'` || s.if === `matrix.sistema == '${m.sistema}'`)
      expect(suyos, m.archivo).toHaveLength(1)
      expect(suyos[0].run).toContain('"ok":true')
    }
  })

  it('solo crea borradores, y solo ese trabajo puede escribir', () => {
    const { permissions, jobs } = flujo('release.yml')
    expect(permissions).toEqual({ contents: 'read' })
    expect(jobs.instaladores.permissions).toBeUndefined()
    expect(jobs.etiqueta.permissions).toBeUndefined()
    expect(jobs.borrador.permissions).toEqual({ contents: 'write' })
    // Ese trabajo solo usa acciones fijadas por su suma.
    for (const s of jobs.borrador.steps) if (s.uses) expect(s.uses).toMatch(/@[0-9a-f]{40}$/)
    expect(jobs.borrador.steps.at(-1).run).toBe('exec node scripts/borrador.mjs instaladores')
  })

  it('ningún flujo ni orden del proyecto publica por otro camino', () => {
    const textos = readdirSync(flujos).map((f) => readFileSync(path.join(flujos, f), 'utf8'))
    for (const f of readdirSync(path.join(raiz, 'scripts'))) textos.push(readFileSync(path.join(raiz, 'scripts', f), 'utf8'))
    textos.push(readFileSync(path.join(raiz, 'package.json'), 'utf8'))
    for (const t of textos) {
      expect(t).not.toMatch(
        /--publish[ =](?!never)|-p (always|onTag)|draft["']?\s*[=:]\s*false|gh release|action-gh-release/
      )
    }
    expect(yaml.load(readFileSync(path.join(raiz, 'electron-builder.yml'), 'utf8')).publish.releaseType).toBe('draft')
  })
})

describe('el instalador no carga con idiomas que no se usan', () => {
  it('solo lleva español e inglés de los que trae Electron', () => {
    const { electronLanguages } = yaml.load(readFileSync(path.join(raiz, 'electron-builder.yml'), 'utf8'))
    expect(electronLanguages).toEqual(['es', 'en', 'en-US'])
  })
})
