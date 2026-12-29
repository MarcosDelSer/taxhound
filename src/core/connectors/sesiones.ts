import { promises as fs } from 'fs'
import path from 'path'

/**
 * Borra del disco las sesiones (cookies) de los proveedores que ya no están.
 * Se llama al quitar un proveedor y al abrir el programa, por si quedó alguna de antes.
 */
export async function borrarSesionesSinProveedor(sessionDir: string, ids: string[]): Promise<string[]> {
  let ficheros: string[]
  try {
    ficheros = await fs.readdir(sessionDir)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
  const vivas = new Set(ids.map((id) => `${id}.json`))
  const sobran = ficheros.filter((f) => f.endsWith('.json') && !vivas.has(f))
  for (const f of sobran) await fs.rm(path.join(sessionDir, f))
  return sobran
}
