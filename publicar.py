#!/usr/bin/env python3
"""Publica los cambios locales en el repositorio público sin datos internos.

Los archivos locales pueden llevar datos de la empresa (claves de Jira, nombres de aplicaciones, rutas); el repositorio
público no. Este script:

1. crea un worktree temporal desde `origin/main`;
2. copia ahí los archivos cambiados, nuevos y borrados de la copia local (los de `.gitignore` nunca);
3. aplica los reemplazos de `.publicar-reemplazos` (archivo local, ignorado por git);
4. se niega a seguir si queda alguna palabra prohibida en cualquier archivo del repositorio o si el Python no compila;
5. hace el commit con la identidad de git configurada (sin coautores) y lo sube a `origin main`;
6. le pone la siguiente versión si corresponde (etiqueta `vX.Y.Z`, SemVer a partir de la última publicada) y crea la Release en GitHub
   si hay un token en GITHUB_TOKEN; si no, deja el enlace para crearla con un clic. También sube las etiquetas de
   versión locales que falten en el remoto;
7. mueve la rama local a ese commit sin tocar los archivos (`git reset --mixed`): la copia local conserva sus datos.

Versión (SemVer estricto, si no se da --version), según el tipo del mensaje:
    tipo!: o «BREAKING CHANGE» → mayor (1.4.0 → 2.0.0): algo deja de funcionar como antes
    feat:                      → menor (1.4.0 → 1.5.0): función nueva que no rompe nada
    fix: / perf:               → parche (1.4.0 → 1.4.1): corrige o mejora lo existente
    docs: chore: ci: build: style: test: refactor: → sin versión nueva

Uso:
    python3 publicar.py --prueba [--diff]        # muestra qué subiría, sin commit ni push
    python3 publicar.py -m "feat: lo que cambió"  # publica (pide confirmación)
    python3 publicar.py -m "..." --version 2.0.0  # versión elegida a mano

Formato de `.publicar-reemplazos` (una regla por línea; `#` comenta; `\\n` es salto de línea):
    texto local => texto público
    !expresión regular prohibida          (p. ej. !(?i)miempresa)
"""
from __future__ import annotations

import argparse
import json
import os
import py_compile
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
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


_SEMVER = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")


def latest_version() -> tuple[int, int, int]:
    """Última versión publicada (etiquetas vX.Y.Z del remoto)."""
    git("fetch", "-q", "--tags", "origin")
    found = [tuple(map(int, m.groups())) for t in git("tag", "-l", "v*").split() if (m := _SEMVER.match(t))]
    return max(found, default=(0, 0, 0))


PATCH_TYPES = {"fix", "perf"}                                                     # corrigen o aceleran lo existente
NO_RELEASE_TYPES = {"docs", "chore", "ci", "build", "style", "test", "refactor"}  # no cambian la app que se usa


def next_version(cur: tuple[int, int, int], message: str, forced: str | None) -> tuple[int, int, int] | None:
    """SemVer estricto (decisión del usuario) con el tipo del mensaje (Conventional Commits).

    - mayor: algo deja de funcionar como antes (`tipo!:` o «BREAKING CHANGE»): variables del .env quitadas o
      renombradas, rutas de la API quitadas, formato de tareas.db sin migración…
    - menor: `feat:`, una función nueva que no rompe nada;
    - parche: `fix:` o `perf:`, corrige o mejora lo que ya existía;
    - sin versión (None): `docs:`, `chore:`, `ci:`, `build:`, `style:`, `test:`, `refactor:`.
    """
    if forced:
        m = _SEMVER.match("v" + forced.lstrip("v"))
        if not m:
            sys.exit(f"Versión no válida: {forced} (formato X.Y.Z)")
        new = tuple(map(int, m.groups()))
        if new <= cur:
            sys.exit(f"La versión {forced} no es mayor que la última publicada (v{'.'.join(map(str, cur))}).")
        return new
    kind = re.match(r"^(\w+)(!)?(\(.*?\))?:", message.strip())
    if not kind:
        sys.exit("El mensaje debe empezar por su tipo para saber qué versión toca: feat: (función nueva), fix:/perf: "
                 "(corrección), docs:/chore:/ci:/refactor:… (sin versión); tipo!: si rompe algo.")
    if kind.group(2) or "BREAKING CHANGE" in message:
        return (cur[0] + 1, 0, 0)
    if kind.group(1) == "feat":
        return (cur[0], cur[1] + 1, 0)
    if kind.group(1) in PATCH_TYPES:
        return (cur[0], cur[1], cur[2] + 1)
    if kind.group(1) in NO_RELEASE_TYPES:
        return None
    sys.exit(f"Tipo desconocido «{kind.group(1)}»: usa feat, fix, perf, docs, chore, ci, build, style, test o refactor.")


def release_texts(version: str, message: str) -> tuple[str, str]:
    """Título y notas de la Release a partir del mensaje del commit."""
    head, _, body = message.strip().partition("\n")
    title = re.sub(r"^\w+(!)?(\(.*?\))?:\s*", "", head).strip()
    return f"{version}: {title[:1].upper()}{title[1:]}", body.strip() or title


def github_repo() -> str:
    """owner/repo del remoto origin (SSH o HTTPS, con o sin alias de host)."""
    url = git("remote", "get-url", "origin").strip()
    m = re.search(r"[:/]([^/:]+/[^/]+?)(?:\.git)?$", url)
    return m.group(1) if m else ""


def create_release(repo: str, tag: str, name: str, notes: str) -> str:
    """Crea la Release con GITHUB_TOKEN; sin token devuelve el enlace para crearla a mano."""
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if not token:
        q = urllib.parse.urlencode({"tag": tag, "title": name, "body": notes})
        return f"Crea la Release con un clic: https://github.com/{repo}/releases/new?{q}"
    req = urllib.request.Request(f"https://api.github.com/repos/{repo}/releases", method="POST",
                                 data=json.dumps({"tag_name": tag, "name": name, "body": notes}).encode(),
                                 headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return "Release creada: " + json.load(r)["html_url"]
    except Exception as e:  # la etiqueta ya está subida: la Release se puede crear después
        return f"No se pudo crear la Release ({e}). Créala desde https://github.com/{repo}/releases/new?tag={tag}"


def is_text(p: Path) -> bool:
    return p.suffix.lower() in TEXT_EXT or p.name.startswith(".")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("-m", "--mensaje", help="mensaje del commit")
    ap.add_argument("--prueba", action="store_true", help="solo mostrar qué se subiría")
    ap.add_argument("--diff", action="store_true", help="con --prueba, muestra el diff completo que se subiría")
    ap.add_argument("-y", "--si", action="store_true", help="no pedir confirmación antes del push")
    ap.add_argument("--version", help="versión X.Y.Z en vez de la calculada desde el mensaje")
    ap.add_argument("--sin-version", action="store_true", help="publicar sin etiqueta de versión")
    args = ap.parse_args()
    if not args.prueba and not args.mensaje:
        ap.error("falta -m «mensaje» (o usa --prueba)")

    pairs, banned = load_rules()
    if args.mensaje:  # el mensaje también es público: mismas reglas
        for a, b in pairs:
            args.mensaje = args.mensaje.replace(a, b)
        if bad := [m.group(0) for rx in banned for m in rx.finditer(args.mensaje)]:
            sys.exit(f"El mensaje lleva datos internos: {', '.join(bad)}")
    git("fetch", "-q", "origin")
    cur = latest_version()
    nv = None if args.sin_version or not args.mensaje and not args.version else next_version(cur, args.mensaje or "", args.version)
    version = "v" + ".".join(map(str, nv)) if nv else None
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
        last = "v" + ".".join(map(str, cur))
        if version:
            print(f"Versión: {last} → {version}")
        elif args.mensaje:
            print(f"Sin versión nueva (sigue {last}): el tipo del mensaje no cambia la app que se usa.")
        else:
            print(f"Última versión: {last} (pasa -m con el tipo para ver la siguiente).")
        if problems:
            sys.exit("No se publica. Quedan datos internos o errores (agrega reglas a .publicar-reemplazos):\n"
                     + "\n".join(problems[:40]))
        if args.prueba:
            print(git("diff", "--cached", cwd=wt) if args.diff else "Prueba: todo limpio (--diff muestra el detalle).")
            return
        if not stat:
            return

        if not args.si and input(f"¿Publicar {version or ''} en origin/main? [s/N] ").strip().lower() not in ("s", "si", "sí"):
            print("Cancelado.")
            return
        # Sin --trailer ni plantillas: solo el mensaje, con la identidad de git configurada
        git("-c", "commit.template=", "commit", "-q", "-m", args.mensaje, cwd=wt)
        git("push", "-q", "origin", "HEAD:main", cwd=wt)
        commit = git("log", "-1", "--format=%h %an <%ae>", cwd=wt).strip()
        release = ""
        if version:
            name, notes = release_texts(version, args.mensaje)
            git("tag", "-a", version, "-m", f"{name}\n\n{notes}", cwd=wt)
            remote = {l.split("refs/tags/")[-1] for l in git("ls-remote", "--tags", "origin").splitlines() if "^{}" not in l}
            missing = [t for t in git("tag", "-l", "v*").split() if _SEMVER.match(t) and t not in remote]
            git("push", "-q", "origin", *missing, cwd=wt)  # la nueva y las de versiones anteriores que falten
            release = create_release(github_repo(), version, name, notes)
    finally:
        git("worktree", "remove", "--force", str(wt), check=False)
        shutil.rmtree(tmp, ignore_errors=True)

    git("fetch", "-q", "origin")
    git("reset", "-q", "--mixed", "origin/main")  # mueve la rama; los archivos locales quedan como estaban
    print(f"Publicado {commit}{f' como {version}' if version else ''}. La copia local conserva sus datos internos.")
    if release:
        print(release)


if __name__ == "__main__":
    main()
