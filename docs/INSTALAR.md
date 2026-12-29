# Instalar TaxHound

Las versiones, cuando las haya, están en la página «Releases» de este repositorio. Son de prueba y sin firmar.
También puedes construir el instalador desde el código.

En Ubuntu 23.10 o posterior usa el `.deb`: el sistema puede impedir que el AppImage arranque.

No hace falta instalar Node ni nada más para usar el programa ya construido.

| Sistema | Archivo | Pasos |
|---|---|---|
| Windows 10 u 11 | `TaxHound-…-win-x64.exe` | Doble clic. Se instala solo para tu usuario |
| Mac con chip Apple (macOS 13 o posterior) | `TaxHound-…-mac-arm64.dmg` | Ábrelo y arrastra TaxHound a Aplicaciones |
| Mac con Intel | `TaxHound-…-mac-x64.dmg` | Igual |
| Debian o Ubuntu | `TaxHound-…-linux-amd64.deb` | `sudo apt install ./TaxHound-….deb` |
| Otro Linux | `TaxHound-…-linux-x86_64.AppImage` | Dale permiso de ejecución y ábrelo |

## Aviso de «programa sin firmar»

Los instaladores no llevan certificado de pago de Apple ni de Microsoft. Por eso el sistema avisa la
primera vez. El aviso es normal, pero solo debes seguir si el archivo viene de este repositorio.

- **Windows:** «Más información» y «Ejecutar de todas formas».
- **Mac:** intenta abrirlo, y luego ve a Ajustes del Sistema, Privacidad y seguridad, «Abrir igualmente».

## Conectar cuentas

Para entrar en el banco o en un proveedor hace falta Google Chrome o Microsoft Edge. Sin ellos puedes
importar a mano el fichero Norma 43 de tu banco. El cálculo y los informes no los necesitan.

## Descargar los extractos del banco

Pide siempre **días completos**, hasta ayer como tarde. Con dos descargas cortadas a mitad del mismo día puede
faltar un movimiento sin aviso.

## Comprobar que funciona

Con `--autoprueba`, el programa abre la ventana, calcula un caso inventado, crea un PDF, un Excel y un
CSV en una carpeta temporal y se cierra. No toca tus datos.

También abre y cierra Chrome o Edge, si los tienes, para ver que los encuentra. Ese navegador puede
conectarse por su cuenta con Google o Microsoft. TaxHound no envía nada.

Debe salir `"ok":true`:

```bash
taxhound --autoprueba
```

## Construirlo

Hace falta Node 22. Cada instalador se construye en su propio sistema:

```bash
npm ci
npm run dist:win     # o dist:mac, o dist:linux
```

El resultado queda en `dist/`. Ninguno de estos comandos publica nada.

Al subir una etiqueta `v…`, GitHub comprueba que su commit está en `main` y que coincide con la versión de
`package.json`. Después construye los cinco instaladores, pasa la autoprueba de cada uno y, solo si todo pasa,
prepara un **borrador** de versión. Publicarlo es siempre un paso a mano.

- El AppImage se prueba permitiendo antes que aísle sus procesos, que Ubuntu 23.10 y posteriores impiden.
- Mientras se suben los archivos, el borrador se llama «INCOMPLETO, no publicar». Si algo falla, se borra. Si
  no se pudo borrar, lo hace el siguiente intento.
- Si ya hay un borrador completo o una versión con esa etiqueta, no se toca y el flujo falla.
