# Gestor de tareas — Registro de cambios

Cambios hechos a esta aplicación, agrupados por día (el más reciente arriba).

## 2026-12-01
- Tabla: al arrastrar una fila seleccionada junto con otras se arrastran todas (la imagen dice «N incidencias»; las subtareas siguen a su Historia) y se confirma como el cambio masivo; las que ya están en la caja de destino se omiten.
- Versiones con SemVer estricto (decisión del usuario): `publicar.py` etiqueta `vX.Y.Z` desde la última publicada según el tipo del mensaje (`feat:` menor, `fix:`/`perf:` parche, `tipo!:` o «BREAKING CHANGE» mayor; `docs:`, `chore:`, `ci:`, `refactor:`… no crean versión; sin tipo no publica), sube las etiquetas que falten y crea la Release con `GITHUB_TOKEN` o deja el enlace para crearla. Publicaciones anteriores etiquetadas con su fecha: v1.0.0 (26/11), v1.1.0 (30/11), v1.2.0, v1.3.0 y v1.3.1 (01/12); el ajuste de `.gitattributes` del 26/11 no lleva versión.
- Avisos y confirmaciones con diálogos propios de la app en vez de los del navegador (`alert`, `confirm`, `prompt`): título con ícono, color según el tipo (información, advertencia o borrado, este con botón rojo), Enter acepta y Escape cancela (`notice`, `confirmBox`, `promptBox` y `ask` en `base.js`).
- Tabla (backlog): casillas para elegir varias filas (y una por caja para todas las visibles) y barra fija para cambiarles a la vez el estado, el sprint o el backlog (las subtareas siguen a su Historia) y la fecha de cierre; pide confirmación con la lista y avisa si hay Historias del Planner.
- Alertas nuevas: «Quedaron abiertas al cerrar un sprint» (de qué sprint venían y si siguen en uno o quedaron en el backlog; Jira devuelve ahora `closed_sprint`), «En curso sin movimiento» (5 o más días hábiles sin cambios en Jira) y «Cierre en día no hábil» (festivo o fin de semana, con el día hábil anterior).
- `publicar.py`: publica en el repositorio público sin datos internos (worktree desde origin/main, reemplazos de `.publicar-reemplazos`, que es local, bloqueo si queda una palabra prohibida o el Python no compila, commit sin coautores, push y `reset --mixed` local). `--prueba` muestra qué subiría.
- «Traer mi día» en «Escribir»: llena el cuadro con lo hecho el día elegido usando como estructura el histórico .md de cada proyecto (título del cambio + qué, por qué y pendiente). Si el proyecto anotó ese día en su histórico (`CAMBIOS.md`, `contexto-proyecto.md`… cualquier .md con `## AAAA-MM-DD`), se copian sus entradas; si trabajó sin anotarlo, la IA las redacta con esa estructura desde los pedidos y resúmenes de las sesiones de Claude Code y los commits (`llm.draft_day`, `DAY_PROMPT`, `AIDayLog`), para que cada cambio se entienda sin la conversación. Se revisa y se desglosa como siempre (`recolector.py`, `GET /api/day?fecha=&provider=`; proyectos y épicas con `REGISTRO_PROYECTOS` en `.env`).
- «Traer mi día»: la IA reescribe también las entradas que vienen del histórico (no solo lo que sale de las sesiones), para alguien que no conoce el código: sin nombres de archivos, funciones ni rutas, nombrando el producto o módulo y sin «pedido del usuario» ni referencias a lo anterior. Sin IA disponible se copian tal cual.
- «Traer mi día» no lee los proyectos personales (lista en `REGISTRO_EXCLUIR`).
- Tabla (backlog): arrastrar una Historia a otra caja la pasa a ese sprint o al backlog; «+ Crear» en cada caja crea una Historia o Tarea en Jira ahí mismo (`POST /api/issues`, título con la épica delante, fechas de Configuración); triángulo para desplegar las subtareas en la misma lista, corridas a la derecha y unidas a su Historia con una línea en «└».
- Íconos de línea (`ic()`) en lugar de emojis en etiquetas, pestañas, avisos y alertas.
- Aviso arriba cuando la sesión de Claude Code está cerrada o caduca en 7 días (`claude auth status`) y cuando Jira rechaza el token o este caduca (`JIRA_TOKEN_EXPIRES` en `.env`); `GET /api/credentials`.
- El servidor se recarga solo al guardar código Python (`--no-reload` lo desactiva).
- `index.html` partido en `app.css` y `js/` (base, tareas, sprint, mis-tareas, errores); CSS y JS se sirven en `/static` sin caché.

## 2026-11-30
- Vista Tabla (`#tabla`) rehecha como el backlog de Jira: una caja por sprint activo y futuro (fechas, objetivo, «N de M visibles», puntos por estado) y otra para el backlog; filas con tipo, clave (tachada si está finalizada), título, subtareas, épica, estado, fecha de cierre y story points editables en la fila, y menú ⋯ para pasar entre sprints y backlog. Filtros: búsqueda, épica y estado. Jira devuelve ahora los story points de cada incidencia y se pueden editar (`points`).
- Nuevo diseño con la paleta de siempre (índigo, violeta y rosado neón): letra Public Sans y títulos en Archivo ancha; encabezado de cada vista con el degradado, renglones de bitácora y números grandes; menú lateral oscuro con logo y sección activa en rosado neón; cada épica con una franja de su color; sin sombras flotantes; saludo sin emojis («Tareas de …»).
- Desglose de tareas: el botón pulsado muestra «Desglosando…» con el indicador de carga mientras la IA trabaja, como «Redactando…» en el reporte de errores.
- Claude Code con la sesión caducada: el error ahora dice en español que hay que hacer /login, en vez de mostrar el mensaje en inglés.

## 2026-11-24
- Se crea este registro de cambios.

## 2026-11-23
- Reporte de errores: corregida la lectura de errores sin épica (Jira omite `fields` y la app fallaba).

## 2026-11-20
- Las subtareas nuevas valen 1 punto (las existentes no se tocan).
- Nueva vista «Reporte de errores» (`#errores`): la IA redacta borradores que se revisan y se crean en Jira.
- Tipos de error: Error (10045), Bug (10114) y Mejora (Historia); la IA decide Error/Bug por los hechos, no por la etiqueta del reporte.
- Los errores se crean siempre en el backlog, bajo la épica del proyecto afectado (nunca QA; PROY-100 → PROY-200).
- Título `PROYECTO - título diciente - Error|Bug|Mejora`.
- Regla de reincidencia: un error solo se repite si el anterior está cerrado (se enlaza con «Relates»); si sigue abierto es duplicado y no se crea.
- Errores sueltos: se pueden crear sin épica conservando el nombre de la aplicación en el título.
- Lista compacta que se abre al pulsar, casillas para editar, crear y descartar en bloque (incluye «Sin épica» y «Sin responsable»).

## 2026-11-04
- Detección de subtareas repetidas por parecido de título (`dedup.py`) al desglosar y al subir.

## 2026-10-29
- Vista «Mis tareas» con alertas y edición directa en Jira.
- Inicio automático al abrir sesión (`inicio.sh`).

## 2026-10-07
- Apartado «Desempeño histórico individual» en la vista del sprint.

## 2026-10-05
- Herramienta `planner/` para Microsoft Planner.

## 2026-09-30
- Vista «Avance del sprint»: informe de trabajo completado del equipo y personal, sin fines de semana.

## 2026-09-29
- Ya no se envían etiquetas a Jira.
- Prompt de desglose reescrito para evitar tareas repetidas o demasiado divididas.
- Fechas solo desde Configuración.

## 2026-09-28
- Primera versión: desglose con IA, tabla editable y subida a Jira.
