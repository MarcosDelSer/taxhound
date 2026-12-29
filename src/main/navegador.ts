import { chromium, type Browser } from 'playwright'

/**
 * El instalador no lleva navegador propio. Se usa el Chrome o el Edge que ya tenga el equipo
 * (Windows trae Edge) y, al desarrollar, el Chromium de Playwright.
 */
export async function abrirNavegador(): Promise<Browser> {
  for (const channel of ['chrome', 'msedge', undefined]) {
    try {
      return await chromium.launch({ headless: false, channel })
    } catch {
      // Se prueba el siguiente.
    }
  }
  throw new Error(
    'No encuentro Google Chrome ni Microsoft Edge. Instala uno para conectar cuentas, o importa el fichero Norma 43 a mano.'
  )
}
