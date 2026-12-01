"""Recolector del día: arma el texto de «lo que hice hoy» para el desglose de siempre.

La referencia es el histórico .md que cada proyecto llena con su propia regla (`CAMBIOS.md`, `contexto-proyecto.md`…:
cualquier .md con encabezados `## AAAA-MM-DD`): título del cambio + qué, por qué y pendiente.

Esas entradas (o, si el proyecto trabajó sin anotarlo, los pedidos y resúmenes de sus sesiones de Claude Code en
orden y los commits) son el material; la IA lo reescribe todo con esa estructura para alguien que no conoce el código
ni vio la conversación: sin nombres de archivos ni funciones y sin referencias como «las mejoras 4, 5 y 6».

El texto resultante se revisa en «Escribir» y pasa por el desglose normal (mismo prompt, deduplicación y subida).
"""
from __future__ import annotations

import json
import re
import subprocess
from datetime import date, datetime, timedelta
from pathlib import Path

from .config import settings

PROJECTS_DIR = Path.home() / ".claude" / "projects"
HISTORY_DIRS = ("", "docs", ".claude")
_DAY_HEAD = re.compile(r"^## (\d{4}-\d{2}-\d{2})\s*(?:[—–-]\s*(.+))?$")
_MAX_MATERIAL = 12000  # caracteres de sesión por proyecto que se le pasan a la IA


def _mapping() -> dict[str, str]:
    """REGISTRO_PROYECTOS=carpeta:ÉPICA,… → {carpeta: épica}. La épica puede ir vacía (la elige la IA)."""
    out: dict[str, str] = {}
    for part in settings.registro_proyectos.split(","):
        if part.strip():
            folder, _, epic = part.partition(":")
            out[folder.strip()] = epic.strip()
    return out


def _local_time(ts: str) -> datetime | None:
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone()
    except (ValueError, AttributeError):
        return None


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("`", "")).strip()


def _project_root(cwd: Path) -> Path:
    """Una sesión abierta en una subcarpeta cuenta para el proyecto que la contiene (el que tiene .git o .claude)."""
    for p in (cwd, *cwd.parents):
        if p == Path.home():
            break
        if (p / ".git").exists() or (p / ".claude").is_dir():
            return p
    return cwd


def _user_text(msg: dict) -> str:
    content = msg.get("content")
    if isinstance(content, list):
        content = " ".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
    text = (content or "").strip()
    # Avisos del sistema, notificaciones, salidas de comandos y resúmenes de continuación no son pedidos
    if not text or text.startswith("<") or text.startswith("This session is being continued"):
        return ""
    return _clean(text)[:600]


def _sessions(day: date) -> dict[Path, list[tuple[datetime, str]]]:
    """{proyecto: [(hora, línea)]} con los pedidos y los resúmenes de cierre de ese día en las sesiones de Claude Code."""
    found: dict[Path, list[tuple[datetime, str]]] = {}
    if not PROJECTS_DIR.is_dir():
        return found
    for f in PROJECTS_DIR.glob("*/*.jsonl"):
        try:
            if date.fromtimestamp(f.stat().st_mtime) < day:  # sin cambios desde antes de ese día
                continue
            with f.open(encoding="utf-8", errors="replace") as lines:
                for line in lines:
                    if '"cwd"' not in line:
                        continue
                    try:
                        d = json.loads(line)
                    except ValueError:
                        continue
                    t = _local_time(d.get("timestamp", ""))
                    if not d.get("cwd") or not t or t.date() != day:
                        continue
                    root = _project_root(Path(d["cwd"]))
                    items = found.setdefault(root, [])
                    if d.get("type") == "user" and not d.get("isMeta"):
                        ask = _user_text(d.get("message", {}))
                        if ask:
                            items.append((t, f"Pedido del usuario: {ask}"))
                    elif d.get("type") == "assistant":
                        for p in d.get("message", {}).get("content", []) or []:
                            if isinstance(p, dict) and p.get("type") == "tool_use" and p.get("name", "").endswith("wrap_up"):
                                recap = _clean(str(p.get("input", {}).get("recap", "")))
                                if recap:
                                    items.append((t, f"Resultado: {recap}"))
        except OSError:
            continue
    return found


def _commits(folder: Path, day: date) -> list[str]:
    def git(*args: str) -> str:
        try:
            r = subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True, timeout=15)
        except (OSError, subprocess.TimeoutExpired):
            return ""
        return r.stdout.strip() if r.returncode == 0 else ""

    if not (folder / ".git").exists() or not (author := git("config", "user.name")):
        return []
    out = git("log", "--all", "--no-merges", f"--author={author}", f"--since={day} 00:00",
              f"--until={day + timedelta(days=1)} 00:00", "--format=%s")
    return list(dict.fromkeys(_clean(s) for s in out.splitlines() if s.strip()))


def _history_files(folder: Path) -> list[Path]:
    """Archivos .md del proyecto que llevan un histórico con encabezados `## AAAA-MM-DD`."""
    files = []
    for sub in HISTORY_DIRS:
        for f in sorted((folder / sub).glob("*.md")):
            try:
                if re.search(r"^## \d{4}-\d{2}-\d{2}", f.read_text(encoding="utf-8", errors="replace"), re.M):
                    files.append(f)
            except OSError:
                pass
    return files


def _history_entries(f: Path, day: date) -> list[str]:
    """Las entradas de ese día, tal como están escritas en el histórico.

    Admite los formatos de los proyectos: `## AAAA-MM-DD — título` + viñetas (puede haber varias el mismo día),
    `## AAAA-MM-DD` + `### título` + viñetas, y `## AAAA-MM-DD` + viñetas sueltas.
    """
    out: list[str] = []
    inside = fenced = False
    for line in f.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.lstrip().startswith("```"):
            fenced = not fenced
            continue
        if fenced:
            continue
        m = _DAY_HEAD.match(line.strip())
        if m:
            inside = m.group(1) == day.isoformat()
            if inside and m.group(2):
                out.append(f"### {m.group(2).strip()}")
            continue
        if line.startswith("## ") or line.startswith("# ") or line.strip() == "---":
            inside = False
            continue
        if inside and line.strip():
            out.append(line.rstrip().replace("`", "").replace("**", ""))
    return out


def _draft(projects: list[dict], provider: str) -> None:
    """La IA reescribe lo de cada proyecto (histórico, o sesiones y commits) en entradas que se entienden solas."""
    from . import llm  # import tardío: llm es pesado y el recolector se usa también sin IA

    material = []
    for p in projects:
        if p["history"]:
            text = "Entradas del histórico:\n" + "\n".join(p["history"])
        else:
            text = "\n".join([l for _, l in p["material"]] + [f"Commit: {c}" for c in p["commits"]])
        if len(text) > _MAX_MATERIAL:  # lo último del día pesa más: es el resultado final
            text = "…\n" + text[-_MAX_MATERIAL:]
        material.append(f'<proyecto carpeta="{p["name"]}">\n{text}\n</proyecto>')
    result = llm.draft_day("\n\n".join(material), provider)
    by_name = {p["name"]: p for p in projects}
    for e in result.entradas:
        p = by_name.get(e.proyecto.strip())
        if not p:
            continue
        p["entries"].append(f"### {e.titulo.strip()}")
        p["entries"].append(f"- Qué: {e.que.strip()}")
        if e.por_que.strip():
            p["entries"].append(f"- Por qué: {e.por_que.strip()}")
        if e.pendiente.strip():
            p["entries"].append(f"- Pendiente: {e.pendiente.strip()}")


def collect(day: date | None = None, provider: str | None = None) -> dict:
    """Texto del día listo para el desglose.

    Los proyectos son los que tuvieron sesiones de Claude Code ese día más los de REGISTRO_PROYECTOS. Con `provider`,
    la IA redacta las entradas de los que trabajaron sin anotarlo en su histórico; sin él solo se listan.
    """
    day = day or date.today()
    mapping = _mapping()
    excluded = {x.strip() for x in settings.registro_excluir.split(",") if x.strip()}
    sessions = _sessions(day)
    folders = set(sessions)
    for name in mapping:
        p = Path(name).expanduser()
        folders.add(p if p.is_absolute() else Path.home() / name)

    candidates = []
    for folder in sorted(folders):
        if mapping and folder.name not in mapping and str(folder) not in mapping:
            continue
        if folder.name in excluded or str(folder) in excluded:  # proyectos personales: no son trabajo
            continue
        if folder == Path.home() or not folder.is_dir():
            continue
        history = [e for f in _history_files(folder) for e in _history_entries(f, day)]
        material = sorted(sessions.get(folder, []), key=lambda x: x[0])
        commits = [] if history else _commits(folder, day)
        # Hubo trabajo: entradas en el histórico, o sesiones con resultados, o commits (no solo preguntas)
        if history or commits or any(l.startswith("Resultado:") for _, l in material):
            candidates.append({"folder": str(folder), "name": folder.name,
                               "epic": mapping.get(folder.name) or mapping.get(str(folder), ""),
                               "source": "historico" if history else "sesiones", "history": history,
                               "material": material, "commits": commits, "entries": []})

    if provider and candidates:
        _draft(candidates, provider)
    else:  # sin IA: solo lo que está en los históricos, tal cual
        for p in candidates:
            p["entries"] = list(p["history"])
    projects = [{k: v for k, v in p.items() if k not in ("history", "material", "commits")}
                for p in candidates if p["entries"]]

    blocks = []
    for p in projects:
        head = f"En {p['epic']} (proyecto {p['name']}):" if p["epic"] else f"En el proyecto {p['name']}:"
        blocks.append(head + "\n" + "\n".join(p["entries"]))
    return {"date": day.isoformat(), "projects": projects, "text": "\n\n".join(blocks),
            "without_history": [p["name"] for p in projects if p["source"] == "sesiones"]}
