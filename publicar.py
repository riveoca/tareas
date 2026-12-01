#!/usr/bin/env python3
"""Publica los cambios locales en el repositorio público sin datos internos.

Los archivos locales pueden llevar datos de la empresa (claves de Jira, nombres de aplicaciones, rutas); el repositorio
público no. Este script:

1. crea un worktree temporal desde `origin/main`;
2. copia ahí los archivos cambiados, nuevos y borrados de la copia local (los de `.gitignore` nunca);
3. aplica los reemplazos de `.publicar-reemplazos` (archivo local, ignorado por git);
4. se niega a seguir si queda alguna palabra prohibida en cualquier archivo del repositorio o si el Python no compila;
5. hace el commit con la identidad de git configurada (sin coautores) y lo sube a `origin main`;
6. mueve la rama local a ese commit sin tocar los archivos (`git reset --mixed`): la copia local conserva sus datos.

Uso:
    python3 publicar.py --prueba [--diff]        # muestra qué subiría, sin commit ni push
    python3 publicar.py -m "feat: lo que cambió"  # publica (pide confirmación)

Formato de `.publicar-reemplazos` (una regla por línea; `#` comenta; `\\n` es salto de línea):
    texto local => texto público
    !expresión regular prohibida          (p. ej. !(?i)miempresa)
"""
from __future__ import annotations

import argparse
import py_compile
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RULES = ROOT / ".publicar-reemplazos"
TEXT_EXT = {".py", ".md", ".js", ".css", ".html", ".txt", ".json", ".example", ".sh", ".yml", ".yaml", ".toml", ".cfg", ""}


def git(*args: str, cwd: Path = ROOT, check: bool = True) -> str:
    r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)
    if check and r.returncode:
        sys.exit(f"git {' '.join(args)} falló:\n{r.stderr.strip()}")
    return r.stdout


def load_rules() -> tuple[list[tuple[str, str]], list[re.Pattern]]:
    if not RULES.is_file():
        sys.exit(f"Falta {RULES.name}: sin reglas no se sabe qué limpiar (mira el formato en este script).")
    pairs, banned = [], []
    for raw in RULES.read_text(encoding="utf-8").splitlines():
        line = raw.strip()  # los espacios del principio y del final no cuentan: la regla va sin sangría
        if not line or line.startswith("#"):
            continue
        if line.startswith("!"):
            banned.append(re.compile(line[1:]))
        elif " => " in line:
            a, b = line.split(" => ", 1)
            pairs.append((a.replace("\\n", "\n"), b.replace("\\n", "\n")))
        else:
            sys.exit(f"Regla no válida en {RULES.name}: {raw!r}")
    pairs.sort(key=lambda p: -len(p[0]))  # primero las más largas: una corta no debe romper otra que la contiene
    return pairs, banned


def is_text(p: Path) -> bool:
    return p.suffix.lower() in TEXT_EXT or p.name.startswith(".")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("-m", "--mensaje", help="mensaje del commit")
    ap.add_argument("--prueba", action="store_true", help="solo mostrar qué se subiría")
    ap.add_argument("--diff", action="store_true", help="con --prueba, muestra el diff completo que se subiría")
    ap.add_argument("-y", "--si", action="store_true", help="no pedir confirmación antes del push")
    args = ap.parse_args()
    if not args.prueba and not args.mensaje:
        ap.error("falta -m «mensaje» (o usa --prueba)")

    pairs, banned = load_rules()
    git("fetch", "-q", "origin")
    if git("rev-parse", "HEAD").strip() != git("rev-parse", "origin/main").strip():
        sys.exit("La rama local no está en origin/main: alinéala antes (git reset --mixed origin/main) para no perder nada.")

    changed = [f for f in git("ls-files", "-m", "-o", "--exclude-standard", "-z").split("\0") if f]
    deleted = [f for f in git("ls-files", "-d", "-z").split("\0") if f]
    changed = sorted(set(changed) - set(deleted))
    if not changed and not deleted:
        print("No hay cambios que publicar.")
        return

    tmp = Path(tempfile.mkdtemp(prefix="publicar-"))
    wt = tmp / "repo"
    git("worktree", "add", "-q", "--detach", str(wt), "origin/main")
    try:
        for f in changed:
            dst = wt / f
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / f, dst)
        for f in deleted:
            git("rm", "-q", "--ignore-unmatch", f, cwd=wt)

        for f in changed:  # reemplazos
            p = wt / f
            if not is_text(p):
                continue
            try:
                s = p.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            new = s
            for a, b in pairs:
                new = new.replace(a, b)
            if new != s:
                p.write_text(new, encoding="utf-8")

        git("add", "-A", cwd=wt)
        problems = []
        for f in git("ls-files", cwd=wt).splitlines():  # todo el repositorio, no solo lo cambiado
            p = wt / f
            if not p.is_file() or not is_text(p):
                continue
            try:
                text = p.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            for rx in banned:
                for m in rx.finditer(text):
                    line = text.count("\n", 0, m.start()) + 1
                    problems.append(f"  {f}:{line}: «{m.group(0)}»")
            if p.suffix == ".py":
                try:
                    py_compile.compile(str(p), doraise=True, cfile=str(tmp / "x.pyc"))
                except py_compile.PyCompileError as e:
                    problems.append(f"  {f}: no compila: {e.msg.strip()}")
        stat = git("diff", "--cached", "--stat", cwd=wt)
        print(stat or "Sin diferencias con origin/main después de limpiar.")
        if problems:
            sys.exit("No se publica. Quedan datos internos o errores (agrega reglas a .publicar-reemplazos):\n"
                     + "\n".join(problems[:40]))
        if args.prueba:
            print(git("diff", "--cached", cwd=wt) if args.diff else "Prueba: todo limpio (--diff muestra el detalle).")
            return
        if not stat:
            return

        if not args.si and input("¿Publicar en origin/main? [s/N] ").strip().lower() not in ("s", "si", "sí"):
            print("Cancelado.")
            return
        # Sin --trailer ni plantillas: solo el mensaje, con la identidad de git configurada
        git("-c", "commit.template=", "commit", "-q", "-m", args.mensaje, cwd=wt)
        git("push", "-q", "origin", "HEAD:main", cwd=wt)
        commit = git("log", "-1", "--format=%h %an <%ae>", cwd=wt).strip()
    finally:
        git("worktree", "remove", "--force", str(wt), check=False)
        shutil.rmtree(tmp, ignore_errors=True)

    git("fetch", "-q", "origin")
    git("reset", "-q", "--mixed", "origin/main")  # mueve la rama; los archivos locales quedan como estaban
    print(f"Publicado {commit}. La copia local conserva sus datos internos.")


if __name__ == "__main__":
    main()
