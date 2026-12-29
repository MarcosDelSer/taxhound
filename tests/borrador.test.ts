import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync, spawn } from 'child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import { tmpdir } from 'os'
import path from 'path'

const raiz = path.join(__dirname, '..')
// Estos guiones solo se ejecutan en Ubuntu, dentro de release.yml.
const fueraDeLinux = process.platform !== 'linux'

interface Archivo { id: number; name: string; size: number; state: string }
interface Version { id: number; tag_name: string; name: string; draft: boolean; body?: string; assets: Archivo[]; upload_url: string }

/** Un GitHub de mentira: solo lo que usa scripts/borrador.mjs. Como el de verdad, admite dos borradores iguales. */
class GitHubFalso {
  versiones: Version[] = []
  sha = 'abc123'
  anotada = false
  /** Corta una petición: `antes` de hacer nada, o `despues`, cuando solo se pierde la respuesta. */
  corta: (metodo: string, ruta: string) => 'antes' | 'despues' | undefined = () => undefined
  peticiones: string[] = []
  private siguiente = 1
  private servidor!: Server
  url = ''

  async abrir(): Promise<void> {
    this.servidor = createServer((req, res) => {
      const trozos: Buffer[] = []
      req.on('data', (d: Buffer) => trozos.push(d))
      req.on('end', () => {
        const ruta = req.url!
        this.peticiones.push(`${req.method} ${ruta}`)
        const corte = this.corta(req.method!, ruta)
        if (corte === 'antes') return void res.writeHead(502).end()
        const [codigo, cuerpo] = this.atender(req.method!, new URL(ruta, this.url), Buffer.concat(trozos))
        if (corte === 'despues') return void res.destroy()
        res.writeHead(codigo).end(cuerpo === undefined ? '' : JSON.stringify(cuerpo))
      })
    })
    await new Promise<void>((r) => this.servidor.listen(0, '127.0.0.1', r))
    this.url = `http://127.0.0.1:${(this.servidor.address() as AddressInfo).port}`
  }
  cerrar(): void {
    this.servidor.closeAllConnections()
    this.servidor.close()
  }

  nueva(v: Partial<Version>): Version {
    const id = this.siguiente++
    const nueva = { id, tag_name: 'v0.1.0', name: '', draft: true, assets: [], upload_url: `${this.url}/subir/${id}{?name,label}`, ...v }
    this.versiones.push(nueva)
    return nueva
  }

  private atender(metodo: string, url: URL, datos: Buffer): [number, unknown?] {
    const ruta = url.pathname.replace('/repos/yo/taxhound', '')
    if (ruta === '/git/ref/tags/v0.1.0') {
      return [200, { object: this.anotada ? { type: 'tag', sha: 'anotada' } : { type: 'commit', sha: this.sha } }]
    }
    if (ruta === '/git/tags/anotada') return [200, { object: { type: 'commit', sha: this.sha } }]
    if (ruta === '/releases' && metodo === 'GET') return [200, url.searchParams.get('page') === '1' ? this.versiones : []]
    if (ruta === '/releases') return [201, this.nueva(JSON.parse(datos.toString()))]
    const archivo = ruta.match(/^\/releases\/assets\/(\d+)$/)
    if (archivo) {
      for (const v of this.versiones) v.assets = v.assets.filter((a) => a.id !== Number(archivo[1]))
      return [204]
    }
    const v = this.versiones.find((x) => x.id === Number(ruta.split('/').at(-1)))
    if (!v) return [404]
    if (ruta.startsWith('/subir/')) {
      const name = url.searchParams.get('name')!
      if (v.assets.some((a) => a.name === name)) return [422]
      const a = { id: this.siguiente++, name, size: datos.length, state: 'uploaded' }
      v.assets.push(a)
      return [201, a]
    }
    if (metodo === 'DELETE') {
      this.versiones = this.versiones.filter((x) => x !== v)
      return [204]
    }
    if (metodo === 'PATCH') Object.assign(v, JSON.parse(datos.toString()))
    return [200, v]
  }
}

const NOMBRES = ['win-x64.exe', 'mac-arm64.dmg', 'mac-x64.dmg', 'linux-amd64.deb', 'linux-x86_64.AppImage']
let dir: string
let gh: GitHubFalso
beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'taxhound-borrador-'))
  mkdirSync(path.join(dir, 'instaladores'))
  for (const f of NOMBRES) writeFileSync(path.join(dir, 'instaladores', `TaxHound-0.1.0-${f}`), `inventado ${f}`)
  gh = new GitHubFalso()
  await gh.abrir()
})
afterEach(() => {
  gh.cerrar()
  rmSync(dir, { recursive: true, force: true })
})

function lanzar(alEmpezar?: (matar: () => void) => void): Promise<{ codigo: number | null; salida: string }> {
  return new Promise((r) => {
    const p = spawn(process.execPath, [path.join(raiz, 'scripts/borrador.mjs'), path.join(dir, 'instaladores')], {
      env: {
        PATH: process.env.PATH, GH_TOKEN: 'inventado', GITHUB_API_URL: gh.url, GITHUB_REPOSITORY: 'yo/taxhound',
        GITHUB_SHA: 'abc123', ETIQUETA: 'v0.1.0', ESPERA_MS: '1'
      }
    })
    let salida = ''
    p.stdout.on('data', (d) => (salida += d))
    p.stderr.on('data', (d) => (salida += d))
    p.on('close', (codigo) => r({ codigo, salida }))
    alEmpezar?.(() => p.kill('SIGTERM'))
  })
}
const subida = (ruta: string): boolean => ruta.startsWith('/subir/')

describe.skipIf(fueraDeLinux)('preparar el borrador de una versión', () => {
  it('sin fallos: un borrador con los cinco archivos y una nota que dice dónde se probó cada uno', async () => {
    expect(await lanzar()).toMatchObject({ codigo: 0 })
    expect(gh.versiones).toHaveLength(1)
    const [v] = gh.versiones
    expect(v).toMatchObject({ name: 'TaxHound v0.1.0', draft: true })
    expect(v.assets).toHaveLength(5)
    for (const f of NOMBRES) expect(v.body).toContain(`TaxHound-0.1.0-${f}`)
    expect(v.body).toMatch(/no incluye el uso a mano/)
    expect(v.body).toMatch(/No es asesoramiento fiscal/)
    expect(v.body).toMatch(/días completos/)
  })

  it('también con una etiqueta anotada', async () => {
    gh.anotada = true
    expect(await lanzar()).toMatchObject({ codigo: 0 })
  })

  it('falla la subida de un archivo: no queda ningún borrador, y reintentar deja uno solo', async () => {
    gh.corta = (_m, ruta) => (subida(ruta) && ruta.includes('mac-x64') ? 'antes' : undefined)
    expect(await lanzar()).toMatchObject({ codigo: 1 })
    expect(gh.versiones).toEqual([])
    gh.corta = () => undefined
    expect(await lanzar()).toMatchObject({ codigo: 0 })
    expect(gh.versiones.map((v) => v.assets.length)).toEqual([5])
  })

  it('si tampoco puede borrarlo, queda marcado y el siguiente intento lo quita', async () => {
    gh.corta = (m, ruta) => (subida(ruta) || m === 'DELETE' ? 'antes' : undefined)
    const r = await lanzar()
    expect(r.codigo).toBe(1)
    expect(gh.versiones.map((v) => [v.name, v.draft])).toEqual([['INCOMPLETO, no publicar: TaxHound v0.1.0', true]])
    gh.corta = () => undefined
    expect(await lanzar()).toMatchObject({ codigo: 0 })
    expect(gh.versiones.map((v) => [v.name, v.assets.length])).toEqual([['TaxHound v0.1.0', 5]])
  })

  it('un corte suelto a media subida se repite sin duplicar el archivo', async () => {
    let cortes = 0
    gh.corta = (_m, ruta) => (subida(ruta) && cortes++ === 1 ? 'despues' : undefined)
    expect(await lanzar()).toMatchObject({ codigo: 0 })
    expect(gh.versiones.map((v) => v.assets.length)).toEqual([5])
  })

  it('se pierde la respuesta al crearlo: tampoco queda', async () => {
    gh.corta = (m, ruta) => (m === 'POST' && ruta.endsWith('/releases') ? 'despues' : undefined)
    expect(await lanzar()).toMatchObject({ codigo: 1 })
    expect(gh.versiones).toEqual([])
  })

  it('se cancela a media subida: tampoco queda', async () => {
    let matar = (): void => undefined
    gh.corta = (_m, ruta) => {
      if (subida(ruta)) matar()
      return undefined
    }
    expect(await lanzar((m) => (matar = m))).toMatchObject({ codigo: 1 })
    expect(gh.versiones).toEqual([])
  })

  it.each([
    ['un borrador completo', true],
    ['una versión publicada', false]
  ])('si ya hay %s con esa etiqueta, para y no lo toca', async (_n, draft) => {
    const previa = structuredClone(gh.nueva({ name: 'TaxHound v0.1.0', draft }))
    expect(await lanzar()).toMatchObject({ codigo: 1 })
    expect(gh.versiones).toEqual([previa])
    expect(gh.peticiones.filter((p) => !p.startsWith('GET'))).toEqual([])
  })

  it('falta un archivo, o la etiqueta se ha movido: no crea nada', async () => {
    gh.sha = 'otro'
    expect((await lanzar()).salida).toMatch(/ya no apunta/)
    rmSync(path.join(dir, 'instaladores', 'TaxHound-0.1.0-mac-x64.dmg'))
    expect((await lanzar()).salida).toMatch(/Se esperaban/)
    expect(gh.peticiones.filter((p) => !p.startsWith('GET'))).toEqual([])
  })
})

describe.skipIf(fueraDeLinux)('solo vale una etiqueta que esté en main', () => {
  const git = (cwd: string, ...a: string[]): string =>
    execFileSync('git', ['-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.invalid', '-c', 'commit.gpgsign=false', ...a], {
      cwd, encoding: 'utf8', stdio: 'pipe'
    })
  const comprobar = (cwd: string, etiqueta: string): string => {
    try {
      return execFileSync('bash', [path.join(raiz, 'scripts/comprobar-etiqueta.sh'), etiqueta], { cwd, encoding: 'utf8', stdio: 'pipe' })
    } catch (e) {
      return `FALLA ${(e as { stdout: string }).stdout}`
    }
  }

  it('en main sí; en otra rama no; con otra versión no', () => {
    const origen = path.join(dir, 'origen')
    const copia = path.join(dir, 'copia')
    mkdirSync(origen)
    git(origen, 'init', '-q', '-b', 'main')
    writeFileSync(path.join(origen, 'package.json'), '{"version":"0.1.0"}')
    git(origen, 'add', '.')
    git(origen, 'commit', '-qm', 'uno')
    git(origen, 'tag', 'v0.1.0')
    git(origen, 'commit', '-qm', 'dos', '--allow-empty')
    git(origen, 'checkout', '-qb', 'otra')
    git(origen, 'commit', '-qm', 'sin fusionar', '--allow-empty')
    git(origen, 'tag', 'v0.1.0-rama')
    git(dir, 'clone', '-q', origen, copia)

    git(copia, 'checkout', '-q', 'v0.1.0') // Un commit anterior de main también está en main.
    expect(comprobar(copia, 'v0.1.0')).toMatch(/está en main/)
    expect(comprobar(copia, 'v0.2.0')).toMatch(/^FALLA .*package\.json/)
    git(copia, 'checkout', '-q', 'v0.1.0-rama')
    expect(comprobar(copia, 'v0.1.0')).toMatch(/^FALLA .*no está en main/)
    git(copia, 'update-ref', '-d', 'refs/remotes/origin/main')
    expect(comprobar(copia, 'v0.1.0')).toMatch(/^FALLA/)
  })
})
