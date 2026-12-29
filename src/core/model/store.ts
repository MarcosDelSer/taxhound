import { promises as fs } from 'fs'
import path from 'path'
import type {
  BankTransaction,
  ClasificacionFiscal,
  DecisionRepetido,
  Invoice,
  ProviderConfig
} from './types'
import type { PerfilFiscal } from '../tax/modelo130'
import { marcarRepetidos } from './repetidos'
import { FICHEROS, VALIDAR, type Fichero } from './validar'

/**
 * Versión de los datos en disco. Al subirla, la primera apertura copia todo en `copias/` antes de tocar nada.
 * 2: «lo mismo que sale aquí» guarda las casillas presentadas, en vez de volver a calcularlas.
 * 3: posibles repetidos. Un programa anterior no los conoce y los sumaría dos veces.
 */
export const VERSION_DATOS = 3

export class DatosDanados extends Error {
  constructor(fichero: string, anterior: string | undefined) {
    super(
      `No puedo leer tus datos: el fichero ${fichero} está dañado o incompleto. ` +
        'No lo he tocado y no doy ninguna cifra. ' +
        (anterior
          ? `La copia anterior al último cambio está en ${anterior}. Para usarla, cierra TaxHound y ponle el nombre del dañado (guarda este aparte).`
          : 'Recupéralo de una copia de seguridad, o apártalo a otra carpeta para empezar de cero.')
    )
    this.name = 'DatosDanados'
  }
}

const noExiste = (e: unknown): boolean => (e as NodeJS.ErrnoException)?.code === 'ENOENT'

/**
 * Minimal JSON file store. Everything lives under a single data directory
 * (Electron's userData in the app, a temp dir in tests). No external DB —
 * the whole point is that your financial data never leaves your machine.
 *
 * Reglas: solo «no existe» significa «vacío»; cualquier otro fallo de lectura se dice.
 * Nunca se escribe encima de un fichero que no se ha podido leer. Los cambios van de uno en uno.
 */
export class Store {
  private cola: Promise<unknown> = Promise.resolve()
  private preparado?: Promise<void>

  constructor(private readonly dataDir: string) {}

  private file(name: string): string {
    return path.join(this.dataDir, `${name}.json`)
  }

  /** Un cambio espera al anterior: dos a la vez se pisarían. */
  private enSerie<T>(cambio: () => Promise<T>): Promise<T> {
    const turno = this.cola.then(cambio)
    this.cola = turno.catch(() => undefined)
    return turno
  }

  private preparar(): Promise<void> {
    this.preparado ??= this.migrar().catch((e) => {
      this.preparado = undefined
      throw e
    })
    return this.preparado
  }

  private async migrar(): Promise<void> {
    let version = 1
    try {
      const v = JSON.parse(await fs.readFile(this.file('version'), 'utf8')) as { version?: unknown }
      if (!Number.isSafeInteger(v?.version)) throw new Error('version')
      version = v.version as number
    } catch (e) {
      if (!noExiste(e)) throw new DatosDanados(this.file('version'), undefined)
    }
    if (version > VERSION_DATOS) {
      throw new Error(
        'Tus datos son de una versión más nueva de TaxHound. Actualiza el programa. No he tocado nada.'
      )
    }
    if (version === VERSION_DATOS) return

    // Antes de copiar: si está dañado, se para aquí y no se amontonan copias en cada intento.
    const perfiles = await this.leer<PerfilFiscal[]>('perfiles-fiscales', [])

    const hay: Fichero[] = []
    for (const f of FICHEROS) {
      await fs.access(this.file(f)).then(
        () => hay.push(f),
        (e) => {
          if (!noExiste(e)) throw e
        }
      )
    }
    if (hay.length > 0) {
      const copia = path.join(
        this.dataDir,
        'copias',
        `v${version}-${new Date().toISOString().replace(/[:.]/g, '-')}`
      )
      await fs.mkdir(copia, { recursive: true, mode: 0o700 })
      // Copia tal cual, también si está dañado.
      for (const f of hay) await fs.copyFile(this.file(f), path.join(copia, `${f}.json`))
    }
    let cambia = false
    for (const p of perfiles) {
      for (const t of Object.values(p.trimestres ?? {})) {
        // No se puede saber qué se presentó: los datos han podido cambiar desde entonces.
        if (t.presentado === 'igual') {
          t.presentado = 'sin-guardar'
          cambia = true
        }
      }
    }
    if (cambia) await this.write('perfiles-fiscales', perfiles)
    await this.escribirFichero(this.file('version'), JSON.stringify({ version: VERSION_DATOS }))
  }

  private async leer<T>(name: Fichero, fallback: T): Promise<T> {
    const anterior = `${this.file(name)}.anterior`
    const hayAnterior = await fs.access(anterior).then(
      () => anterior,
      () => undefined
    )
    let raw: string
    try {
      raw = await fs.readFile(this.file(name), 'utf8')
    } catch (e) {
      // Si ya se había guardado algo, que falte el fichero no es «vacío»: se ha perdido.
      if (noExiste(e) && !hayAnterior) return fallback
      throw new DatosDanados(this.file(name), hayAnterior)
    }
    let valor: unknown
    try {
      valor = JSON.parse(raw)
    } catch {
      throw new DatosDanados(this.file(name), hayAnterior)
    }
    if (!VALIDAR[name](valor)) throw new DatosDanados(this.file(name), hayAnterior)
    return valor as T
  }

  private async read<T>(name: Fichero, fallback: T): Promise<T> {
    await this.preparar()
    return this.leer(name, fallback)
  }

  /** Escribe aparte, asegura en disco y cambia el nombre: un corte de luz no deja medio fichero. */
  private async escribirFichero(destino: string, contenido: string): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    const tmp = `${destino}.tmp`
    const f = await fs.open(tmp, 'w', 0o600)
    try {
      await f.writeFile(contenido, 'utf8')
      await f.sync()
    } finally {
      await f.close()
    }
    await fs.rename(tmp, destino)
  }

  private async write(name: Fichero, value: unknown): Promise<void> {
    const actual = await this.leer<unknown>(name, []) // Si está dañado, lanza y no se pisa.
    if (!VALIDAR[name](value)) throw new Error(`Datos no válidos para ${name}. No he guardado nada.`)
    await this.escribirFichero(`${this.file(name)}.anterior`, JSON.stringify(actual, null, 2))
    await this.escribirFichero(this.file(name), JSON.stringify(value, null, 2))
  }

  getProviders(): Promise<ProviderConfig[]> {
    return this.read<ProviderConfig[]>('providers', [])
  }

  saveProviders(providers: ProviderConfig[]): Promise<void> {
    return this.enSerie(async () => {
      await this.preparar()
      await this.write('providers', providers)
    })
  }

  getInvoices(): Promise<Invoice[]> {
    return this.read<Invoice[]>('invoices', [])
  }

  /** Upsert by id so re-syncing a period never duplicates. */
  mergeInvoices(incoming: Invoice[]): Promise<Invoice[]> {
    return this.enSerie(async () => {
      const existing = await this.getInvoices()
      const byId = new Map(existing.map((i) => [i.id, i]))
      for (const inv of incoming) byId.set(inv.id, inv)
      const all = [...byId.values()].sort((a, b) => a.issueDate.localeCompare(b.issueDate))
      await this.write('invoices', all)
      return all
    })
  }

  getTransactions(): Promise<BankTransaction[]> {
    return this.read<BankTransaction[]>('transactions', [])
  }

  /** Lee, cambia y guarda sin que otro cambio se cuele en medio. */
  actualizarTransacciones(
    cambio: (all: BankTransaction[]) => BankTransaction[]
  ): Promise<BankTransaction[]> {
    return this.enSerie(async () => {
      const all = cambio(await this.getTransactions())
      await this.write('transactions', all)
      return all
    })
  }

  mergeTransactions(incoming: BankTransaction[]): Promise<BankTransaction[]> {
    return this.actualizarTransacciones((existing) => {
      const byId = new Map(existing.map((t) => [t.id, t]))
      for (const tx of marcarRepetidos(existing, incoming)) {
        const prev = byId.get(tx.id)
        // Keep reconciliation results across re-syncs.
        byId.set(
          tx.id,
          prev
            ? {
                ...tx,
                matchedInvoiceId: prev.matchedInvoiceId,
                category: prev.category ?? tx.category,
                fiscal: prev.fiscal,
                repetido: prev.repetido
              }
            : tx
        )
      }
      return [...byId.values()].sort((a, b) => a.bookingDate.localeCompare(b.bookingDate))
    })
  }

  async saveTransactions(all: BankTransaction[]): Promise<void> {
    await this.actualizarTransacciones(() => all)
  }

  /** `null` borra la clasificación y devuelve el movimiento a «por revisar». */
  clasificar(ids: string[], fiscal: ClasificacionFiscal | null): Promise<BankTransaction[]> {
    const elegidos = new Set(ids)
    return this.actualizarTransacciones((all) =>
      all.map((t) => (elegidos.has(t.id) ? { ...t, fiscal: fiscal ?? undefined } : t))
    )
  }

  /** Decide sobre los posibles repetidos. Nada se borra y se puede cambiar; `null` lo deja otra vez por decidir. */
  decidirRepetido(ids: string[], decision: DecisionRepetido | null): Promise<BankTransaction[]> {
    const elegidos = new Set(ids)
    return this.actualizarTransacciones((all) =>
      all.map((t) =>
        t.repetido && elegidos.has(t.id)
          ? {
              ...t,
              repetido: { de: t.repetido.de, decision: decision ?? undefined },
              // Una factura solo puede estar casada con el que cuenta.
              matchedInvoiceId: decision === 'distinto' ? t.matchedInvoiceId : undefined
            }
          : t
      )
    )
  }

  getPerfiles(): Promise<PerfilFiscal[]> {
    return this.read<PerfilFiscal[]>('perfiles-fiscales', [])
  }

  guardarPerfil(perfil: PerfilFiscal): Promise<PerfilFiscal[]> {
    return this.enSerie(async () => {
      const otros = (await this.getPerfiles()).filter((p) => p.ejercicio !== perfil.ejercicio)
      const all = [...otros, perfil].sort((a, b) => a.ejercicio - b.ejercicio)
      await this.write('perfiles-fiscales', all)
      return all
    })
  }
}
