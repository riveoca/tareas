# Gestor de tareas — Registro de cambios

Cambios hechos a esta aplicación, agrupados por día (el más reciente arriba).

## 2026-11-30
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
