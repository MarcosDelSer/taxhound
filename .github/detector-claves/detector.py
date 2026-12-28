#!/usr/bin/env python3
"""Detector de claves. Lo usan el flujo de GitHub y el gancho de pre-commit.

Escribe solo archivo, línea y regla. La salida de gitleaks no se enseña nunca, porque su
--redact deja ver parte de algunas claves (JWT en base64, dos claves en una línea).
Todo lo que se imprime pasa por decir(), que tapa lo que parezca una clave.

Salidas: 0 sin claves, 1 hay claves, 2 no se ha podido mirar. Todo lo que no sea 0 es rojo.

  detector.py              CI: lee ANTES, AHORA, PRINCIPAL y GITHUB_REF_NAME
  detector.py --preparado  lo que está a punto de entrar en el commit
"""

import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

HALLAZGOS = 42  # código propio: así un fallo de gitleaks no se confunde con un hallazgo
GITLEAKS = os.environ.get("GITLEAKS", "gitleaks")


# Comienzos de clave conocidos. No se exige nada detrás: un nombre puede seguir de mil formas.
COMIENZOS = re.compile(
    r"gh[pousr]_|github_pat_|glpat-|xox[a-z]-|sk-ant|sk-proj|sk-[A-Za-z0-9]{16}|sbp_|sb_secret"
    r"|(?:sk|rk)_(?:live|test|prod)|AIza|GOCSPX|(?:npm|hf)_[A-Za-z0-9]{16}|PRIVATE.?KEY"
    r"|(?<![A-Za-z])eyJ|eyJ(?:hbGci|0eXAi|raWQi)|(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{8}"
    r"|[0-9]{8,10}:AA|://[^/@]*:[^/@]*@"
)


def parece_clave(texto):
    """Mira la forma, no las reglas de gitleaks, que piden un final limpio tras la clave."""
    # También con los trozos unidos: una clave repartida entre carpetas sigue siendo una clave.
    if any(COMIENZOS.search(re.sub(quitar, "", texto)) for quitar in ("[\\s]", "[\\s/.]", "[\\s/._-]")):
        return True
    revuelto = 0
    for palabra in re.findall(r"[A-Za-z0-9]+", texto):
        tramos = re.findall(r"[A-Z]?[a-z]+|[A-Z]+|[0-9]+", palabra)
        cifra_en_medio = re.search(r"[A-Za-z][0-9]+[A-Za-z]", palabra)
        if len(palabra) >= 40 or (len(palabra) >= 12 and cifra_en_medio):
            return True
        # Una palabra normal cambia poco entre mayúsculas, minúsculas y cifras; una al azar, mucho.
        if 4 <= len(palabra) < 3.5 * len(tramos):
            revuelto += len(palabra)
    return revuelto >= 12


def decir(*partes):
    """Única salida del programa. Cada parte se enseña entera o no se enseña."""
    limpias = []
    for parte in partes:
        parte = str(parte)
        # Sin caracteres raros: un salto de línea en un nombre colaría órdenes en el registro.
        visible = "".join(x if x.isprintable() else "?" for x in parte)
        visible = visible.encode("ascii" if visible != parte else "utf-8", "replace").decode()
        limpias.append("[oculto: parece una clave]" if parece_clave(parte) else visible)
    sys.stdout.buffer.write(("".join(limpias) + "\n").encode())
    sys.stdout.buffer.flush()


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


def cuantos(rango):
    return int(git("rev-list", "--count", rango))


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
    decir("Árbol entero: ", len(archivos), " archivos")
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
        decir("Cambios nuevos: ", cuantos(f"{comun}..{ahora}"), " commits")
        return mirar_commits(f"{comun}..{ahora}", vacia, config)

    # Subida forzada, primera subida o base desconocida: no se sabe qué es nuevo.
    decir("Base desconocida o historia reescrita: se mira el árbol entero.")
    hallazgos = mirar_arbol(ahora, arbol, config)
    # Y los commits, por si una clave entró y salió. En la rama principal, todos.
    principal = os.environ.get("PRINCIPAL", "")
    ref = commit(f"refs/remotes/origin/{principal}") if principal else None
    comun = None
    if ref and os.environ.get("GITHUB_REF_NAME") != principal:
        comun = base_comun(ref, ahora)
    if comun != ahora:
        rango = f"{comun}..{ahora}" if comun else ahora
        decir("Y sus commits: " if comun else "Y toda la historia: ", cuantos(rango), " commits")
        hallazgos += mirar_commits(rango, vacia, config)
    return hallazgos


def contar(hallazgos):
    decir("Posibles claves (el valor no se enseña):")
    for archivo, linea, regla in sorted(set(hallazgos)):
        decir("  - ", archivo, ":", linea, "  ", regla)
    decir("No basta con borrar la línea: anula la clave en su servicio y crea otra.")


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
                contar(hallazgos)
                return 1
    except NoSePudoMirar as e:
        decir("NO SE HA PODIDO MIRAR: ", e, ". Se da por fallido.")
        return 2
    except Exception as e:  # sin traza: podría llevar contenido
        decir("NO SE HA PODIDO MIRAR: error ", type(e).__name__, ". Se da por fallido.")
        return 2
    decir("Sin claves.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
