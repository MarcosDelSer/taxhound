#!/usr/bin/env python3
"""Detector de claves. Lo usan el flujo de GitHub y el gancho de pre-commit.

Escribe solo archivo, línea y regla. La salida de gitleaks no se enseña nunca, porque su
--redact deja ver parte de algunas claves (JWT en base64, dos claves en una línea).

Salidas: 0 sin claves, 1 hay claves, 2 no se ha podido mirar. Todo lo que no sea 0 es rojo.

  detector.py              CI: lee ANTES, AHORA, PRINCIPAL y RAMA del entorno
  detector.py --preparado  lo que está a punto de entrar en el commit
"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

HALLAZGOS = 42  # código propio: así un fallo de gitleaks no se confunde con un hallazgo
GITLEAKS = os.environ.get("GITLEAKS", "gitleaks")


class NoSePudoMirar(Exception):
    """El mensaje se imprime: solo texto fijo, nunca salida de otro programa."""


def git(*args, entrada=None):
    p = subprocess.run(["git", *args], input=entrada, capture_output=True)
    if p.returncode:
        raise NoSePudoMirar(f"git {args[0]} ha fallado")
    return p.stdout


def commit(ref):
    """SHA completo del commit, o None si no existe aquí."""
    if not ref or not ref.strip("0") or ref.startswith("-"):
        return None
    p = subprocess.run(
        ["git", "rev-parse", "--verify", "--quiet", ref + "^{commit}"], capture_output=True
    )
    return p.stdout.decode().strip() if p.returncode == 0 else None


def base_comun(a, b):
    p = subprocess.run(["git", "merge-base", a, b], capture_output=True)
    return p.stdout.decode().strip() if p.returncode == 0 else None


def gitleaks(modo, *args, cwd, config, entrada=None):
    """Hallazgos como lista de (archivo, línea, regla). Ante cualquier duda, falla."""
    orden = [GITLEAKS, *modo, *args, "--config", str(config), "--redact", "--no-banner"]
    orden += ["--no-color", "--log-level=error", f"--exit-code={HALLAZGOS}"]
    orden += ["--report-format=json", "--report-path=-"]
    # Ni «gitleaks:allow» ni un .gitleaksignore de la propia subida pueden callarlo.
    orden += ["--ignore-gitleaks-allow", "--gitleaks-ignore-path", str(cwd / "no-existe")]
    try:
        p = subprocess.run(orden, cwd=cwd, input=entrada, capture_output=True, timeout=240)
    except (OSError, subprocess.TimeoutExpired):
        raise NoSePudoMirar("gitleaks no ha arrancado o ha tardado demasiado") from None
    # Con un rango imposible gitleaks sale con 0: lo delata lo que escribe como error.
    if p.returncode not in (0, HALLAZGOS) or p.stderr.strip():
        raise NoSePudoMirar(f"gitleaks ha fallado (código {p.returncode})")
    try:
        lista = [(h["File"], h["StartLine"], h["RuleID"]) for h in json.loads(p.stdout)]
    except (ValueError, KeyError, TypeError):
        raise NoSePudoMirar("el informe de gitleaks no se entiende") from None
    if bool(lista) != (p.returncode == HALLAZGOS):
        raise NoSePudoMirar("el informe de gitleaks no cuadra con su resultado")
    return lista


def comprobar_reglas(vacia, config):
    """Una clave inventada al vuelo tiene que saltar; si no, la configuración está rota."""
    cebo = "sk-ant-oat01-" + os.urandom(48).hex()
    if not gitleaks(["stdin"], cwd=vacia, config=config, entrada=cebo.encode()):
        raise NoSePudoMirar("las reglas no detectan una clave de prueba")


def mirar_commits(rango, vacia, config):
    # Se le da la carpeta .git, no la de trabajo: ahí no hay .gitleaksignore que valga.
    carpeta = git("rev-parse", "--absolute-git-dir").decode().strip()
    opciones = f"--log-opts=--full-history -m {rango}"
    return gitleaks(["git", carpeta], opciones, cwd=vacia, config=config)


def mirar_arbol(ahora, destino, config):
    """Todos los archivos del commit, sacados de git tal cual (sin filtros ni atributos)."""
    archivos = []
    for linea in git("ls-tree", "-r", "-z", "--full-tree", ahora).split(b"\0"):
        if linea:
            datos, ruta = linea.split(b"\t", 1)
            _, tipo, sha = datos.split()
            if tipo == b"blob":
                archivos.append((sha, ruta))
    bruto = git("cat-file", "--batch", entrada=b"".join(s + b"\n" for s, _ in archivos))
    pos = 0
    for sha, ruta in archivos:
        fin = bruto.index(b"\n", pos)
        cabecera = bruto[pos:fin].split()
        if len(cabecera) != 3 or cabecera[0] != sha:
            raise NoSePudoMirar("no se ha podido leer un archivo del commit")
        tam = int(cabecera[2])
        if os.path.basename(ruta) == b".gitleaksignore":
            ruta += b"_"  # que gitleaks lo lea como un archivo más, no como órdenes
        f = Path(os.fsdecode(os.path.join(os.fsencode(destino), ruta)))
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(bruto[fin + 1 : fin + 1 + tam])
        pos = fin + 2 + tam
    print(f"Árbol entero: {len(archivos)} archivos")
    return gitleaks(["dir", "."], cwd=destino, config=config)


def mirar_subida(vacia, arbol, config):
    if git("rev-parse", "--is-shallow-repository").strip() != b"false":
        raise NoSePudoMirar("falta historia: hace falta fetch-depth: 0")
    ahora = commit(os.environ.get("AHORA"))
    if not ahora:
        raise NoSePudoMirar("no está el commit que hay que mirar")
    antes = commit(os.environ.get("ANTES"))
    comun = base_comun(antes, ahora) if antes else None
    es_pr = os.environ.get("ES_PR") == "true"  # en una PR la base puede haber avanzado

    if comun and (comun == antes or es_pr) and comun != ahora:
        print(f"Cambios: {comun[:12]}..{ahora[:12]}")
        return mirar_commits(f"{comun}..{ahora}", vacia, config)

    # Subida forzada, primera subida o base desconocida: no se sabe qué es nuevo.
    print("Base desconocida o historia reescrita: se mira el árbol entero.")
    hallazgos = mirar_arbol(ahora, arbol, config)
    # Y los commits, por si una clave entró y salió. En la rama principal, todos.
    principal = os.environ.get("PRINCIPAL", "")
    ref = commit(f"refs/remotes/origin/{principal}") if principal else None
    comun = None
    if ref and os.environ.get("RAMA") != principal:
        comun = base_comun(ref, ahora)
    if comun != ahora:
        print(f"Commits: {comun[:12]}..{ahora[:12]}" if comun else "Commits: toda la historia")
        hallazgos += mirar_commits(f"{comun}..{ahora}" if comun else ahora, vacia, config)
    return hallazgos


def nombres_con_clave(nombres, vacia, config):
    """Los nombres que llevan ellos mismos una clave: tampoco se pueden enseñar."""
    ocultos = set()
    for n in nombres:
        if gitleaks(["stdin"], cwd=vacia, config=config, entrada=os.fsencode(n)):
            ocultos.add(n)
    return ocultos


def contar(hallazgos, vacia, config):
    ocultos = nombres_con_clave({h[0] for h in hallazgos}, vacia, config)
    print("Posibles claves (el valor no se enseña):")
    for archivo, linea, regla in sorted(set(hallazgos)):
        # ascii(): un nombre con saltos de línea no puede colar órdenes en el registro.
        nombre = "[nombre oculto: lleva una clave]" if archivo in ocultos else ascii(archivo)[1:-1]
        print(f"  - {nombre}:{linea}  {regla}")
    print("No basta con borrar la línea: anula la clave en su servicio y crea otra.")


def main():
    try:
        raiz = Path(git("rev-parse", "--show-toplevel").decode().rstrip("\n"))
        config = raiz / ".gitleaks.toml"
        if not config.is_file():
            raise NoSePudoMirar("falta .gitleaks.toml")
        with tempfile.TemporaryDirectory(prefix="detector-") as tmp:
            vacia, arbol = Path(tmp, "vacia"), Path(tmp, "arbol")
            vacia.mkdir()
            arbol.mkdir()
            comprobar_reglas(vacia, config)
            if sys.argv[1:] == ["--preparado"]:
                carpeta = git("rev-parse", "--absolute-git-dir").decode().strip()
                hallazgos = gitleaks(
                    ["git", carpeta], "--pre-commit", "--staged", cwd=vacia, config=config
                )
            elif sys.argv[1:]:
                raise NoSePudoMirar("opción desconocida")
            else:
                hallazgos = mirar_subida(vacia, arbol, config)
            if hallazgos:
                contar(hallazgos, vacia, config)
                return 1
    except NoSePudoMirar as e:
        print(f"NO SE HA PODIDO MIRAR: {e}. Se da por fallido.")
        return 2
    except Exception as e:  # sin traza: podría llevar contenido
        print(f"NO SE HA PODIDO MIRAR: error {type(e).__name__}. Se da por fallido.")
        return 2
    print("Sin claves.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
