"""Modelos de datos: lo que devuelve la IA y lo que se guarda/edita en la app."""
from __future__ import annotations

import calendar
import uuid
from datetime import date

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


# ---------- Salida estructurada de la IA ----------

class AITask(BaseModel):
    model_config = ConfigDict(extra="forbid")

    summary: str = Field(description="Título corto y accionable de la tarea")
    description: str = Field(description="Detalle de lo realizado / criterios de aceptación")
    issue_type: str = Field(description="Uno de los tipos de incidencia disponibles en el proyecto")
    story_points: float | None = Field(description="Estimación en story points (1,2,3,5,8,13) o null")
    assignee: str | None = Field(description="Nombre exacto de un miembro del equipo si el texto lo indica, o null")
    start_date: str | None = Field(description="Fecha de inicio YYYY-MM-DD si el texto la indica, o null")
    due_date: str | None = Field(description="Fecha de fin YYYY-MM-DD si el texto la indica, o null")
    labels: list[str] = Field(description="Etiquetas sin espacios")
    historia: str | None = Field(description="Clave de la Historia existente (p.ej. PROJ-123) a la que pertenece como "
                                              "subtarea, o null si no encaja en ninguna")
    done: bool = Field(description="true si el texto dice que el trabajo ya está hecho; false si está por hacer")


class AIEpic(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str | None = Field(description="id de una épica existente si las tareas pertenecen a ella; null si es nueva")
    summary: str
    description: str
    tasks: list[AITask]


class AIResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reply: str = Field(description="Resumen breve (1-2 frases) de lo desglosado")
    cerrar: list[str] = Field(description="Claves de subtareas YA EXISTENTES (abiertas) en <historias_existentes> que el "
                                          "texto dice que ya se hicieron; no se crean de nuevo")
    epics: list[AIEpic] = Field(description="Solo las tareas NUEVAS, agrupadas por épica")



class AIDayEntry(BaseModel):
    """Entrada del registro del día redactada por la IA: se entiende sin el código ni la conversación."""
    model_config = ConfigDict(extra="forbid")

    proyecto: str = Field(description="Carpeta del proyecto, exactamente como viene en el material")
    titulo: str = Field(description="Título corto y diciente del cambio, entendible sin la conversación")
    que: str = Field(description="Qué se hizo, con palabras del negocio y sin nombres de archivos ni funciones, en 1-3 frases")
    por_que: str = Field(description="Razón de negocio o problema que resuelve, en una frase; vacío si solo consta que alguien lo pidió")
    pendiente: str = Field(description="Lo que quedó pendiente o sin verificar, o cadena vacía")


class AIDayLog(BaseModel):
    model_config = ConfigDict(extra="forbid")

    entradas: list[AIDayEntry] = Field(description="Una entrada por cambio con sentido propio, en orden cronológico")


class AIBug(BaseModel):
    """Reporte de error redactado por la IA a partir de lo que cuenta quien lo encontró."""
    model_config = ConfigDict(extra="forbid")

    titulo: str = Field(description="Título diciente del fallo (qué falla y dónde), sin el nombre del proyecto ni el tipo")
    epica: str | None = Field(description="Clave de la épica (proyecto) afectada, de la lista dada, o null si no se sabe")
    proyecto: str = Field(description="Nombre corto de la aplicación afectada en MAYÚSCULAS (p.ej. PORTAL, CRM, "
                                      "FACTURACION), o cadena vacía si no se sabe")
    modulo: str = Field(description="Módulo de la aplicación donde ocurre, o cadena vacía")
    submodulo: str = Field(description="Submódulo, pantalla o acción concreta, o cadena vacía")
    descripcion: str = Field(description="Qué pasa: qué hace el usuario y qué responde el sistema (2-5 frases)")
    pasos: list[str] = Field(description="Pasos para reproducirlo, uno por elemento, sin numerar")
    resultado_esperado: str = Field(description="Qué debería pasar")
    recomendacion: str = Field(description="Sugerencia de corrección si se deduce; si no, cadena vacía")
    mensaje: str = Field(description="Mensaje de error o traza técnica copiados literalmente del texto, o cadena vacía")
    prioridad: str | None = Field(description="Una de las prioridades disponibles, según el impacto, o null")
    tipo_en_reporte: Literal["Error", "Bug", "Mejora"] | None = Field(
        description="Cómo lo llama quien lo reporta (p.ej. escribe «BUG» o «error»), o null si no lo dice. Solo se anota")
    motivo_tipo: str = Field(description="1-2 frases: qué intentaba hacer el usuario, si lo logró y qué salió mal; "
                                         "de ahí sale el tipo")
    tipo: Literal["Error", "Bug", "Mejora"] = Field(description="Error: la acción no se puede completar. Bug: se completa "
                                                          "pero se comporta mal. Mejora: no es un fallo")
    mismo_error: str | None = Field(description="Clave de un error de <errores_existentes> que sea el MISMO fallo "
                                                "(misma pantalla y misma causa o síntoma), o null")
    reply: str = Field(description="1-2 frases para quien reporta: qué entendiste y qué dato falta, si falta alguno")

# ---------- Datos de la app ----------

def _new_id() -> str:
    return uuid.uuid4().hex[:10]


class Task(BaseModel):
    id: str = Field(default_factory=_new_id)
    summary: str = ""
    description: str = ""
    issue_type: str = ""
    story_points: float | None = None
    assignee_id: str | None = None      # accountId de Jira
    assignee_name: str | None = None
    sprint_id: int | None = None
    sprint_name: str | None = None
    start_date: str | None = None       # YYYY-MM-DD
    due_date: str | None = None         # YYYY-MM-DD
    priority: str | None = None
    labels: list[str] = []
    jira_key: str | None = None
    # Metodología Planner → Historia → subtareas: con parent_key la tarea se sube como Subtarea de esa Historia
    # (1 punto y sin sprint: hereda el de la Historia); sin ella, como Tarea suelta de la épica (forma anterior).
    parent_key: str | None = None
    parent_summary: str | None = None
    done: bool = False  # al subirla se pasa a Finalizada (registro de trabajo ya hecho)


class Epic(BaseModel):
    id: str = Field(default_factory=_new_id)
    summary: str = ""
    description: str = ""
    labels: list[str] = []
    tasks: list[Task] = []
    jira_key: str | None = None
    linked: bool = False  # épica que ya existía en Jira: se usa su clave pero la app no la modifica


class Plan(BaseModel):
    epics: list[Epic] = []


def default_start_date() -> str:
    """Inicio por defecto: hoy."""
    return date.today().isoformat()


def default_due_date() -> str:
    """Fin por defecto: último día del mes actual."""
    t = date.today()
    return t.replace(day=calendar.monthrange(t.year, t.month)[1]).isoformat()


class Defaults(BaseModel):
    """Configuración aplicada a las tareas nuevas. Fechas vacías = automáticas (hoy / fin de mes)."""
    assignee_id: str | None = None
    assignee_name: str | None = None
    sprint_id: int | None = None
    sprint_name: str | None = None
    start_date: str | None = None
    due_date: str | None = None


class Workspace(BaseModel):
    id: str = "main"
    title: str = "Tareas"
    created_at: str = ""
    plan: Plan = Plan()
    defaults: Defaults = Defaults()


class BugReport(BaseModel):
    """Reporte de error: borrador editable en la app hasta crearlo en Jira como incidencia de tipo Error."""
    id: str = Field(default_factory=_new_id)
    created_at: str = ""
    status: str = "borrador"            # borrador | creado
    source_text: str = ""               # lo que escribió quien lo reporta
    ai_note: str = ""                   # comentario de la IA (o el fallo de la IA)
    title: str = ""                     # sin el proyecto: se antepone al crear en Jira
    epic_key: str | None = None
    epic_name: str | None = None
    project_name: str = ""              # aplicación (p.ej. PORTAL): primer tramo del título si no hay épica
    module: str = ""
    submodule: str = ""
    description: str = ""
    steps: list[str] = []
    expected: str = ""
    recommendation: str = ""
    message: str = ""
    is_bug: bool = True                 # (antiguo; ahora manda `kind`)
    kind: str = ""                      # Error | Bug | Mejora: tipo en Jira y último tramo del título
    kind_reason: str = ""               # por qué la IA eligió ese tipo
    reported_kind: str | None = None    # cómo lo llamaba el reporte (la IA no se guía por eso)

    def model_post_init(self, _ctx) -> None:
        if not self.kind:  # borradores guardados antes de distinguir Error / Bug / Mejora
            self.kind = "Error" if self.is_bug else "Mejora"
    priority: str | None = None
    assignee_id: str | None = None
    assignee_name: str | None = None
    story_points: float | None = 1
    images: list[str] = []              # nombres de archivo en la carpeta de adjuntos
    jira_key: str | None = None
    jira_summary: str | None = None
    # Error ya reportado que es el mismo fallo. Abierto = duplicado (no se crea); cerrado = reincidencia (se crea y
    # se enlaza). Solo en errores: en tareas y subtareas no se admite ninguna repetición.
    related_key: str | None = None
    related_summary: str | None = None
    related_status: str | None = None
    related_done: bool = False
