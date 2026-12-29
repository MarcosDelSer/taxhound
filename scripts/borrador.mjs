/**
 * Prepara el BORRADOR de una versión con los instaladores ya probados. Nunca publica.
 *
 * - Mientras se suben los archivos, el borrador se llama «INCOMPLETO, no publicar».
 * - Si algo falla o se cancela, lo borra. Si ni eso se puede (sin red), queda con ese nombre y el
 *   siguiente intento lo borra antes de empezar: nunca hay dos.
 * - Solo borra lo que lleva esa marca y sigue siendo borrador. Si ya hay otra versión con la etiqueta, para.
 *
 * Uso: node scripts/borrador.mjs <carpeta>. Lo llama release.yml.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'

const { GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA, ETIQUETA } = process.env
const API = process.env.GITHUB_API_URL ?? 'https://api.github.com'
const ESPERA = Number(process.env.ESPERA_MS ?? 5_000)
const REPO = `${API}/repos/${GITHUB_REPOSITORY}`
const carpeta = process.argv[2]
const version = ETIQUETA?.replace(/^v/, '')
const TITULO = `TaxHound ${ETIQUETA}`
const INCOMPLETO = `INCOMPLETO, no publicar: ${TITULO}`

/** Los cinco instaladores y dónde ha pasado cada uno la autoprueba (instaladores.yml). */
const ARCHIVOS = {
  [`TaxHound-${version}-win-x64.exe`]: 'Windows',
  [`TaxHound-${version}-mac-arm64.dmg`]: 'Mac con chip Apple',
  [`TaxHound-${version}-mac-x64.dmg`]: 'Mac con Intel',
  [`TaxHound-${version}-linux-amd64.deb`]: 'Ubuntu',
  [`TaxHound-${version}-linux-x86_64.AppImage`]:
    'Ubuntu, permitiendo antes el aislamiento de procesos. Sin ese permiso puede no arrancar en Ubuntu 23.10 o posterior: usa el .deb'
}

const NOTA = [
  '**Versión de prueba, sin firmar.** Windows y Mac avisarán al abrirla. Descárgala solo de este repositorio.',
  '',
  '- No es asesoramiento fiscal, no sustituye a un gestor y no presenta nada. Revisa cada cifra antes de usarla.',
  '- Ningún asesor ha revisado las reglas. No se ha probado con un extracto real ni conectando con un banco real.',
  '- Descarga extractos de **días completos**, hasta ayer como tarde. Con dos descargas cortadas a mitad del mismo ' +
    'día puede faltar un movimiento **sin aviso**.',
  '- Si pregunta por «posibles repetidos», no hay cifra hasta que contestes. Marcarlos en bloque como los mismos los ' +
    'deja sin contar: míralos antes.',
  '- Si tu banco pone saldo inicial 0, o si usaste una versión anterior, preguntará por muchos.',
  '- Guarda una copia de tus datos.',
  '',
  'Cada uno ha pasado una prueba automática en una máquina de GitHub: abrir la ventana, un cálculo inventado y ' +
    'los informes. **Esta prueba no incluye el uso a mano, ni conectar con un banco o un proveedor.**',
  '',
  '| Archivo | Prueba automática |',
  '|---|---|',
  ...Object.entries(ARCHIVOS).map(([nombre, donde]) => `| \`${nombre}\` | ${donde} |`),
  '',
  `Cómo instalarlos: https://github.com/${GITHUB_REPOSITORY}/blob/${ETIQUETA}/docs/INSTALAR.md`
].join('\n')

const cancelado = new AbortController()
const plazo = AbortSignal.timeout(20 * 60_000)

async function pedir(metodo, url, { cuerpo, datos, limpiando = false } = {}) {
  const señales = [AbortSignal.timeout(limpiando ? 5_000 : 5 * 60_000)]
  if (!limpiando) señales.push(plazo, cancelado.signal)
  const r = await fetch(url, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(cuerpo && { 'Content-Type': 'application/json' }),
      ...(datos && { 'Content-Type': 'application/octet-stream' })
    },
    body: datos ?? (cuerpo && JSON.stringify(cuerpo)),
    signal: AbortSignal.any(señales)
  })
  const texto = await r.text()
  if (!r.ok) throw new Error(`GitHub responde ${r.status} a ${metodo} ${new URL(url).pathname}`)
  return texto ? JSON.parse(texto) : undefined
}

/** Todas las versiones con esta etiqueta. Los borradores solo salen en la lista completa. */
async function versiones(opciones) {
  const todas = []
  for (let pagina = 1; ; pagina++) {
    const lote = await pedir('GET', `${REPO}/releases?per_page=100&page=${pagina}`, opciones)
    todas.push(...lote)
    if (lote.length < 100) return todas.filter((v) => v.tag_name === ETIQUETA)
  }
}
const esIncompleto = (v) => v.draft === true && v.name === INCOMPLETO

/** Id del borrador creado en esta ejecución, hasta que está completo. */
let mio

async function limpiar() {
  const ids = new Set()
  // Si se perdió la respuesta al crearlo no hay id: se busca por la marca.
  for (const v of await versiones({ limpiando: true }).catch(() => [])) if (esIncompleto(v)) ids.add(v.id)
  if (mio !== undefined) {
    const v = await pedir('GET', `${REPO}/releases/${mio}`, { limpiando: true }).catch(() => undefined)
    if (v?.draft === true) ids.add(mio)
  }
  for (const id of ids) await pedir('DELETE', `${REPO}/releases/${id}`, { limpiando: true })
}

async function subir(borrador, nombre) {
  const datos = await fs.readFile(path.join(carpeta, nombre))
  const url = `${borrador.upload_url.replace(/\{.*$/, '')}?name=${encodeURIComponent(nombre)}`
  for (let intento = 1; ; intento++) {
    try {
      return await pedir('POST', url, { datos })
    } catch (e) {
      if (intento === 3 || cancelado.signal.aborted || plazo.aborted) throw e
      console.log(`${nombre}: ${e.message}. Lo intento otra vez.`)
      await new Promise((r) => setTimeout(r, ESPERA))
      // Una subida cortada puede dejar medio archivo, que impide repetirla.
      const { assets } = await pedir('GET', `${REPO}/releases/${borrador.id}`)
      for (const a of assets.filter((x) => x.name === nombre)) {
        await pedir('DELETE', `${REPO}/releases/assets/${a.id}`)
      }
    }
  }
}

async function preparar() {
  const nombres = Object.keys(ARCHIVOS).sort()
  const hay = (await fs.readdir(carpeta)).sort()
  if (hay.join('\n') !== nombres.join('\n')) {
    throw new Error(`Se esperaban estos archivos: ${nombres.join(', ')}. Hay: ${hay.join(', ') || 'ninguno'}`)
  }
  let { object } = await pedir('GET', `${REPO}/git/ref/tags/${ETIQUETA}`)
  // Una etiqueta anotada apunta a su propio objeto, y ese al commit.
  if (object.type === 'tag') ({ object } = await pedir('GET', `${REPO}/git/tags/${object.sha}`))
  if (object.sha !== GITHUB_SHA) throw new Error(`La etiqueta ${ETIQUETA} ya no apunta al commit probado`)

  const ajenas = (await versiones()).filter((v) => !esIncompleto(v))
  if (ajenas.length > 0) {
    throw new Error(
      `Ya hay ${ajenas[0].draft ? 'un borrador' : 'una versión publicada'} con la etiqueta ${ETIQUETA}. No se toca. ` +
        'Si quieres rehacerlo, bórralo antes a mano en GitHub.'
    )
  }
  await limpiar()
  if ((await versiones()).length > 0) throw new Error('Queda un borrador incompleto que no se ha podido borrar')

  const borrador = await pedir('POST', `${REPO}/releases`, {
    cuerpo: { tag_name: ETIQUETA, name: INCOMPLETO, body: NOTA, draft: true, prerelease: true }
  })
  mio = borrador.id
  for (const nombre of nombres) await subir(borrador, nombre)

  const { assets } = await pedir('GET', `${REPO}/releases/${mio}`)
  const subidos = assets.map((a) => `${a.name} ${a.size} ${a.state}`).sort()
  const esperados = await Promise.all(
    nombres.map(async (n) => `${n} ${(await fs.stat(path.join(carpeta, n))).size} uploaded`)
  )
  if (subidos.join('\n') !== esperados.sort().join('\n')) {
    throw new Error(`El borrador no tiene los ${nombres.length} archivos completos: ${subidos.join(', ')}`)
  }
  if ((await versiones()).some((v) => v.id !== mio)) throw new Error(`Hay otra versión con la etiqueta ${ETIQUETA}`)

  // Último paso: solo ahora pierde la marca. Sigue siendo un borrador.
  await pedir('PATCH', `${REPO}/releases/${mio}`, { cuerpo: { name: TITULO, draft: true } })
  mio = undefined
  console.log(`Borrador de ${TITULO} listo, con ${nombres.length} archivos. Publicarlo es un paso a mano.`)
}

for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => cancelado.abort(new Error('Cancelado')))

try {
  if (!GH_TOKEN || !GITHUB_REPOSITORY || !GITHUB_SHA || !ETIQUETA || !carpeta) throw new Error('Faltan datos')
  await preparar()
} catch (e) {
  console.log(`::error::${e.message}`)
  process.exitCode = 1
  if (mio !== undefined || (GH_TOKEN && ETIQUETA)) {
    await limpiar().catch((f) =>
      console.log(`::warning::No he podido borrar el borrador «${INCOMPLETO}» (${f.message}). El siguiente intento lo borra.`)
    )
  }
}
