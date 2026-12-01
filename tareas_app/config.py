import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


@dataclass(frozen=True)
class Settings:
    jira_url: str = _env("JIRA_URL").rstrip("/")
    jira_email: str = _env("JIRA_EMAIL")
    jira_api_token: str = _env("JIRA_API_TOKEN")
    jira_project_key: str = _env("JIRA_PROJECT_KEY")
    jira_story_points_field: str = _env("JIRA_STORY_POINTS_FIELD")
    jira_start_date_field: str = _env("JIRA_START_DATE_FIELD")
    # Fecha en que caduca el token de Jira (AAAA-MM-DD, la muestra Atlassian al crearlo): la app avisa una semana antes
    jira_token_expires: str = _env("JIRA_TOKEN_EXPIRES")
    # Recolector del día: carpeta:ÉPICA separados por comas; vacío = todos los proyectos con actividad
    registro_proyectos: str = _env("REGISTRO_PROYECTOS")
    # Carpetas personales que «Traer mi día» nunca lee (separadas por comas)
    registro_excluir: str = _env("REGISTRO_EXCLUIR", "")
    # Tipos de incidencia del reporte de errores. En el Jira del equipo hay dos tipos llamados «Error»: por el uso del equipo
    # el 10045 es el de los errores y el 10114 el de los bugs. Las mejoras van como Historia (por nombre;
    # decisión del usuario 2026-11-20).
    jira_error_type_id: str = _env("JIRA_ERROR_TYPE_ID", "10045")
    jira_bug_type_id: str = _env("JIRA_BUG_TYPE_ID", "10114")
    jira_improvement_type: str = _env("JIRA_IMPROVEMENT_TYPE", "Historia")
    # Épicas viejas cuyos errores van a la épica actual del mismo proyecto: "VIEJA:NUEVA,VIEJA2:NUEVA2"
    bug_epic_redirect: str = _env("BUG_EPIC_REDIRECT")
    # Story points que se ponen a cada tarea generada; vacío = no se ponen (se estiman en Jira)
    task_story_points: float | None = float(_env("TASK_STORY_POINTS")) if _env("TASK_STORY_POINTS") else None

    llm_provider: str = _env("LLM_PROVIDER", "claude_code")
    claude_code_bin: str = _env("CLAUDE_CODE_BIN", "claude")
    claude_code_model: str = _env("CLAUDE_CODE_MODEL")
    claude_model: str = _env("CLAUDE_MODEL", "claude-opus-5-5")
    claude_effort: str = _env("CLAUDE_EFFORT", "medium")
    claude_fallbacks: str = _env("CLAUDE_FALLBACKS", "default")
    ollama_url: str = _env("OLLAMA_URL", "http://localhost:11434").rstrip("/")
    ollama_model: str = _env("OLLAMA_MODEL", "qwen2.5-coder:3b")

    db_path: Path = ROOT / _env("TAREAS_DB", "tareas.db")
    # Capturas de los reportes de error (se suben a Jira como adjuntos)
    attachments_dir: Path = ROOT / _env("TAREAS_ADJUNTOS", "adjuntos")

    @property
    def jira_configured(self) -> bool:
        return all([self.jira_url, self.jira_email, self.jira_api_token, self.jira_project_key])


settings = Settings()
