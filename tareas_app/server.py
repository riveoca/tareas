"""API web + interfaz (FastAPI)."""
from __future__ import annotations

import os
import re
import time
import uuid
from pathlib import Path

import httpx
from fastapi import FastAPI, File, HTTPException, UploadFile, Form
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import llm, recolector, store
from .config import settings
from .jira import JiraClient, JiraError
from .dedup import find_duplicate
from .models import BugReport, Defaults, Plan, Workspace

app = FastAPI(title="Tareas IA → Jira")
STATIC = Path(__file__).parent / "static"
ALLOWED_EXT = {".txt", ".md", ".log", ".csv", ".json"}
WORKSPACE_ID = "main"  # un único espacio de trabajo

_meta_cache: dict = {"at": 0.0, "data": None, "error": None}


def jira_meta(refresh: bool = False) -> dict | None:
    """Metadatos del proyecto Jira (equipo, tipos, sprints…), cacheados 10 min."""
    if refresh or time.time() - _meta_cache["at"] > 600:
        try:
            _meta_cache.update(data=JiraClient().metadata(), error=None)
        except Exception as e:  # la app funciona sin Jira; solo no podrá subir
            _meta_cache.update(data=None, error=str(e))
        _meta_cache["at"] = time.time()
    return _meta_cache["data"]


def _get() -> Workspace:
    return store.get_session(WORKSPACE_ID) or store.save_session(Workspace(id=WORKSPACE_ID))


class _NoCacheStatic(StaticFiles):
    """CSS y JS de la interfaz: el navegador revalida siempre, así tras un cambio no se queda con la versión vieja."""
    async def get_response(self, path, scope):
        r = await super().get_response(path, scope)
        r.headers["Cache-Control"] = "no-cache"
        return r


app.mount("/static", _NoCacheStatic(directory=STATIC), name="static")


@app.get("/")
def index():
    # Sin caché: tras actualizar la app el navegador debe cargar la interfaz nueva, no una copia guardada
    return FileResponse(STATIC / "index.html", headers={"Cache-Control": "no-cache"})


@app.get("/api/config")
def config(refresh: bool = False):
    meta = jira_meta(refresh)
    return {
        "jira": meta,
        "jira_error": _meta_cache["error"],
        "default_provider": settings.llm_provider,
        "providers": {
            "claude_code": llm.claude_code_available(),
            "claude": bool(os.getenv("ANTHROPIC_API_KEY")),
            "ollama": True,
        },
        "claude_model": settings.claude_model,
        "ollama_model": settings.ollama_model,
        "bug_epic_redirect": _epic_redirect(),
    }


@app.get("/api/state")
def state():
    return _get()


def _run_breakdown(content: str, provider: str, filename: str | None) -> dict:
    ws = _get()
    if not content.strip():
        raise HTTPException(400, "No hay contenido que desglosar")
    try:
        note, ws.plan, added, dupes, to_close = llm.breakdown(ws.plan, ws.defaults, _fresh_meta(), content, provider, filename)
    except llm.LLMError as e:
        raise HTTPException(502, str(e))
    store.save_session(ws)
    return {"workspace": ws, "note": note, "added": added, "skipped": len(dupes), "duplicates": dupes, "to_close": to_close}


def _fresh_meta() -> dict | None:
    """Metadatos con las Historias y subtareas leídas de Jira en este momento (la caché puede tener 10 min):
    así la IA y la deduplicación ven también lo que se creó hace un rato."""
    meta = jira_meta()
    if not meta:
        return meta
    try:
        j = JiraClient()
        return {**meta, "stories": j.stories(), "recent_subtasks": j.recent_subtasks()}
    except Exception:  # sin conexión momentánea: se usa la caché
        return meta


class TextIn(BaseModel):
    text: str
    provider: str = "claude"


@app.post("/api/breakdown/text")
def breakdown_text(body: TextIn):
    return _run_breakdown(body.text, body.provider, None)


@app.get("/api/day")
def day_log(fecha: str | None = None, provider: str | None = None):
    """Texto de lo hecho ese día, con la estructura de los históricos .md de cada proyecto, para revisarlo y desglosarlo.
    Con `provider`, la IA redacta las entradas del trabajo que no quedó anotado en ningún histórico."""
    from datetime import date
    try:
        day = date.fromisoformat(fecha) if fecha else None
    except ValueError:
        raise HTTPException(400, "Fecha inválida (AAAA-MM-DD)")
    try:
        return recolector.collect(day, provider)
    except llm.LLMError as e:
        raise HTTPException(502, str(e))


@app.post("/api/breakdown/file")
async def breakdown_file(file: UploadFile, provider: str = Form("claude")):
    if Path(file.filename or "").suffix.lower() not in ALLOWED_EXT:
        raise HTTPException(400, f"{file.filename}: solo se aceptan {', '.join(sorted(ALLOWED_EXT))}")
    raw = await file.read()
    if len(raw) > 2_000_000:
        raise HTTPException(400, f"{file.filename}: máximo 2 MB")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("latin-1")
    return _run_breakdown(text, provider, file.filename)


@app.put("/api/plan")
def save_plan(plan: Plan):
    ws = _get()
    ws.plan = plan
    return store.save_session(ws)


@app.put("/api/defaults")
def save_defaults(defaults: Defaults):
    ws = _get()
    ws.defaults = defaults
    return store.save_session(ws)


@app.get("/api/sprint/{sprint_id}/issues")
def sprint_issues(sprint_id: int):
    """Incidencias de un sprint con su fecha de creación (para la gráfica de avance)."""
    try:
        return JiraClient().sprint_issues(sprint_id)
    except (JiraError, httpx.HTTPError) as e:
        raise HTTPException(502, str(e))


@app.get("/api/sprint/{sprint_id}/burnup")
def sprint_burnup(sprint_id: int, assignee: str | None = None):
    """Informe de trabajo completado (puntos creados vs. cerrados) con los datos de Jira; con assignee, el personal."""
    try:
        return JiraClient().sprint_burnup(sprint_id, assignee or None)
    except (JiraError, httpx.HTTPError) as e:
        raise HTTPException(502, str(e))


_perf_cache: dict = {"at": 0.0, "data": None}


@app.get("/api/performance")
def performance(refresh: bool = False):
    """Desempeño histórico por persona y sprint (pesado: recorre todo el proyecto; se guarda 10 minutos)."""
    if refresh or not _perf_cache["data"] or time.time() - _perf_cache["at"] > 600:
        try:
            _perf_cache["data"] = JiraClient().performance()
        except (JiraError, httpx.HTTPError) as e:
            raise HTTPException(502, str(e))
        _perf_cache["at"] = time.time()
    return _perf_cache["data"]


# ---------- Mis tareas: Historias y subtareas en Jira (lectura y edición directa) ----------

def _jira_call(fn, *args):
    try:
        return fn(*args)
    except (JiraError, httpx.HTTPError) as e:
        raise HTTPException(502, str(e))


@app.get("/api/mywork")
def my_work(account_id: str, done: bool = False):
    """Historias y subtareas asignadas a una persona, con sus Historias y épicas y el avance de cada Historia."""
    return _jira_call(JiraClient().my_work, account_id, done)


def _editable(j: JiraClient, key: str, updated: str | None, force: bool) -> dict:
    """Comprueba que la incidencia se puede tocar: las subtareas solo si las creó el usuario; las Historias sí
    (la interfaz avisa antes). Si alguien la cambió en Jira desde que se cargó, 409 con el valor actual."""
    item = _jira_call(j.get_item, key)
    if item["subtask"] and not item["mine"]:
        raise HTTPException(403, f"{key} la creó {item['creator'] or 'otra persona'}: solo puedes editar las subtareas que creaste")
    if updated and item["updated"] != updated and not force:
        raise HTTPException(409, {"message": f"{key} cambió en Jira desde que la cargaste", "current": item})
    return item


class EditIn(BaseModel):
    changes: dict
    updated: str | None = None
    force: bool = False


@app.patch("/api/issues/{key}")
def edit_issue(key: str, body: EditIn):
    j = JiraClient()
    _editable(j, key, body.updated, body.force)
    return _jira_call(j.edit_item, key, body.changes)


class StatusIn(BaseModel):
    category: str  # new | indeterminate | done
    updated: str | None = None
    force: bool = False


@app.post("/api/issues/{key}/status")
def issue_status(key: str, body: StatusIn):
    if body.category not in ("new", "indeterminate", "done"):
        raise HTTPException(400, "Estado no válido")
    j = JiraClient()
    _editable(j, key, body.updated, body.force)
    return _jira_call(j.set_status, key, body.category)


class SubtaskIn(BaseModel):
    summary: str
    assignee_id: str | None = None
    start_date: str | None = None
    due_date: str | None = None
    description: str = ""


class ItemIn(BaseModel):
    summary: str
    kind: str = "Historia"            # nombre del tipo estándar: Historia o Tarea
    epic_key: str | None = None
    sprint_id: int | None = None      # None = backlog
    assignee_id: str | None = None
    start_date: str | None = None
    due_date: str | None = None
    points: float | None = None


@app.post("/api/issues")
def create_item(body: ItemIn):
    """Crea una Historia o Tarea desde la vista Tabla; el título sigue el formato «ÉPICA - descripción»."""
    summary = body.summary.strip()
    if not summary:
        raise HTTPException(400, "Escribe un título")
    j = JiraClient()
    if body.epic_key:
        epic = next((e for e in (jira_meta() or {}).get("epics", []) if e.get("key") == body.epic_key), None)
        if epic:
            summary = llm.format_title(epic["summary"], summary)
    item = _jira_call(j.create_item, summary, body.kind, body.epic_key, body.sprint_id, body.assignee_id,
                      body.start_date, body.due_date, body.points)
    return {**item, "progress": {"done": 0, "total": 0}}


# Estado de las credenciales (sesión de Claude Code y token de Jira), para avisar antes de que fallen
_cred_cache: dict = {"at": 0.0, "data": None}


@app.get("/api/credentials")
def credentials(refresh: bool = False):
    if not refresh and _cred_cache["data"] and time.time() - _cred_cache["at"] < 600:
        return _cred_cache["data"]
    out: dict = {"claude": None, "jira": None}
    if llm.claude_code_available():
        try:
            import json as _json
            import subprocess
            p = subprocess.run([settings.claude_code_bin, "auth", "status"], capture_output=True, text=True, timeout=20)
            st = _json.loads(p.stdout)
            out["claude"] = {"logged_in": bool(st.get("loggedIn")), "expires_at": st.get("loginExpiresAt")}
        except Exception as e:  # CLI viejo sin "auth status" o salida inesperada: no se avisa
            out["claude"] = {"logged_in": None, "error": str(e)[:200]}
    jira: dict = {"ok": None, "expires": settings.jira_token_expires or None}
    if settings.jira_configured:
        try:
            JiraClient().myself()
            jira["ok"] = True
        except Exception as e:
            jira |= {"ok": False, "error": str(e)[:200]}
    out["jira"] = jira
    _cred_cache.update(at=time.time(), data=out)
    return out


@app.post("/api/issues/{key}/subtasks")
def add_subtask(key: str, body: SubtaskIn):
    if not body.summary.strip():
        raise HTTPException(400, "La subtarea necesita un título")
    j = JiraClient()
    return _jira_call(j.create_subtask, key, body.summary.strip(), body.assignee_id, body.start_date,
                      body.due_date, body.description)


class PushIn(BaseModel):
    plan: Plan
    only_ids: list[str] | None = None


@app.post("/api/push")
def push(body: PushIn):
    """Guarda el plan recibido (tal como está en pantalla) y lo sube a Jira."""
    ws = _get()
    ws.plan = body.plan
    try:
        results = JiraClient().push_plan(ws.plan, set(body.only_ids) if body.only_ids else None)
    except JiraError as e:
        store.save_session(ws)
        raise HTTPException(502, str(e))
    store.save_session(ws)
    return {"workspace": ws, "results": results}


# ---------- Reporte de errores: borrador redactado con IA → incidencia Error en Jira ----------

KINDS = ("Error", "Bug", "Mejora")
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".gif", ".webp"}
MAX_IMAGE = 10_000_000


def _epic_redirect() -> dict[str, str]:
    """Épicas viejas → épica actual del mismo proyecto (BUG_EPIC_REDIRECT), p.ej. PROYECTO/VIEJO → Proyecto."""
    pairs = [p.split(":") for p in settings.bug_epic_redirect.split(",") if p.count(":") == 1]
    return {a.strip().upper(): b.strip().upper() for a, b in pairs}


def bug_summary(bug: BugReport) -> str:
    """Título en Jira con el formato de las tareas: «PROYECTO - título diciente - Error|Bug|Mejora»."""
    title = re.sub(rf"\s+-\s+(error|bug|mejora)\s*$", "", bug.title.strip(), flags=re.I)
    project = bug.epic_name or bug.project_name  # sin épica (error suelto), el nombre de la aplicación
    return llm.format_title(project, f"{title} - {bug.kind}") if project else f"{title} - {bug.kind}"


def _set_related(bug: BugReport, other: dict | None) -> None:
    bug.related_key = other["key"] if other else None
    bug.related_summary = other["summary"] if other else None
    bug.related_status = other["status"] if other else None
    bug.related_done = bool(other and other["done"])


def _bug(bug_id: str) -> BugReport:
    bug = store.get_bug(bug_id)
    if not bug:
        raise HTTPException(404, "Ese reporte ya no existe")
    return bug


async def _save_images(files: list[UploadFile]) -> list[str]:
    """Guarda las capturas en la carpeta de adjuntos con un prefijo único; devuelve los nombres guardados."""
    names = []
    for f in files:
        if not f.filename:
            continue
        ext = Path(f.filename).suffix.lower()
        if ext not in IMAGE_EXT:
            raise HTTPException(400, f"{f.filename}: solo se aceptan imágenes ({', '.join(sorted(IMAGE_EXT))})")
        raw = await f.read()
        if len(raw) > MAX_IMAGE:
            raise HTTPException(400, f"{f.filename}: máximo 10 MB")
        settings.attachments_dir.mkdir(exist_ok=True)
        safe = re.sub(r"[^\w.-]+", "_", Path(f.filename).name)[-80:]
        name = f"{uuid.uuid4().hex[:8]}_{safe}"
        (settings.attachments_dir / name).write_bytes(raw)
        names.append(name)
    return names


def _image_path(name: str) -> Path:
    path = (settings.attachments_dir / name).resolve()
    if path.parent != settings.attachments_dir.resolve() or not path.is_file():
        raise HTTPException(404, "Captura no encontrada")
    return path


@app.get("/api/bugs")
def list_bugs():
    return store.list_bugs()


@app.post("/api/bugs")
async def new_bug(text: str = Form(...), provider: str = Form("claude_code"), epic_key: str = Form(""),
                  files: list[UploadFile] = File(default=[])):
    """Crea un borrador: la IA redacta el reporte a partir del texto. Si la IA falla, el borrador queda con el
    texto original para completarlo a mano."""
    if not text.strip():
        raise HTTPException(400, "Describe el error antes de redactarlo")
    images = await _save_images(files)
    meta = jira_meta()
    ws = _get()
    bug = BugReport(source_text=text.strip(), images=images,
                    assignee_id=ws.defaults.assignee_id or (meta or {}).get("me_id"),
                    assignee_name=ws.defaults.assignee_name or (meta or {}).get("me"))
    epics = {e["key"]: e["summary"] for e in (meta or {}).get("epics", [])}
    redirect = _epic_redirect()
    try:
        j = JiraClient()
        counts, existing = j.bugs_by_epic(), j.existing_bugs()
    except (JiraError, httpx.HTTPError):
        counts, existing = {}, []
    try:
        ai = llm.draft_bug(text.strip(), meta, provider, len(images), counts, set(redirect), existing)
        bug.title, bug.module, bug.submodule = ai.titulo.strip(), ai.modulo.strip(), ai.submodulo.strip()
        bug.project_name = ai.proyecto.strip().upper()
        bug.description, bug.expected = ai.descripcion.strip(), ai.resultado_esperado.strip()
        bug.steps = [x.strip() for x in ai.pasos if x.strip()]
        bug.recommendation, bug.message, bug.ai_note = ai.recomendacion.strip(), ai.mensaje.strip(), ai.reply
        bug.kind, bug.is_bug = ai.tipo, ai.tipo != "Mejora"
        bug.kind_reason, bug.reported_kind = ai.motivo_tipo.strip(), ai.tipo_en_reporte
        if ai.prioridad in ((meta or {}).get("priorities") or []):
            bug.priority = ai.prioridad
        if ai.epica and ai.epica.upper() in epics:
            bug.epic_key = ai.epica.upper()
        same = next((b for b in existing if b["key"] == (ai.mismo_error or "").strip().upper()), None)
        if same:  # solo claves que existen de verdad
            _set_related(bug, same)
    except llm.LLMError as e:
        bug.description, bug.ai_note = text.strip(), f"⚠️ La IA no pudo redactarlo ({e}). Complétalo a mano."
    if epic_key in epics:  # la épica elegida a mano manda sobre la de la IA
        bug.epic_key = epic_key
    bug.epic_key = redirect.get(bug.epic_key, bug.epic_key)
    bug.epic_name = epics.get(bug.epic_key) if bug.epic_key else None
    return store.save_bug(bug)


class BugIn(BaseModel):
    title: str = ""
    epic_key: str | None = None
    module: str = ""
    submodule: str = ""
    description: str = ""
    steps: list[str] = []
    expected: str = ""
    recommendation: str = ""
    message: str = ""
    priority: str | None = None
    assignee_id: str | None = None
    story_points: float | None = None
    related_key: str | None = None  # el usuario puede quitar el vínculo («no es el mismo error»)
    kind: str = "Error"
    project_name: str = ""


def _apply(bug: BugReport, body: BugIn) -> BugReport:
    if bug.status != "borrador":
        raise HTTPException(409, f"Este reporte ya se creó en Jira como {bug.jira_key}: edítalo allí")
    meta = jira_meta() or {}
    epics = {e["key"]: e["summary"] for e in meta.get("epics", [])}
    users = {u["accountId"]: u["displayName"] for u in meta.get("users", [])}
    if body.kind not in KINDS:
        raise HTTPException(400, f"Tipo no válido: {body.kind}")
    related = (body.related_key or "").strip().upper() or None
    for k, v in body.model_dump(exclude={"related_key"}).items():
        setattr(bug, k, v.strip() if isinstance(v, str) else v)
    if related != bug.related_key:
        _set_related(bug, None)
        if related:
            try:
                _set_related(bug, JiraClient().bug_state(related))
            except (JiraError, httpx.HTTPError) as e:
                raise HTTPException(400, f"No encuentro {related} en Jira: {e}")
    bug.steps = [x.strip() for x in body.steps if x.strip()]
    bug.epic_key = _epic_redirect().get(body.epic_key or "", body.epic_key or None)
    bug.epic_name = epics.get(bug.epic_key, bug.epic_name if bug.epic_key else None)
    bug.assignee_name = users.get(bug.assignee_id) if bug.assignee_id else None
    return bug


@app.put("/api/bugs/{bug_id}")
def save_bug(bug_id: str, body: BugIn):
    return store.save_bug(_apply(_bug(bug_id), body))


@app.delete("/api/bugs/{bug_id}")
def delete_bug(bug_id: str):
    """Descarta un borrador (los creados en Jira se quitan solo de la lista; la incidencia sigue en Jira)."""
    bug = _bug(bug_id)
    for name in bug.images:
        (settings.attachments_dir / name).unlink(missing_ok=True)
    store.delete_bug(bug_id)
    return {"ok": True}


@app.post("/api/bugs/{bug_id}/images")
async def add_bug_images(bug_id: str, files: list[UploadFile] = File(...)):
    bug = _bug(bug_id)
    if bug.status != "borrador":
        raise HTTPException(409, "Este reporte ya está en Jira: adjunta allí las capturas nuevas")
    bug.images += await _save_images(files)
    return store.save_bug(bug)


@app.delete("/api/bugs/{bug_id}/images/{name}")
def remove_bug_image(bug_id: str, name: str):
    bug = _bug(bug_id)
    if name in bug.images and bug.status == "borrador":
        bug.images.remove(name)
        (settings.attachments_dir / name).unlink(missing_ok=True)
    return store.save_bug(bug)


@app.get("/api/bugs/images/{name}")
def bug_image(name: str):
    return FileResponse(_image_path(name))


@app.post("/api/bugs/{bug_id}/jira")
def bug_to_jira(bug_id: str, body: BugIn):
    """Guarda lo que hay en pantalla y crea el error en Jira."""
    bug = _apply(_bug(bug_id), body)
    if not bug.title:
        raise HTTPException(400, "El reporte necesita un título")
    bug.project_name = bug.project_name.upper()
    if not bug.epic_key and not bug.project_name:  # puede ir suelto (sin épica), pero el título lleva el proyecto
        raise HTTPException(400, "Elige la épica o escribe el nombre del proyecto para el título")
    j = JiraClient()
    # Regla de errores: repetir solo si el anterior está cerrado. Se mira el estado en Jira en este momento.
    if bug.related_key:
        _set_related(bug, _jira_call(j.bug_state, bug.related_key))
    store.save_bug(bug)
    if bug.related_key and not bug.related_done:
        raise HTTPException(409, f"Este error ya está reportado y abierto en {bug.related_key} «{bug.related_summary}» "
                                 f"({bug.related_status}): no se crea otro. Si no es el mismo, quita el vínculo.")
    summary = bug_summary(bug)
    if not bug.related_key:  # última red: un error abierto con un título casi igual
        open_bugs = [{**b, "parent": b["epic"]} for b in _jira_call(j.existing_bugs) if not b["done"]]
        same = find_duplicate(bug.title, bug.epic_key, open_bugs)  # sin prefijo: en Jira suele ir «INTRANET - …»
        if same:
            raise HTTPException(409, f"Ya hay un error abierto casi igual: {same['key']} «{same['summary']}» "
                                     f"({same['status']}). Si es otro fallo, cambia el título.")
    paths = [settings.attachments_dir / n for n in bug.images if (settings.attachments_dir / n).is_file()]
    res = _jira_call(j.create_bug, bug, summary, _get().defaults, paths)
    bug.status, bug.jira_key, bug.jira_summary = "creado", res["key"], summary
    store.save_bug(bug)
    return {"bug": bug, **res}
