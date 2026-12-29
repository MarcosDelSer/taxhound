#!/usr/bin/env bash
# Una etiqueta solo vale si su commit ya está en main y si coincide con la versión de package.json.
# Uso, dentro del repositorio y en el commit etiquetado: comprobar-etiqueta.sh v0.1.0
set -euo pipefail
etiqueta="$1"
version="$(node -p 'JSON.parse(require("fs").readFileSync("package.json", "utf8")).version')"

if [ "$etiqueta" != "v$version" ]; then
  echo "::error::La etiqueta es «${etiqueta}» y package.json dice «${version}». No se prepara nada."
  exit 1
fi
if ! git merge-base --is-ancestor HEAD refs/remotes/origin/main; then
  echo "::error::El commit de «${etiqueta}» no está en main. Fusiona primero y etiqueta main. No se prepara nada."
  exit 1
fi
echo "«${etiqueta}» está en main."
