#!/bin/bash
# Sustituye al guion de serie de electron-builder. Aquel mira, como administrador, si el sistema permite
# aislar procesos; en Ubuntu 23.10 y posteriores AppArmor lo impide a los usuarios normales y el programa
# no arranca. Con el auxiliar de Chromium en 4755 el aislamiento funciona en los dos casos.
set -e
ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
chown root:root '/opt/${sanitizedProductName}/chrome-sandbox'
chmod 4755 '/opt/${sanitizedProductName}/chrome-sandbox'
if hash update-desktop-database 2>/dev/null; then
  update-desktop-database /usr/share/applications || true
fi
