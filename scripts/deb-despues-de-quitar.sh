#!/bin/bash
# Al actualizar no se toca nada: el paquete nuevo vuelve a poner el enlace.
if [ "$1" = remove ] || [ "$1" = purge ]; then
  rm -f '/usr/bin/${executable}'
fi
