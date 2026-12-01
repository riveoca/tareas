# Tareas IA → Jira

App web local (FastAPI + SQLite + una sola página HTML) que desglosa con IA el trabajo realizado en
épicas y tareas y las sube a Jira Cloud. El usuario y la interfaz están en español: responde y escribe
textos de la app en español.

## Ejecutar
- `./tareas` → app en http://127.0.0.1:8765 (usa `.venv/bin/python -m tareas_app`)
- `./tareas check` → comprueba Jira, Claude y Ollama
- `inicio.sh` → arranque al iniciar sesión (`~/.config/autostart/tareas.desktop`): app sin navegador + Chrome con
  la app y las pestañas de `pestanas.txt`; log en `inicio.log`. Si la app ya corre, no la relanza.
- Recarga automática: al guardar un `.py` de `tareas_app/` el servidor se reinicia solo (uvicorn `reload`,
  `--no-reload` la quita). Cambiar `.env` también exige reinicio: matar el proceso python de `tareas_app serve` (ojo:
  `pkill -f` con ese texto también mata la shell que lo ejecuta) y relanzar.
- No hay tests; para validar lógica usa scripts cortos con `.venv/bin/python` (p.ej. `_add_to_plan`).

## Estructura (`tareas_app/`)
- `llm.py` — `SYSTEM_PROMPT` (único, compartido por los 3 proveedores: `claude_code`, `claude`, `ollama`),
  llamadas a cada IA y `_add_to_plan` (épicas, títulos, responsable, fechas, deduplicación).
- `jira.py` — cliente Jira: metadatos, `_fields_for` (campos enviados) y `push_plan` (crea/actualiza).
- `models.py` — salida estructurada de la IA (`AIResult`) y datos de la app (`Plan`, `Epic`, `Task`, `Defaults`).
- `dedup.py` — detecta subtareas repetidas por parecido de título (al desglosar y otra vez al subir).
- `server.py` — API FastAPI; `store.py` — persistencia JSON en `tareas.db`; `config.py` — lee `.env`.
- `static/` — interfaz: `index.html` (solo HTML), `app.css` y `js/` (`base.js` estado, utilidades, íconos `ic()` y avisos de
  credenciales; `tareas.js`; `sprint.js`; `mis-tareas.js`; `errores.js`, que llama a `init()` al final). Scripts clásicos que
  comparten el ámbito global: el orden de los `<script>` importa. Iconos de línea con `ic(nombre)`, no emojis. Nada de `alert`/`confirm`/`prompt` del navegador: `notice`, `confirmBox`, `promptBox` o `ask` (`base.js`). Dos vistas: Tareas y "Avance del sprint" (`#sprint`), en SVG y sin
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
  `#tabla` imita las funciones del backlog de Jira (cajas por sprint activo/futuro + backlog, estado, cierre y puntos
  editables en la fila, menú ⋯ para mover entre sprints) pero con la estética de la app (decisión del usuario).
  Edición masiva: `mw.bl.pick` (casillas) + `blBulkBar`/`blBulk` (estado, sprint, cierre; una petición por incidencia).
  Alertas en `mwAlerts()`: además de vencidas/por vencer, `carry` (`closed_sprint` de `JiraClient._item`), `stale`
  («En curso» sin cambios `STALE_DAYS` días hábiles) y `holiday` (cierre en festivo o fin de semana).
- Vista Reporte de errores (`#errores`): la IA (`llm.draft_bug`, `BUG_PROMPT`, salida `AIBug`) redacta un borrador
  (`BugReport`, tabla `bug_reports` en `tareas.db`, capturas en `adjuntos/`) que se revisa y se crea en Jira con
  `JiraClient.create_bug`: tipo según `kind` (Error = 10045, Bug = 10114, Mejora = Historia; decisiones del usuario), padre =
  épica del proyecto afectado (nunca de QA; épicas viejas redirigidas con `BUG_EPIC_REDIRECT`), **siempre en el
  backlog** (sin sprint), fechas de Configuración, capturas adjuntas. Título `PROYECTO - título diciente - Error|Bug|Mejora`.
  La lista es compacta: cada fila se abre para ver y editar el detalle. La IA decide Error/Bug por los hechos
  (`motivo_tipo`), no por la etiqueta del reporte (`tipo_en_reporte`), y ve el tipo de los errores ya creados.
  Formato tomado de otro proyecto propio de QA y de los Errores reales del equipo (Módulo, Descripción, Resultado esperado…).
- `recolector.py` (`GET /api/day?fecha=&provider=`, botón «Traer mi día» en «Escribir»): la estructura de referencia es el
  histórico .md de cada proyecto (decisión del usuario): título del cambio + qué / por qué / pendiente. Proyectos = `cwd`
  (subidos a la carpeta con `.git` o `.claude`) de las sesiones `~/.claude/projects/*/*.jsonl` de ese día + `REGISTRO_PROYECTOS`.
  Material: las entradas de ese día de un .md con `## AAAA-MM-DD` (raíz, `docs/`, `.claude/`) o, si no hay, pedidos +
  `recap` de wrap_up en orden + commits. `llm.draft_day` (`DAY_PROMPT`, `AIDayLog`) lo reescribe todo en una sola llamada
  para alguien que no conoce el código ni vio la conversación (decisión del usuario: nada de archivos, funciones,
  «pedido del usuario» ni «las mejoras 4, 5 y 6»). Sin `provider` se copian los históricos tal cual. No sube nada.
  `REGISTRO_PROYECTOS=carpeta:ÉPICA,…` limita los proyectos y antepone la épica; vacío = todos los que tengan actividad.
  `REGISTRO_EXCLUIR` (carpetas separadas por comas): proyectos personales que nunca se leen.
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

## Publicar en GitHub
- `riveoca/tareas` es público y la copia local lleva datos de la empresa: nunca `git commit -a` ni push directo.
  Usar `python3 publicar.py --prueba` y luego `python3 publicar.py -m "mensaje"`: limpia con `.publicar-reemplazos`
  (local, en `.gitignore`), bloquea si queda algo prohibido, hace commit sin coautores y mueve main sin tocar archivos.
  Si aparece un dato interno nuevo, agregar su regla (y su `!prohibido`) a `.publicar-reemplazos`.
- Versiones: **SemVer estricto** con etiquetas `vX.Y.Z` (decisión del usuario, 2026-12-01; siguen la historia desde v1.0.0,
  nunca se reinician). Mayor = algo deja de funcionar como antes (variable del `.env` quitada o renombrada, ruta de la API
  quitada, `tareas.db` sin migración), no «cambio grande»; menor = función nueva; parche = corrección. `publicar.py` lo
  calcula del tipo del mensaje (`feat:` menor, `fix:`/`perf:` parche, `tipo!:`/BREAKING CHANGE mayor; `docs:`/`chore:`/`ci:`/
  `refactor:`… sin versión). Sin `gh` ni token aquí: la Release se crea con el enlace que imprime (o con `GITHUB_TOKEN`).

## Cuidado
- `.env` contiene el token de Jira: no mostrarlo ni copiarlo.
- `tareas.db` tiene el plan real del usuario: no borrarlo.
