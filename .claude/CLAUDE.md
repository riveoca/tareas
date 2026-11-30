# Tareas IA → Jira

App web local (FastAPI + SQLite + una sola página HTML) que desglosa con IA el trabajo realizado en
épicas y tareas y las sube a Jira Cloud. El usuario y la interfaz están en español: responde y escribe
textos de la app en español.

## Ejecutar
- `./tareas` → app en http://127.0.0.1:8765 (usa `.venv/bin/python -m tareas_app`)
- `./tareas check` → comprueba Jira, Claude y Ollama
- `inicio.sh` → arranque al iniciar sesión (`~/.config/autostart/tareas.desktop`): app sin navegador + Chrome con
  la app y las pestañas de `pestanas.txt`; log en `inicio.log`. Si la app ya corre, no la relanza: tras cambiar
  código hay que matar ese proceso (`pkill -f "tareas_app serve"`) antes de reiniciar.
- Tras cambiar código Python hay que reiniciar el servidor (no hay recarga automática).
- No hay tests; para validar lógica usa scripts cortos con `.venv/bin/python` (p.ej. `_add_to_plan`).

## Estructura (`tareas_app/`)
- `llm.py` — `SYSTEM_PROMPT` (único, compartido por los 3 proveedores: `claude_code`, `claude`, `ollama`),
  llamadas a cada IA y `_add_to_plan` (épicas, títulos, responsable, fechas, deduplicación).
- `jira.py` — cliente Jira: metadatos, `_fields_for` (campos enviados) y `push_plan` (crea/actualiza).
- `models.py` — salida estructurada de la IA (`AIResult`) y datos de la app (`Plan`, `Epic`, `Task`, `Defaults`).
- `dedup.py` — detecta subtareas repetidas por parecido de título (al desglosar y otra vez al subir).
- `server.py` — API FastAPI; `store.py` — persistencia JSON en `tareas.db`; `config.py` — lee `.env`.
- `static/index.html` — toda la interfaz (JS inline). Dos vistas: Tareas y "Avance del sprint" (`#sprint`), en SVG y sin
  fines de semana: "Informe de trabajo completado" del equipo como Jira: alcance (rojo), cerrados (verde),
  directriz de 0 al alcance actual (`GET /api/sprint/{id}/burnup` → `JiraClient.sprint_burnup`, que reproduce la API
  interna `greenhopper/.../scopechangeburndownchart.json`; sus horas vienen en hora local como si fueran UTC).
  Debajo, el mismo informe personal (`?assignee=<nombre>`, por defecto el usuario de Jira) solo con sus tareas asignadas hoy.
  El eje va del inicio al fin previsto; si el sprint sigue abierto después (o se cerró tarde), se alarga hasta hoy / el cierre y tareas creadas por día hábil
  (`GET /api/sprint/{id}/issues` → `JiraClient.sprint_issues`).
  Al final, apartado plegado "Desempeño histórico individual" que solo carga al abrirlo (`GET /api/performance` →
  `JiraClient.performance`, consultas en paralelo por tramos de fecha, caché 10 min en `server.py`): todos se comparan
  por media por sprint y solo en los sprints cerrados de la persona elegida (decisión del usuario: llevar más sprints no da ventaja). Incluye tendencia
  (últimos 3 vs 3 anteriores) y reparto por épica (`by_sprint[id].epics`).

- Vistas de Mis tareas (`#bandeja`, `#tablero`, `#tabla`, menú lateral): Historias y subtareas de una persona editadas directamente en Jira
  (`GET /api/mywork` → `JiraClient.my_work`; `PATCH /api/issues/{key}`, `/status`, `/subtasks`) y panel de alertas
  calculado en el navegador (días hábiles con la lista `FESTIVOS`). Detalle en `MEMORIA_PROYECTO.md` §5.8.
- Vista Reporte de errores (`#errores`): la IA (`llm.draft_bug`, `BUG_PROMPT`, salida `AIBug`) redacta un borrador
  (`BugReport`, tabla `bug_reports` en `tareas.db`, capturas en `adjuntos/`) que se revisa y se crea en Jira con
  `JiraClient.create_bug`: tipo según `kind` (Error = 10045, Bug = 10114, Mejora = Historia; decisiones del usuario), padre =
  épica del proyecto afectado (nunca de QA; épicas viejas redirigidas con `BUG_EPIC_REDIRECT`), **siempre en el
  backlog** (sin sprint), fechas de Configuración, capturas adjuntas. Título `PROYECTO - título diciente - Error|Bug|Mejora`.
  La lista es compacta: cada fila se abre para ver y editar el detalle. La IA decide Error/Bug por los hechos
  (`motivo_tipo`), no por la etiqueta del reporte (`tipo_en_reporte`), y ve el tipo de los errores ya creados.
  Formato tomado de otro proyecto propio de QA y de los Errores reales del equipo (Módulo, Descripción, Resultado esperado…).
- Las tres IA comparten `llm._ask(provider, system, texto, esquema)`.

## Reglas de negocio (decididas por el usuario)
- Metodología: Planner (jefe) → Historia espejo en Jira (su sincronización lleva los cambios de la Historia al
  Planner) → subtareas de 1 punto cada una. En «Mis tareas» solo se editan las subtareas que creó el usuario; las Historias
  sí, con aviso.
- En Jira cada tarea lleva solo su épica como padre; **no se envían etiquetas**.
- Desglose: 1 story point = un entregable con sentido propio (horas–1 día), no cada paso; nada de tareas
  repetidas o triviales. Los pasos van en la descripción.
- Fechas: solo de Configuración; vacías = inicio hoy, fin último día del mes actual. Las fechas del texto se ignoran.
- Errores (solo en el reporte de errores): repetir un error vale solo si el anterior está **cerrado** (reincidencia:
  se crea enlazado con «Relates» y la descripción lo dice); si sigue abierto es duplicado y no se crea (409). En tareas
  y subtareas no se admite ninguna repetición.
- Errores sueltos: un error/bug/mejora puede crearse sin épica, pero el título conserva el proyecto (nombre de la
  aplicación, `BugReport.project_name`, p.ej. `PORTAL - … - Bug`). Con épica, el proyecto es el nombre de la épica.
- Títulos: `PROYECTO - descripción diciente - info adicional` (el proyecto es el nombre exacto de la épica).

## Registro de cambios
- Todo cambio a esta app se anota el mismo día en `CAMBIOS.md` («Gestor de tareas»): una sección `## AAAA-MM-DD`
  por día (la más reciente arriba) con una viñeta por cambio. Solo cambios de la app, no auditorías de otros proyectos.

## Cuidado
- `.env` contiene el token de Jira: no mostrarlo ni copiarlo.
- `tareas.db` tiene el plan real del usuario: no borrarlo.
