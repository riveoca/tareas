"""Desglose de tareas con Claude o con una IA local (Ollama)."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
from datetime import date
from typing import TypeVar

import anthropic
import httpx
from pydantic import BaseModel, ValidationError

from . import dedup
from .config import settings
from .models import AIDayLog, AIBug, AIResult, Defaults, Epic, Plan, Task, default_due_date, default_start_date

SYSTEM_PROMPT = """Eres un asistente de gestión de proyectos ágil (Scrum en Jira). Recibes lo que alguien hizo \
o tiene que hacer (un texto escrito a mano o un archivo de memoria / registro de cambios) y lo registras en Jira.

Metodología del equipo: el jefe de proyecto planifica cada proyecto en Microsoft Planner; cada tarea del Planner tiene \
en Jira una HISTORIA espejo (dentro de la épica del proyecto, con los story points). El trabajo concreto de cada \
persona se registra como SUBTAREAS (1 punto cada una) de esas Historias. Tu trabajo es repartir lo que dice el texto entre \
las Historias que le correspondan: crear las subtareas nuevas en la Historia más acorde y marcar como hechas las \
subtareas planificadas que el texto da por terminadas.

Cómo hacerlo, en este orden:
1. Separa el texto en trabajos (entregables) y decide para cada uno si ya se HIZO o está POR HACER.
2. HISTORIA: para cada trabajo elige en <historias_existentes> la Historia más acorde y pon su clave en "historia".
  · Compara el QUÉ (funcionalidad, flujo, pantalla, servicio, entregable) con el título y la "descripcion" de cada \
Historia, aunque estén redactados distinto; primero filtra por proyecto ("epica") y luego elige la más específica \
(p.ej. un ajuste del despliegue del asistente va en la Historia de despliegue de la épica del asistente, no en la de \
otro proyecto ni en una genérica de "ajustes").
  · Si hay empate, prefiere la Historia cuyo "responsable" es la persona que hizo el trabajo (\
<persona_que_registra> o la que nombre el texto), luego la que esté "En curso", y luego la que ya tenga subtareas \
parecidas.
  · Un trabajo que toca dos Historias se parte en una subtarea por Historia (cada parte en la suya); nunca una \
subtarea que mezcle dos Historias.
  · Si un trabajo no encaja de verdad en ninguna Historia, deja "historia" en null (se subirá como tarea suelta de \
la épica) y en "reply" nómbralo y sugiere la Historia que habría que crear en el Planner. No fuerces una Historia que \
no corresponde solo por estar en el mismo proyecto.
3. YA PLANIFICADO: mira las "subtareas" de esa Historia. Si el trabajo HECHO equivale a una subtarea abierta \
("hecha": false), aunque esté redactada distinto, no la crees: pon su clave en "cerrar". Si equivale a una que ya \
está hecha, o a una "en la lista, sin subir", omítelo. Solo claves que aparezcan en <historias_existentes>.
4. Lo que quede son subtareas NUEVAS: crea cada una con las reglas de abajo.

Reglas:
- done: true si el texto dice que el trabajo ya se hizo (pasado: "hice", "corregí", "quedó listo", un registro de
  cambios); false si es algo por hacer o planificado.
- Las épicas son los PROYECTOS. Agrupa las tareas en "epics" por proyecto. Si la tarea tiene Historia, su épica es la \
de la Historia: usa su "id_epica" y el nombre exacto de su "epica". Sin Historia: si el proyecto coincide con una \
épica existente (aunque se escriba distinto), usa el id y el nombre EXACTO de esa épica; si no existe, crea una épica \
nueva (id null) cuyo nombre sea el nombre del proyecto en MAYÚSCULAS.
- Título de cada tarea con este formato exacto:
  NOMBRE DEL PROYECTO - descripción breve de la tarea - info adicional si es necesaria
  · NOMBRE DEL PROYECTO = el nombre exacto de su épica.
  · descripción breve = un título DICIENTE: que cualquier persona del equipo (también alguien no técnico, como \
un jefe de proyecto) entienda qué se hizo y para qué, sin abrir la tarea. Estructura: verbo en infinitivo + qué \
cosa + para qué o con qué resultado. Entre 6 y 14 palabras. Evita que el título sea solo un nombre de archivo, \
función o comando; nombra la funcionalidad o el problema que resuelve.
  · info adicional = solo si aporta (componente, archivo, cliente, ticket, entorno…); si no, omite ese tramo y su guion.
  Ejemplos buenos:
    "META - WHATSAPP - Configurar webhook para recibir mensajes entrantes de clientes"
    "ASISTENTE_IA - Corregir respuesta vacía del chat cuando falla la consulta al modelo - producción"
    "Flujos QA - SIGE - Hacer que el runner detecte todos los tests agregando __init__.py - paquetes de tests"
  Ejemplos malos (poco dicientes): "Agregar __init__.py", "Fix webhook", "Ajustes varios", "Actualizar archivo".
- TAMAÑO DE TAREA (lo más importante): cada subtarea es un ENTREGABLE con sentido propio, \
de unas pocas horas hasta un día de trabajo (vale 1 punto; lo pone la app). Piensa "¿esto lo pondría un jefe de proyecto como una línea en su \
planificación?". Si no, es demasiado pequeño y va dentro de otra tarea.
  · Una tarea = un resultado que se puede revisar (una funcionalidad, una corrección, una integración, un informe, \
una configuración completa…), NO cada paso o acción suelta para conseguirlo.
  · Los pasos intermedios de un mismo resultado (analizar, crear el archivo, codificar, probar, ajustar, subir) van \
JUNTOS en una sola tarea y se detallan como viñetas en su "description". Solo sepáralos si cada uno es un trabajo \
considerable por sí mismo (p.ej. una batería de pruebas grande, un despliegue complejo).
  · Cambios pequeños relacionados (renombrar, mover archivos, ajustes de formato, pequeños fixes sobre lo mismo, \
actualizar dependencias, comentarios) se AGRUPAN en una única tarea; nunca una tarea por cada uno.
  · Divide solo cuando un trabajo es claramente de varios días; entonces pártelo por partes funcionales \
(p.ej. "backend del login", "pantalla del login"), no por pasos mecánicos.
  · No inventes trabajo que el texto no menciona ni implica: nada de tareas genéricas de "documentar", "probar" o \
"desplegar" si el texto no las nombra.
  · Mejor pocas tareas con sentido que muchas triviales. Como referencia, un día de trabajo descrito en un registro \
suele dar 1-4 tareas, no 10.
- story_points: null siempre (la app pone 1 punto a cada subtarea).
- description: el detalle de lo hecho o por hacer (usa "- " para viñetas); aquí van los pasos concretos.
- SIN REPETICIONES: antes de responder, revisa tu lista. Si dos tareas describen el mismo trabajo con otras \
palabras, se solapan, o una es parte de otra, fusiónalas en una. Tampoco repitas tareas que ya existen en \
<epicas_existentes>, aunque estén redactadas distinto. EXCEPCIÓN: si el texto da varios números de servicio, \
ticket u orden (p.ej. "servicios 40286 y 40285"), cada número es una tarea distinta: no las fusiones y pon el número \
en el título.
- issue_type: solo uno de los tipos estándar disponibles (normalmente el equivalente a "Tarea"); si va en una Historia
  da igual cuál (se sube como subtarea).
- assignee: nombre exacto de un miembro del equipo SOLO si el texto nombra a esa persona (p.ej. "Ana hizo…"); \
si está en primera persona o no se indica, null.
- start_date / due_date: siempre null (las fechas se asignan desde la configuración de la app).
- En "reply" resume en 1-2 frases lo desglosado y cualquier duda (p.ej. si no quedó claro el proyecto).
Responde en español."""


class LLMError(Exception):
    pass


T = TypeVar("T", bound=BaseModel)


def _context_text(plan: Plan, meta: dict | None, content: str | None, defaults: Defaults | None = None) -> str:
    meta = meta or {}
    person = (defaults.assignee_name if defaults else None) or meta.get("me") or "(desconocida)"
    team = [u["displayName"] for u in meta.get("users", [])]
    types = [t["name"] for t in meta.get("issue_types", []) if t.get("level") == 0] or ["Task", "Story", "Bug"]
    existing = [
        {"id": e.id, "epica_proyecto": e.summary, "tareas": [t.summary for t in e.tasks][-30:]}
        for e in plan.epics
    ]
    in_plan = {e.jira_key for e in plan.epics if e.jira_key}
    existing += [{"id": f"jira:{je['key']}", "epica_proyecto": je["summary"], "tareas": []}
                 for je in meta.get("epics", []) if je["key"] not in in_plan]
    # Historias abiertas (espejo del Planner) con sus subtareas y las que ya están en el plan sin subir
    pending = {}
    for e in plan.epics:
        for t in e.tasks:
            if t.parent_key and not t.jira_key:
                pending.setdefault(t.parent_key, []).append({"clave": None, "titulo": t.summary, "hecha": t.done,
                                                             "nota": "en la lista, sin subir"})
    stories = [{"clave": h["key"], "historia": h["summary"], "descripcion": h.get("description") or None,
                "epica": h["epic"], "id_epica": f"jira:{h['epic_key']}", "estado": h.get("status"),
                "responsable": h["assignee"],
                "subtareas": [{"clave": st["key"], "titulo": st["summary"], "hecha": st["done"]} for st in h["subtasks"]]
                + pending.get(h["key"], [])}
               for h in meta.get("stories", []) if h.get("epic_key")]
    body = f"""Fecha de hoy: {date.today().isoformat()}

<proyecto_jira>
Tipos de incidencia estándar disponibles: {', '.join(types)}
Miembros del equipo: {', '.join(team) or '(desconocidos: usa null)'}
</proyecto_jira>

<persona_que_registra>{person}</persona_que_registra>

<epicas_existentes (proyectos)>
{json.dumps(existing, ensure_ascii=False, indent=1) if existing else '(ninguna)'}
</epicas_existentes (proyectos)>

<historias_existentes>
{chr(10).join(json.dumps(h, ensure_ascii=False) for h in stories) if stories else '(ninguna: todas las tareas van con historia null)'}
</historias_existentes>
"""
    if content is not None:
        body += f"\n<trabajo_a_desglosar>\n{content}\n</trabajo_a_desglosar>\n"
    else:
        body += "\nDesglosa el trabajo del documento adjunto.\n"
    return body


# ---------------- Llamada genérica con salida estructurada ----------------

def _ask_claude(system: str, text: str, schema: type[T], document: tuple[str, str] | None) -> T:
    client = anthropic.Anthropic()
    blocks: list[dict] = []
    if document:
        blocks.append({"type": "document", "title": document[0],
                       "source": {"type": "text", "media_type": "text/plain", "data": document[1]}})
    blocks.append({"type": "text", "text": text})

    kwargs: dict = {}
    if settings.claude_fallbacks:
        kwargs = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": settings.claude_fallbacks}

    try:
        with client.beta.messages.stream(
            model=settings.claude_model,
            max_tokens=64000,
            system=system,
            messages=[{"role": "user", "content": blocks}],
            thinking={"type": "adaptive"},
            output_config={"effort": settings.claude_effort},
            output_format=schema,
            **kwargs,
        ) as stream:
            message = stream.get_final_message()
    except anthropic.AuthenticationError:
        raise LLMError("API key de Anthropic inválida o ausente (ANTHROPIC_API_KEY en .env)")
    except anthropic.RateLimitError:
        raise LLMError("Límite de uso de la API de Claude alcanzado; reintenta en un momento")
    except anthropic.BadRequestError as e:
        raise LLMError(f"Petición rechazada por la API de Claude: {e.message}")
    except anthropic.APIStatusError as e:
        raise LLMError(f"Error de la API de Claude ({e.status_code}): {e.message}")
    except anthropic.APIConnectionError:
        raise LLMError("No se pudo conectar con la API de Claude")

    if message.stop_reason == "refusal":
        raise LLMError("Claude rechazó la petición")
    if message.stop_reason == "max_tokens":
        raise LLMError("La respuesta de Claude se cortó por longitud; divide el texto")
    if message.parsed_output is None:
        raise LLMError("Claude no devolvió una respuesta válida")
    return message.parsed_output


def claude_code_available() -> bool:
    return shutil.which(settings.claude_code_bin) is not None


def _ask_claude_code(system: str, text: str, schema: type[T]) -> T:
    """Usa el CLI `claude` en modo no interactivo con la sesión de tu cuenta (Pro/Team/Enterprise)."""
    if not claude_code_available():
        raise LLMError("No se encontró Claude Code (comando 'claude'). Instálalo e inicia sesión con tu cuenta.")
    cmd = [
        settings.claude_code_bin, "-p",
        "--output-format", "json",
        "--json-schema", json.dumps(schema.model_json_schema()),
        "--system-prompt", system,
        "--tools", "",
        "--no-session-persistence",
    ]
    if settings.claude_code_model:
        cmd += ["--model", settings.claude_code_model]
    try:
        # cwd temporal: que no cargue CLAUDE.md ni configuración de ningún proyecto
        proc = subprocess.run(cmd, input=text, capture_output=True, text=True,
                              timeout=600, cwd=tempfile.gettempdir())
    except subprocess.TimeoutExpired:
        raise LLMError("Claude Code tardó demasiado (más de 10 min)")
    try:
        out = json.loads(proc.stdout)
    except json.JSONDecodeError:
        err = (proc.stderr or proc.stdout).strip()[:400]
        if "login" in err.lower() or "auth" in err.lower():
            raise LLMError("Claude Code no tiene sesión iniciada: ejecuta 'claude' en una terminal y haz /login")
        raise LLMError(f"Claude Code falló: {err or 'sin salida'}")
    if out.get("is_error"):
        if any(w in str(out.get("result", "")).lower() for w in ("authenticat", "oauth", "login")):
            raise LLMError("La sesión de Claude Code caducó: ejecuta 'claude' en una terminal, haz /login y vuelve a intentarlo")
        raise LLMError(f"Claude Code devolvió un error: {str(out.get('result'))[:400]}")
    data = out.get("structured_output")
    try:
        return schema.model_validate(data) if data is not None else schema.model_validate_json(out.get("result", ""))
    except ValidationError as e:
        raise LLMError(f"Claude Code no devolvió una respuesta válida: {e.errors()[:3]}")


def _ask_ollama(system: str, text: str, schema: type[T]) -> T:
    payload = {
        "model": settings.ollama_model,
        "stream": False,
        "format": schema.model_json_schema(),
        "options": {"temperature": 0.2, "num_ctx": 16384},
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": text}],
    }
    try:
        r = httpx.post(f"{settings.ollama_url}/api/chat", json=payload, timeout=600)
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise LLMError(f"No se pudo usar Ollama en {settings.ollama_url}: {e}")
    raw = r.json().get("message", {}).get("content", "")
    try:
        return schema.model_validate_json(raw)
    except ValidationError as e:
        raise LLMError(f"La IA local devolvió un JSON no válido: {e.errors()[:3]}")


def _ask(provider: str, system: str, text: str, schema: type[T], document: tuple[str, str] | None = None) -> T:
    """Pide a la IA elegida una respuesta con el esquema `schema`. `document` = (nombre, contenido) de un archivo:
    a Claude por API va como documento aparte; a los demás, delante del texto."""
    if provider == "claude":
        return _ask_claude(system, text, schema, document)
    if document:
        text = f'Archivo "{document[0]}":\n{document[1]}\n\n{text}'
    if provider == "claude_code":
        return _ask_claude_code(system, text, schema)
    return _ask_ollama(system, text, schema)


# ---------------- Entrada común ----------------

def breakdown(plan: Plan, defaults: Defaults, meta: dict | None, content: str,
              provider: str, filename: str | None = None) -> tuple[str, Plan, int, list[dict], list[dict]]:
    """Desglosa `content` y añade las tareas nuevas al plan.
    Devuelve (resumen, plan, nº tareas nuevas, repetidas omitidas, subtareas existentes que ya se hicieron)."""
    if filename and provider == "claude":  # por API el archivo va como documento aparte
        result = _ask(provider, SYSTEM_PROMPT, _context_text(plan, meta, None, defaults), AIResult, (filename, content))
    else:
        text = f'Archivo "{filename}":\n{content}' if filename else content
        result = _ask(provider, SYSTEM_PROMPT, _context_text(plan, meta, text, defaults), AIResult)
    added, dupes = _add_to_plan(result, plan, defaults, meta)
    return result.reply, plan, added, dupes, _to_close(result, meta)


def _to_close(result: AIResult, meta: dict | None) -> list[dict]:
    """Subtareas abiertas que el texto da por hechas, solo si existen de verdad (la IA no puede inventar claves)."""
    subs = {st["key"]: (h, st) for h in (meta or {}).get("stories", []) for st in h["subtasks"] if not st["done"]}
    out, seen = [], set()
    for key in result.cerrar:
        key = key.strip().upper()
        if key in subs and key not in seen:
            seen.add(key)
            h, st = subs[key]
            out.append({"key": key, "summary": st["summary"], "story_key": h["key"], "story": h["summary"]})
    return out


def _norm(text: str) -> str:
    return re.sub(r"[\W_]+", " ", text.lower()).strip()


def format_title(epic_name: str, summary: str) -> str:
    """Garantiza el formato "PROYECTO - descripción - info": el primer tramo es el nombre exacto de la épica."""
    parts = [p.strip() for p in re.split(r"\s+-\s+", summary.strip()) if p.strip()]
    target = _norm(epic_name)
    for k in range(1, len(parts) + 1):  # el nombre de la épica puede contener " - " (p.ej. "META - WHATSAPP")
        if _norm(" - ".join(parts[:k])) == target:
            parts = parts[k:]
            break
    return " - ".join([epic_name.strip(), *parts]) if parts else epic_name.strip()


def _add_to_plan(result: AIResult, plan: Plan, defaults: Defaults, meta: dict | None) -> tuple[int, list[dict]]:
    """Añade al plan las tareas de la IA. Devuelve (nº añadidas, repetidas omitidas con la incidencia que ya existe)."""
    users = {u["displayName"].strip().lower(): u for u in (meta or {}).get("users", [])}
    epics_by_id = {e.id: e for e in plan.epics}
    epics_by_name = {_norm(e.summary): e for e in plan.epics}
    jira_epics = {je["key"]: je for je in (meta or {}).get("epics", [])}
    jira_by_name = {_norm(je["summary"]): je for je in jira_epics.values()}
    by_key = {e.jira_key: e for e in plan.epics if e.jira_key}

    def linked_epic(je: dict) -> Epic:
        """Épica del plan que representa una épica existente de Jira (se crea si hace falta)."""
        if je["key"] not in by_key:
            e = Epic(summary=je["summary"], jira_key=je["key"], linked=True)
            plan.epics.append(e)
            by_key[e.jira_key] = epics_by_id[e.id] = epics_by_name[_norm(e.summary)] = e
        return by_key[je["key"]]

    stories = {h["key"]: h for h in (meta or {}).get("stories", [])}
    sub_type = next((t["name"] for t in (meta or {}).get("issue_types", []) if t.get("level") == -1), "Subtarea")
    existing = {_norm(t.summary) for e in plan.epics for t in e.tasks}
    # Contra qué se comparan las subtareas nuevas: las de Jira (Historias abiertas y las recientes de cualquier
    # Historia, también cerradas) y las de la lista que aún no se subieron
    pool = {st["key"]: {"key": st["key"], "summary": st["summary"], "parent": h["key"]}
            for h in stories.values() for st in h["subtasks"]}
    pool |= {st["key"]: st for st in (meta or {}).get("recent_subtasks", [])}
    pool = list(pool.values()) + [{"key": None, "summary": t.summary, "parent": t.parent_key}
                                  for e in plan.epics for t in e.tasks if not t.jira_key]
    added, dupes = 0, []
    for ae in result.epics:
        if not ae.tasks:
            continue
        # Épica = proyecto: por id, por nombre en la lista, o por nombre/clave entre las épicas de Jira
        name = _norm(ae.summary)
        epic = epics_by_id.get(ae.id or "") or epics_by_name.get(name)
        if epic is None:
            je = jira_epics.get((ae.id or "").removeprefix("jira:")) or jira_by_name.get(name)
            if je:
                epic = linked_epic(je)
        for at in ae.tasks:
            story = stories.get((at.historia or "").strip().upper())
            if epic is None and not (story and story.get("epic_key")):
                # Épica nueva: solo se crea si alguna tarea suelta la necesita (las de Historia van a la de su Historia)
                epic = Epic(summary=ae.summary.strip(), description=ae.description)
                plan.epics.append(epic)
                epics_by_id[epic.id] = epic
                epics_by_name[name] = epic
            t_epic = epic
            if story and story.get("epic_key") and (epic is None or story["epic_key"] != epic.jira_key):
                # La Historia manda: la subtarea va en la épica de su Historia
                t_epic = linked_epic(jira_epics.get(story["epic_key"])
                                     or {"key": story["epic_key"], "summary": story["epic"] or story["epic_key"]})
            title = format_title(t_epic.summary, at.summary)
            key = _norm(title)
            if key == _norm(t_epic.summary):  # vacía
                continue
            same = dedup.find_duplicate(title, story["key"] if story else None, pool, t_epic.summary)
            if key in existing or same:
                dupes.append({"summary": title, "key": (same or {}).get("key"), "existing": (same or {}).get("summary", title),
                              "parent": (same or {}).get("parent")})
                continue
            existing.add(key)
            pool.append({"key": None, "summary": title, "parent": story["key"] if story else None})
            # Responsable: la persona del equipo que nombre el texto; si no nombra a nadie, la de Configuración.
            # Sprint y fechas: los de Configuración; fechas vacías = hoy / último día del mes.
            user = users.get((at.assignee or "").strip().lower())
            if user:
                assignee_id, assignee_name = user["accountId"], user["displayName"]
            else:
                assignee_id, assignee_name = defaults.assignee_id, defaults.assignee_name
            # Con Historia: subtarea de 1 punto y sin sprint (hereda el de la Historia). Sin Historia: tarea suelta como antes.
            t_epic.tasks.append(Task(
                summary=title, description=at.description, issue_type=sub_type if story else at.issue_type,
                story_points=1 if story else settings.task_story_points, labels=at.labels,
                assignee_id=assignee_id, assignee_name=assignee_name,
                sprint_id=None if story else defaults.sprint_id, sprint_name=None if story else defaults.sprint_name,
                start_date=defaults.start_date or default_start_date(),
                due_date=defaults.due_date or default_due_date(),
                parent_key=story["key"] if story else None, parent_summary=story["summary"] if story else None,
                done=at.done,
            ))
            added += 1
    return added, dupes


# ---------------- Reporte de errores ----------------

BUG_PROMPT = """Eres un analista de QA. Recibes, escrito por alguien del equipo (a veces con prisa, con capturas de \
mensajes, trazas o registros pegados), un error encontrado en una aplicación. Redactas el reporte que se creará en \
Jira como incidencia de tipo Error, con el formato que usa el equipo.

Reglas:
- Todo en español, claro para cualquiera del equipo. No traduzcas identificadores técnicos (rutas, funciones, URLs).
- No inventes: ni pasos, ni usuarios, ni datos que el texto no dé. Si falta algo importante (cómo reproducirlo, en \
qué pantalla, con qué usuario), dilo en "reply" y deja el campo vacío o con lo que se sepa.
- titulo: DICIENTE, que cualquiera del equipo entienda qué falla y dónde sin abrirlo: qué falla + en qué pantalla o \
acción, 5 a 14 palabras (p.ej. "Error 500 al editar un artículo del inventario"). Sin el nombre del proyecto ni el \
tipo: la app arma "PROYECTO - título - Error|Bug|Mejora".
- epica: la épica del PROYECTO o aplicación donde ocurre el fallo, elegida de <epicas> (p.ej. un fallo de la \
intranet va en la épica de la intranet; uno del rastreo o el seguimiento de envíos, en la de seguimiento). \
También pon en "proyecto" el nombre corto de la aplicación en MAYÚSCULAS (PORTAL, CRM, FACTURACION…): con épica o sin \
ella, porque si no hay épica es el primer tramo del título. Nunca una épica de pruebas, QA o automatización aunque el fallo lo haya encontrado una prueba. Si hay varias épicas \
del mismo proyecto, la que ya tiene más "errores_registrados". null si el texto no permite saber el proyecto.
- modulo / submodulo: módulo y pantalla o acción (p.ej. "Horas extras" / "Registrar").
- descripcion: qué hace el usuario y qué responde el sistema.
- pasos: los pasos para reproducirlo, uno por elemento.
- mensaje: el mensaje de error, código HTTP o traza tal cual aparecen en el texto (recorta trazas muy largas a las \
líneas que importan).
- prioridad: una de <prioridades> según el impacto (bloquea el trabajo / afecta datos = alta; molesto pero se puede \
seguir = media; cosmético = baja).
- tipo: lo decides TÚ con los hechos, no con la palabra que use quien reporta. La gente escribe "BUG", "error" o \
"falla" sin distinguir; anota esa palabra en "tipo_en_reporte" y no la uses para decidir. Razona en "motivo_tipo" \
antes de elegir: (1) qué intentaba hacer el usuario, (2) si lo logró, (3) qué salió mal. Así clasifica el equipo:
  · Error: la acción NO se puede completar: error 500, excepción o pantalla de error, no guarda, no carga, no exporta, \
no abre, un botón u opción que no hace nada, un archivo que se genera vacío o roto.
  · Bug: la acción SÍ se completa (o el sistema bloquea bien lo que debe bloquear) pero se comporta mal: datos \
inconsistentes o duplicados, mensajes técnicos, sin formato o en inglés, información interna expuesta (SQL, \
tablas, rutas), permisos indebidos (deja ver o tocar lo ajeno), fallos visuales, lentitud, esperas o alertas \
incorrectas.
  · Mejora: no es un fallo, sino una recomendación o algo que falta construir.
  Casos dudosos resueltos:
  · "BUG: el botón Agregar documento no hace nada" → Error (la acción no se completa, aunque diga BUG).
  · "Al exportar, el archivo sale vacío" → Error (la exportación no entrega lo que debe).
  · "Al poner fecha fin menor a la inicial sale la alerta en inglés" → Bug (la validación funciona; falla el mensaje).
  · "Al importar, las filas malas muestran el error SQL completo" → Bug (las buenas se importan y las malas se \
rechazan, que es lo correcto; lo malo es exponer el error).
  · "No deja guardar: pide un campo emp_id que no está en el formulario" → Error (no se puede guardar), aunque el \
mensaje además salga en inglés.
  · "Error 500 al abrir la edición" → Error.  "Deja ver documentos de otros colaboradores" → Bug.
  Si dudas, mira cómo clasificó el equipo errores parecidos en <errores_existentes> (campo "tipo").
- mismo_error: si el fallo ya está en <errores_existentes> (mismo proyecto, misma pantalla o acción y misma causa o \
síntoma, aunque esté redactado distinto), su clave; si hay varios, el más reciente. Un fallo parecido en otra \
pantalla o con otra causa NO es el mismo. Pon la clave esté abierto o cerrado: la app decide (abierto = duplicado, \
no se crea; cerrado = reincidencia, se crea enlazado). Si no hay ninguno, null."""


DAY_PROMPT = """Recibes el material de un día de trabajo, por proyecto: las entradas de su histórico de cambios
(escritas para el propio equipo, con nombres de archivos, funciones y rutas) o, si no las hay, los pedidos que el
usuario le hizo a su asistente con los resultados en orden, y los commits. Escribe el registro de lo que se hizo ese
día para alguien que NO conoce el código ni vio la conversación (un jefe que lee Jira), con la estructura de un
histórico: título, qué se hizo, por qué y qué quedó pendiente.

Cada entrada debe entenderse sola:
- Di qué es cada cosa con palabras del negocio y nombra el producto o módulo (p. ej. «el chatbot de WhatsApp de
  seguimiento de envíos», «el formato maestro de pruebas QA»). Nada de nombres de archivos, rutas, funciones, variables,
  endpoints, hashes ni ramas; nada de cifras de tests, versiones o tiempos salvo que sean el resultado del trabajo.
- Nada que dependa de lo anterior: ni «las mejoras 4, 5 y 6», ni «el punto 1», ni «el nuevo libro», ni «lo de antes»,
  ni «pedido del usuario». Si algo se rehízo o corrigió varias veces, una sola entrada con el resultado final.
- `por_que` es la razón de negocio o el problema que resuelve; si el material solo dice que alguien lo pidió, déjalo vacío.
- Solo trabajo hecho: preguntas, consultas, intentos sin resultado y charla no son entradas.
- Una entrada por entregable con sentido propio; junta los detalles menores del mismo tema.
- No inventes nada que no esté en el material. Español claro, frases cortas."""


def draft_day(material: str, provider: str) -> AIDayLog:
    """Entradas del día, entendibles sin contexto, a partir de los históricos y las sesiones de cada proyecto."""
    return _ask(provider, DAY_PROMPT, material, AIDayLog)


def draft_bug(text: str, meta: dict | None, provider: str, images: int = 0, bug_counts: dict | None = None,
              hidden: set[str] = frozenset(), existing: list[dict] | None = None) -> AIBug:
    meta, bug_counts = meta or {}, bug_counts or {}
    epics = [{"clave": e["key"], "proyecto": e["summary"], "errores_registrados": bug_counts.get(e["key"], 0)}
             for e in meta.get("epics", []) if e["key"] not in hidden]
    body = f"""Fecha de hoy: {date.today().isoformat()}

<epicas>
{json.dumps(epics, ensure_ascii=False) if epics else '(ninguna)'}
</epicas>

<prioridades>{', '.join(meta.get("priorities") or []) or '(sin datos: usa null)'}</prioridades>

<errores_existentes>
{chr(10).join(json.dumps({"clave": b["key"], "titulo": b["summary"], "tipo": b.get("kind"), "epica": b["epic"],
                          "estado": b["status"]},
                         ensure_ascii=False) for b in existing or []) or '(ninguno)'}
</errores_existentes>

<reporte>
{text}
</reporte>
"""
    if images:
        body += f"\nQuien lo reporta adjuntó {images} captura(s) de pantalla como evidencia (no las ves).\n"
    return _ask(provider, BUG_PROMPT, body, AIBug)
