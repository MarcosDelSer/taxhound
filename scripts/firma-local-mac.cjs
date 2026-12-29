const { execFileSync } = require('node:child_process')
const path = require('node:path')

/** Firma local (ad hoc), sin certificado ni claves. No evita el aviso de macOS: ver docs/INSTALAR.md. */
exports.default = async function firmaLocalMac(context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
}
