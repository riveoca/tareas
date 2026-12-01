// Vista Tareas (Desglose con IA): nuevo desglose, lista del plan, edición, épicas y subida a Jira.
// ---------- Nuevo desglose ----------
function setMode(m) {
  mode = m;
  for (const [k, box, tab] of [['text', 'modeText', 'tabText'], ['file', 'modeFile', 'tabFile'], ['bulk', 'modeBulk', 'tabBulk']]) {
    $(box).hidden = m !== k; $(tab).classList.toggle('on', m === k);
  }
  if (m === 'bulk') $('bulkEpic').innerHTML = epicOptions(null, { withNew: true });
}
async function bulkCreate() {
  const lines = $('bulkInput').value.split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) return $('bulkInput').focus();
  let epic = $('bulkEpic').value === '__new' ? null : resolveEpic($('bulkEpic').value);
  if (!epic) { const n = await promptBox('Nueva épica', 'Nombre de la épica para estas tareas', 'General', 'Crear'); if (!n) return; epic = createEpic(n); }
  const d = effDefaults(); let n = 0;
  for (const line of lines) {
    if (line.startsWith('#')) {
      const name = line.replace(/^#+/, '').trim();
      if (name) epic = createEpic(name);
      continue;
    }
    const [title, pts] = line.replace(/^[-*•]\s*/, '').split('|').map(x => x.trim());
    if (!title) continue;
    epic.tasks.push({ id: newId(), summary: formatTitle(epic.summary, title), description: '', issue_type: stdTypes()[0], story_points: pts && !isNaN(pts) ? Number(pts) : POINTS,
      assignee_id: d.assignee_id, assignee_name: d.assignee_name, sprint_id: d.sprint_id, sprint_name: d.sprint_name,
      start_date: d.start_date, due_date: d.due_date, priority: null, labels: [], jira_key: null });
    n++;
  }
  $('bulkInput').value = ''; queueSave(); renderAll(); setMode('bulk');
  showNote(`${n} tareas creadas.`);
}
function pickFiles(files) {
  pickedFiles = [...files].filter(f => /\.(txt|md|log|csv|json)$/i.test(f.name));
  $('dropText').innerHTML = pickedFiles.length ? pickedFiles.map(f => `${ic('file')} <b>${esc(f.name)}</b> <span class="muted">(${Math.ceil(f.size/1024)} KB)</span>`).join('<br>') + '<br><span class="muted">clic para cambiar</span>'
    : 'Arrastra aquí tus archivos .txt de memoria / registro de cambios, o haz clic para elegirlos';
  $('fileBtn').disabled = !pickedFiles.length;
  $('fileBtn').textContent = pickedFiles.length > 1 ? `Desglosar ${pickedFiles.length} archivos` : 'Desglosar archivo';
}
const drop = $('drop');
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => pickFiles(e.dataTransfer.files));

// Mientras la IA desglosa, el botón pulsado muestra el aviso de carga (como «Redactando…» en el reporte de errores)
function setBusy(b, label = 'Desglosando…', btn = 'textBtn') {
  $('textBtn').disabled = b; $('pushBtn').disabled = b; $('fileBtn').disabled = b || !pickedFiles.length;
  if (b) {
    $(btn).innerHTML = `<span class="spinner"></span> ${label}`;
    $('note').innerHTML = `<div class="note" style="background:var(--accent-soft)"><span class="spinner"></span> ${label}</div>`;
  } else {
    $('textBtn').textContent = 'Desglosar tareas';
    $('fileBtn').textContent = pickedFiles.length > 1 ? `Desglosar ${pickedFiles.length} archivos` : 'Desglosar archivo';
  }
}
function showNote(text, isErr = false) { $('note').innerHTML = `<div class="note ${isErr ? 'err' : ''}">${esc(text)}</div>`; }

// Recolector del día: trae a «Escribir» lo hecho ese día con la estructura de los históricos .md de cada proyecto;
// lo que no quedó anotado lo redacta la IA desde las sesiones. Se revisa antes de desglosar.
async function loadDay() {
  const btn = $('dayBtn'), label = btn.innerHTML, fecha = $('dayPick').value || new Date().toLocaleDateString('en-CA');
  btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Reuniendo el día…';
  $('note').innerHTML = `<div class="note" style="background:var(--accent-soft)"><span class="spinner"></span> Leyendo los históricos y redactando el día…</div>`;
  try {
    const r = await api(`/api/day?fecha=${fecha}&provider=${encodeURIComponent($('provider').value)}`);
    const sin = r.without_history.length ? ` Sin histórico ese día, tomado de las sesiones: ${r.without_history.join(', ')}.` : '';
    if (!r.text) return showNote(`No encontré trabajo del ${fecha} en tus proyectos.${sin}`);
    const cur = $('input').value.trim();
    $('input').value = (cur ? cur + '\n\n' : '') + r.text;
    $('input').rows = 14; $('input').focus();
    showNote(`Traje lo del ${fecha} de ${r.projects.length} proyecto(s). Revísalo y pulsa «Desglosar tareas».${sin}`);
  } catch (e) { showNote('Error: ' + e.message, true); }
  finally { btn.disabled = false; btn.innerHTML = label; }
}

async function breakdownText() {
  const text = $('input').value.trim(); if (!text) return $('input').focus();
  await flushSave(); setBusy(true);
  try {
    const r = await api('/api/breakdown/text', { method: 'POST', body: JSON.stringify({ text, provider: $('provider').value }) });
    ws = r.workspace; renderAll(); $('input').value = '';
    setBusy(false); showNote(`${r.added} tareas nuevas añadidas${r.skipped ? ` (${r.skipped} repetidas omitidas)` : ''}. ${r.note}`);
    showDupes(r.duplicates); showToClose(r.to_close);
  } catch (e) { setBusy(false); showNote('Error: ' + e.message, true); }
}
async function breakdownFiles() {
  await flushSave();
  let total = 0, skipped = 0; const notes = [], toClose = [], dupes = [];
  for (const [i, f] of pickedFiles.entries()) {
    setBusy(true, `Desglosando ${esc(f.name)} (${i + 1}/${pickedFiles.length})…`, 'fileBtn');
    const fd = new FormData(); fd.append('file', f); fd.append('provider', $('provider').value);
    try { const r = await api('/api/breakdown/file', { method: 'POST', body: fd }); ws = r.workspace; total += r.added; skipped += r.skipped; notes.push(`${f.name}: ${r.note}`); toClose.push(...r.to_close); dupes.push(...r.duplicates); renderAll(); }
    catch (e) { setBusy(false); showNote(`Error en ${f.name}: ${e.message}`, true); return; }
  }
  pickFiles([]); $('fileInput').value = '';
  setBusy(false); showNote(`${total} tareas nuevas añadidas${skipped ? ` (${skipped} repetidas omitidas)` : ''}. ${notes.join(' · ')}`);
  showDupes(dupes); showToClose(toClose.filter((x, i) => toClose.findIndex(y => y.key === x.key) === i));
}
// Tareas que la IA propuso pero ya existían (en Jira o en la lista): se omitieron; se dice con cuál coinciden
function showDupes(list) {
  if (!list?.length) return;
  const link = (k) => cfg?.jira ? `<a href="${cfg.jira.base_url}/browse/${k}" target="_blank" rel="noopener">${k}</a>` : k;
  $('note').insertAdjacentHTML('beforeend', `<details class="note" style="margin-top:8px"><summary><b>${list.length} omitida${list.length > 1 ? 's' : ''} por repetida${list.length > 1 ? 's' : ''}</b>
    <span class="muted">· ya existían, no se crearon</span></summary><ul style="margin:6px 0 0;padding-left:18px;font-size:13px">
    ${list.map(d => `<li>${esc(cleanTitle(d.summary))} <span class="muted">→ ${d.key ? `ya está en Jira como ${link(d.key)}${d.parent ? ` (en ${link(d.parent)})` : ''}` : 'ya está en la lista'}${
      norm(d.existing) !== norm(d.summary) ? ` «${esc(cleanTitle(d.existing))}»` : ''}</span></li>`).join('')}</ul></details>`);
}
// Subtareas que ya estaban planificadas en Jira y el texto da por hechas: se ofrecen para cerrarlas
function showToClose(list) {
  if (!list?.length) return;
  $('note').insertAdjacentHTML('beforeend', `<div class="note" id="toClose" style="background:var(--accent-soft)">
    <b>Ya hiciste ${list.length === 1 ? 'esta subtarea planificada' : `estas ${list.length} subtareas planificadas`}</b>
    <span class="muted"> (ya existen en Jira; no se crean de nuevo)</span>
    ${list.map(x => `<label class="check" style="margin-top:6px;color:var(--ink);font-size:13px"><input type="checkbox" checked value="${esc(x.key)}">
      <span><b>${esc(x.key)}</b> ${esc(x.summary)} <span class="muted">· en ${esc(x.story_key)} ${esc(x.story.slice(0, 50))}</span></span></label>`).join('')}
    <div style="margin-top:8px"><button class="primary" onclick="closeDone()">Marcarlas como finalizadas en Jira</button></div></div>`);
}
async function closeDone() {
  const keys = [...document.querySelectorAll('#toClose input:checked')].map(i => i.value), done = [], failed = [];
  if (!keys.length) return;
  for (const k of keys) {
    try { await api(`/api/issues/${k}/status`, { method: 'POST', body: JSON.stringify({ category: 'done' }) }); done.push(k); }
    catch (e) { failed.push(`${k}: ${e.message}`); }
  }
  $('toClose').outerHTML = `<div class="note ${failed.length ? 'err' : ''}">${done.length ? `Finalizadas: ${done.join(', ')}.` : ''}${failed.length ? ` No se pudo: ${esc(failed.join(' · '))}` : ''}</div>`;
  api('/api/config?refresh=true').then(c => { cfg = c; }).catch(() => {});
  if (mw.data) mwLoad();
}
$('input').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) breakdownText(); });

// ---------- Lista de tareas ----------
function renderFilters() {
  const keep = (id, html) => { const v = $(id).value; $(id).innerHTML = html; $(id).value = [...$(id).options].some(o => o.value === v) ? v : ''; };
  keep('fEpic', '<option value="">Todas las épicas</option>' + ws.plan.epics.filter(e => e.tasks.length || !e.linked).map(e => `<option value="${e.id}">${esc((e.jira_key ? e.jira_key + ' · ' : '') + e.summary)}</option>`).join(''));
  const names = [...new Set(allTasks().map(x => x.t.assignee_name).filter(Boolean))].sort();
  keep('fUser', '<option value="">Todas las personas</option><option value="__none">Sin responsable</option>' + names.map(n => `<option>${esc(n)}</option>`).join(''));
}

function visibleTasks() {
  const q = $('fSearch').value.trim().toLowerCase(), fe = $('fEpic').value, fu = $('fUser').value, fs = $('fState').value;
  return allTasks().filter(({ t, e }) =>
    (!fe || e.id === fe) &&
    (!fu || (fu === '__none' ? !t.assignee_name : t.assignee_name === fu)) &&
    (!fs || (fs === 'jira' ? !!t.jira_key : !t.jira_key)) &&
    (!q || (t.summary + ' ' + t.description).toLowerCase().includes(q)));
}

function renderTotals() {
  const all = allTasks(), vis = visibleTasks();
  const pts = vis.reduce((a, { t }) => a + (Number(t.story_points) || 0), 0);
  const pending = all.filter(x => !x.t.jira_key).length;
  $('totals').textContent = all.length ? `${vis.length} de ${all.length} · ${pts} pts · ${pending} pendientes de subir` : '';
  // Como en el diseño: el botón solo se enciende cuando hay algo pendiente de subir
  $('pushBtn').textContent = pending ? `Subir ${pending} a Jira` : 'Sin cambios';
  $('t-total').textContent = all.length; $('t-pending').textContent = pending; $('t-jira').textContent = all.length - pending;
  const loose = all.filter(x => !x.t.jira_key && !x.t.parent_key).length;
  if (loose) $('totals').textContent += ` · ${loose} sin Historia`;
  $('pushBtn').classList.toggle('ready', pending > 0);
}

// Lista del plan agrupada por épica (como la Tabla de Mis tareas); cada tarea se edita en su panel lateral
let tkSel = null;
const stories = () => cfg?.jira?.stories || [];
const subTypeName = () => (cfg?.jira?.issue_types || []).find(t => t.level === -1)?.name || 'Subtarea';
function storyOptions(t) {
  const groups = {};
  for (const h of stories()) (groups[h.epic || 'Sin épica'] ||= []).push(h);
  const missing = t.parent_key && !stories().some(h => h.key === t.parent_key);
  return '<option value="">— Sin Historia (se sube como tarea suelta) —</option>'
    + (missing ? `<option value="${esc(t.parent_key)}" selected>${esc(t.parent_key)} · ${esc(t.parent_summary || '')} (cerrada o no encontrada)</option>` : '')
    + Object.entries(groups).sort(([a], [b]) => a.localeCompare(b)).map(([ep, hs]) => `<optgroup label="${esc(ep)}">${hs.map(h =>
      `<option value="${h.key}" ${h.key === t.parent_key ? 'selected' : ''}>${h.key} · ${esc(h.summary.slice(0, 70))}</option>`).join('')}</optgroup>`).join('');
}
// Con Historia la tarea pasa a la épica de esa Historia y se sube como subtarea (1 punto, sin sprint)
function setStory(id, key) {
  const { t } = findTask(id), h = stories().find(h => h.key === key);
  if (!key) { Object.assign(t, { parent_key: null, parent_summary: null, issue_type: stdTypes()[0] }); }
  else {
    Object.assign(t, { parent_key: key, parent_summary: h?.summary || t.parent_summary, issue_type: subTypeName(),
                       story_points: null, sprint_id: null, sprint_name: null });
    if (h?.epic_key) moveTask(id, 'jira:' + h.epic_key);
  }
  queueSave(); renderAll();
}
const planEpicColor = (e) => EPIC_COLORS[Math.max(0, ws.plan.epics.indexOf(e)) % EPIC_COLORS.length];
function renderTasks() {
  const all = allTasks(), vis = visibleTasks();
  for (const id of [...selected]) if (!findTask(id)) selected.delete(id);
  renderTotals(); renderBulk(); renderResults();
  if (tkSel && !findTask(tkSel)) tkClose();
  if (!all.length) { $('tableWrap').innerHTML = '<div class="empty">Aún no hay tareas. Escribe lo que hiciste o sube un .txt arriba y pulsa <b>Desglosar</b>.</div>'; return; }
  if (!vis.length) { $('tableWrap').innerHTML = '<div class="empty">Ninguna tarea coincide con los filtros.</div>'; return; }
  const allSel = vis.every(({ t }) => selected.has(t.id)), groups = new Map();
  for (const x of vis) (groups.get(x.e) || groups.set(x.e, []).get(x.e)).push(x.t);
  let html = `<div class="tr th tk"><span><input type="checkbox" ${allSel ? 'checked' : ''} onchange="selectAll(this.checked)" title="Seleccionar todas"></span>
    <span>Tarea</span><span>Responsable</span><span>Sprint</span><span>Fechas</span><span>Jira</span></div>`;
  for (const [e, ts] of groups) {
    html += `<div class="grp" style="--ec:${planEpicColor(e)}">${esc(e.summary)} <span class="muted" style="font-weight:600">${e.jira_key || 'nueva'} · ${ts.length}</span></div>`;
    html += ts.map(t => {
      const warnUser = t.assignee_name && !t.assignee_id, bad = t.start_date && t.due_date && t.start_date > t.due_date;
      return `<div class="tr item tk ${selected.has(t.id) ? 'chk' : ''} ${tkSel === t.id ? 'sel' : ''}" id="tk-${t.id}" onclick="tkOpen('${t.id}')" tabindex="0"
          onkeydown="if (event.key === 'Enter') tkOpen('${t.id}')">
        <span onclick="event.stopPropagation()"><input type="checkbox" ${selected.has(t.id) ? 'checked' : ''} onchange="toggleSel('${t.id}', this.checked)"></span>
        <div class="ttl"><b title="${esc(t.summary)}">${esc(cleanTitle(t.summary).trim()) || '<span class="muted">Sin título</span>'}</b>
          <span class="ikey tk-meta">${t.parent_key ? `<span class="kind sp" title="Se sube como subtarea de esta Historia">↳ ${esc(t.parent_key)} · ${esc((t.parent_summary || '').slice(0, 48))}</span>`
            : '<span class="kind nost" title="No está en ninguna Historia: se subirá como tarea suelta de la épica">Sin Historia</span>'}${t.done ? '<span class="kind ok">✓ Hecha</span>' : ''}
            ${esc(t.issue_type || '')}${t.story_points != null ? ` · ${num(t.story_points)} pts` : ''}${t.priority ? ' · ' + esc(t.priority) : ''}</span></div>
        <span class="who">${t.assignee_name ? `<span class="mav">${esc(initials(t.assignee_name))}</span><span class="tk-name ${warnUser ? 'warn' : ''}"
          title="${warnUser ? 'No está en Jira' : ''}">${warnUser ? '⚠ ' : ''}${esc(t.assignee_name)}</span>` : '<span class="muted">Sin responsable</span>'}</span>
        <span class="tk-sprint">${t.parent_key ? '<span class="muted" title="Las subtareas van en el sprint de su Historia">de su Historia</span>'
          : t.sprint_name ? esc(t.sprint_name) : '<span class="muted">Sin sprint</span>'}</span>
        <span class="due ${bad ? 'late' : ''}" title="${bad ? 'El inicio es posterior al fin' : ''}">${shortDate(t.start_date) || '—'} → ${shortDate(t.due_date) || '—'}</span>
        <span>${t.jira_key ? `<a class="key" target="_blank" href="${browse(t.jira_key)}" onclick="event.stopPropagation()">${esc(t.jira_key)}</a>`
          : '<span class="pill s-new">Pendiente</span>'}</span></div>`;
    }).join('');
  }
  $('tableWrap').innerHTML = `<div class="tk-tbl">${html}</div>`;
}

function tkOpen(id) {
  const x = findTask(id);
  if (!x) return tkClose();
  const { t, e } = x, opts = (list, cur) => list.map(v => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
  tkSel = id;
  $('tkDetail').innerHTML = `<div class="dr-h"><div><span class="etag" style="--ec:${planEpicColor(e)}">${esc(e.summary)}</span>
      <h3>${esc(cleanTitle(t.summary).trim()) || 'Tarea sin título'}</h3>
      <span class="ikey">${t.jira_key ? `<a class="ikey" target="_blank" href="${browse(t.jira_key)}">${esc(t.jira_key)} ↗</a> · ya está en Jira` : 'Pendiente de subir a Jira'}</span></div>
    <button class="x" onclick="tkClose()" aria-label="Cerrar">✕</button></div>
    <div class="dr-b">
      <label class="dr-label">Título<textarea rows="2" oninput="setField('${id}', 'summary', this.value)" onchange="renderTasks(); tkOpen('${id}')">${esc(t.summary)}</textarea></label>
      <dl class="fields">
        <dt>Historia</dt><dd><select onchange="setStory('${id}', this.value); tkOpen('${id}')">${storyOptions(t)}</select></dd>
        <dt>Épica</dt><dd><select onchange="changeEpic('${id}', this.value).then(() => tkOpen('${id}'))" ${t.parent_key ? 'disabled title="Es la de su Historia"' : ''}>${epicOptions(e.id, { withNew: true })}</select></dd>
        <dt>Responsable</dt><dd><select onchange="setAssignee('${id}', this.value); renderTasks()">${userOptions(t.assignee_id, undefined, t.assignee_name)}</select></dd>
        ${t.parent_key ? '' : `<dt>Sprint</dt><dd><select onchange="setSprint('${id}', this.value); renderTasks()">${sprintOptions(t.sprint_id, undefined, t.sprint_name)}</select></dd>`}
        <dt>Inicio</dt><dd><input type="date" value="${t.start_date || ''}" onchange="setDate('${id}', 'start_date', this); renderTasks()"></dd>
        <dt>Fin</dt><dd><input type="date" value="${t.due_date || ''}" onchange="setDate('${id}', 'due_date', this); renderTasks()"></dd>
        ${t.parent_key ? '' : `<dt>Puntos</dt><dd><input type="number" min="0" step="0.5" value="${t.story_points ?? ''}" oninput="setField('${id}', 'story_points', this.value)" onchange="renderTasks()"></dd>
        <dt>Tipo</dt><dd><select onchange="setField('${id}', 'issue_type', this.value); renderTasks()">${opts([...new Set([...stdTypes(), t.issue_type].filter(Boolean))], t.issue_type)}</select></dd>`}
        <dt>Estado</dt><dd><label class="check" style="font-size:14px;color:var(--ink)"><input type="checkbox" ${t.done ? 'checked' : ''}
          onchange="findTask('${id}').t.done = this.checked; queueSave(); renderTasks()"> Ya está hecha (se sube como Finalizada)</label></dd>
        <dt>Prioridad</dt><dd><select onchange="setField('${id}', 'priority', this.value); renderTasks()"><option value="">— Por defecto —</option>${opts([...new Set([...priorities(), t.priority].filter(Boolean))], t.priority)}</select></dd>
        <dt>Etiquetas</dt><dd><input value="${esc(t.labels.join(', '))}" placeholder="separadas por coma" oninput="setField('${id}', 'labels', this.value)"></dd>
      </dl>
      <label class="dr-label">Descripción<textarea rows="8" oninput="setField('${id}', 'description', this.value)" onchange="renderTasks()">${esc(t.description)}</textarea></label>
      <p class="muted" style="margin:0">${t.parent_key ? 'Se sube como <b>subtarea</b> de su Historia: 1 punto y en el sprint de la Historia.'
        : 'No está en ninguna Historia: se sube como <b>tarea suelta</b> de la épica. Si corresponde a una tarea del Planner, elige su Historia arriba.'}
        Los cambios se guardan solos en esta lista; a Jira llegan al subir la tarea.</p>
    </div>
    <div class="dr-f"><button class="danger" onclick="deleteTasks(['${id}'])">Eliminar</button><span class="spacer"></span>
      <button onclick="tkClose()">Cerrar</button>
      <button class="primary" onclick="pushToJira(['${id}'])">${t.jira_key ? 'Actualizar en Jira' : 'Subir a Jira'}</button></div>`;
  $('tkDetail').classList.add('open'); $('scrim').classList.add('open'); $('tkDetail').setAttribute('aria-hidden', 'false');
  document.querySelectorAll('.tr.tk.sel').forEach(r => r.classList.remove('sel'));
  $('tk-' + id)?.classList.add('sel');
}
function tkClose() {
  tkSel = null;
  $('tkDetail').classList.remove('open'); $('tkDetail').setAttribute('aria-hidden', 'true');
  if (!mw.selected) $('scrim').classList.remove('open');
  document.querySelectorAll('.tr.tk.sel').forEach(r => r.classList.remove('sel'));
}

function renderBulk() {
  const n = selected.size;
  $('bulk').innerHTML = !n ? '' : `<div class="bulk"><b>${n} seleccionadas</b>
    <select id="bUser">${userOptions(null, 'Responsable…')}</select>
    <select id="bSprint">${sprintOptions(null, 'Sprint…')}</select>
    <label class="muted">Inicio <input type="date" id="bStart"></label>
    <label class="muted">Fin <input type="date" id="bDue"></label>
    <select id="bEpic">${epicOptions(null, { placeholder: 'Mover a épica…' })}</select>
    <button onclick="applyBulk()">Aplicar</button>
    <button class="primary" onclick="pushToJira([...selected])">Subir seleccionadas</button>
    <button class="danger" onclick="deleteTasks([...selected])">Eliminar</button>
    <button class="ghost" onclick="selected.clear();renderTasks()">✕</button></div>`;
}

function renderResults() {
  if (!lastResults) { $('results').innerHTML = ''; return; }
  const ok = lastResults.filter(r => r.ok).length, bad = lastResults.length - ok;
  $('results').innerHTML = `<div style="padding:10px 14px;border-bottom:1px solid var(--border)"><b>Resultado de la subida:</b>
    <span class="ok">${ok} correctas</span>${bad ? `, <span class="err">${bad} con error</span>` : ''}
    <button class="ghost" onclick="lastResults=null;renderResults()">✕</button>
    <ul class="results">${lastResults.map(r => `<li>${r.ok ? ic('ok') : ic('no')} ${r.kind === 'epic' ? '<b>Épica</b> ' : ''}${r.key ? `<a target="_blank" href="${r.url}">${esc(r.key)}</a>` : ''}
      ${esc(r.summary)} <span class="muted">${r.ok ? (r.created ? 'creada' : 'actualizada') : ''}</span>
      ${r.error ? `<div class="err">${esc(r.error)}</div>` : ''}${r.warnings.map(w => `<div class="warn">${esc(w)}</div>`).join('')}</li>`).join('')}</ul></div>`;
}

// ---------- Edición ----------
function setField(id, f, v) {
  const { t } = findTask(id);
  t[f] = f === 'labels' ? v.split(',').map(s => s.trim()).filter(Boolean)
       : f === 'story_points' ? (v === '' ? null : Number(v))
       : f === 'priority' ? (v || null) : v;
  queueSave();
  if (f === 'story_points') renderTotals();
}
function setAssignee(id, accountId) {
  const { t } = findTask(id), u = users().find(u => u.accountId === accountId);
  if (!u && accountId && accountId === t.assignee_id) return;  // se mantiene el guardado
  t.assignee_id = u?.accountId || null; t.assignee_name = u?.displayName || null; queueSave(); renderFilters();
}
function setSprint(id, sprintId) {
  const { t } = findTask(id), s = sprints().find(s => s.id === Number(sprintId));
  if (!s && sprintId && Number(sprintId) === t.sprint_id) return;
  t.sprint_id = s?.id || null; t.sprint_name = s?.name || null; queueSave();
}
function setDate(id, f, el) {
  const { t } = findTask(id); t[f] = el.value || null;
  el.style.color = t.start_date && t.due_date && t.start_date > t.due_date ? 'var(--err)' : '';
  queueSave();
}
function createEpic(name) {
  // Si ya existe en Jira (o en la lista) una épica con ese nombre, se reutiliza
  const n = name.trim(), low = n.toLowerCase();
  const inPlan = ws.plan.epics.find(e => e.summary.trim().toLowerCase() === low);
  if (inPlan) return inPlan;
  const je = jiraEpics().find(j => j.summary.trim().toLowerCase() === low);
  if (je) return resolveEpic('jira:' + je.key);
  const e = { id: newId(), summary: n, description: '', labels: [], tasks: [], jira_key: null, linked: false };
  ws.plan.epics.push(e); return e;
}
// value = id de épica del plan o "jira:CLAVE" de una épica existente en Jira
function resolveEpic(value) {
  if (!value?.startsWith('jira:')) return ws.plan.epics.find(e => e.id === value);
  const key = value.slice(5);
  let e = ws.plan.epics.find(e => e.jira_key === key);
  if (!e) {
    const je = jiraEpics().find(j => j.key === key);
    e = { id: newId(), summary: je?.summary || key, description: '', labels: [], tasks: [], jira_key: key, linked: true };
    ws.plan.epics.push(e);
  }
  return e;
}
// <option>s de épica agrupadas: existentes en Jira y nuevas (se crean al subir)
function epicOptions(currentId, { withNew = false, placeholder = null } = {}) {
  const inJira = new Map();
  for (const je of jiraEpics()) inJira.set(je.key, { value: 'jira:' + je.key, label: `${je.key} · ${je.summary}` });
  for (const e of ws.plan.epics) if (e.jira_key) inJira.set(e.jira_key, { value: e.id, label: `${e.jira_key} · ${e.summary}` });
  const fresh = ws.plan.epics.filter(e => !e.jira_key);
  const opt = o => `<option value="${esc(o.value)}" ${o.value === currentId ? 'selected' : ''}>${esc(o.label)}</option>`;
  return (placeholder ? `<option value="">${esc(placeholder)}</option>` : '') +
    (inJira.size ? `<optgroup label="En Jira">${[...inJira.values()].map(opt).join('')}</optgroup>` : '') +
    (fresh.length ? `<optgroup label="Nuevas (se crean al subir)">${fresh.map(e => opt({ value: e.id, label: e.summary })).join('')}</optgroup>` : '') +
    (withNew ? '<option value="__new">+ Nueva épica…</option>' : '');
}
function moveTask(id, epicId) {
  const { t, e } = findTask(id), target = resolveEpic(epicId);
  if (!target || target === e) return;
  e.tasks.splice(e.tasks.indexOf(t), 1); target.tasks.push(t);
  t.summary = formatTitle(target.summary, t.summary, e.summary);
}
async function changeEpic(id, value) {
  if (value === '__new') {
    const name = await promptBox('Nueva épica', 'Nombre de la nueva épica', '', 'Crear'); if (!name) return renderTasks();
    value = createEpic(name).id;
  }
  moveTask(id, value); queueSave(); renderAll();
}
function addTask() {
  const epic = ws.plan.epics.find(e => e.id === $('fEpic').value) || ws.plan.epics.find(e => !e.linked) || ws.plan.epics[0] || createEpic('General');
  const d = effDefaults(), t = { id: newId(), summary: epic.summary + ' - ', description: '', issue_type: stdTypes()[0], story_points: POINTS,
    assignee_id: d.assignee_id, assignee_name: d.assignee_name, sprint_id: d.sprint_id, sprint_name: d.sprint_name,
    start_date: d.start_date, due_date: d.due_date, priority: null, labels: [], jira_key: null };
  epic.tasks.unshift(t); queueSave(); renderAll(); tkOpen(t.id);
}
async function deleteTasks(ids) {
  const inJira = ids.filter(id => findTask(id)?.t.jira_key).length;
  if (!await confirmBox('Eliminar de la lista', `<p style="margin:0">¿Eliminar <b>${ids.length}</b> tarea${ids.length > 1 ? 's' : ''} de la lista?</p>
    ${inJira ? `<p class="muted" style="margin:0">${inJira} ya están en Jira: allí <b>no</b> se borran.</p>` : ''}`, 'Eliminar', 'danger')) return;
  for (const id of ids) { const x = findTask(id); if (x) x.e.tasks.splice(x.e.tasks.indexOf(x.t), 1); selected.delete(id); }
  queueSave(); renderAll();
}
function toggleSel(id, on) { on ? selected.add(id) : selected.delete(id); renderTasks(); }
function selectAll(on) { visibleTasks().forEach(({ t }) => on ? selected.add(t.id) : selected.delete(t.id)); renderTasks(); }
function applyBulk() {
  const u = users().find(u => u.accountId === $('bUser').value), s = sprints().find(s => s.id === Number($('bSprint').value));
  const start = $('bStart').value, due = $('bDue').value, epicId = $('bEpic').value;
  if (!u && !s && !start && !due && !epicId) return notice('Nada que aplicar', 'Elige al menos un valor: responsable, sprint, fechas o épica.', '');
  for (const id of selected) {
    const { t } = findTask(id);
    if (u) Object.assign(t, { assignee_id: u.accountId, assignee_name: u.displayName });
    if (s) Object.assign(t, { sprint_id: s.id, sprint_name: s.name });
    if (start) t.start_date = start;
    if (due) t.due_date = due;
    if (epicId) moveTask(id, epicId);
  }
  queueSave(); renderAll();
}

// ---------- Épicas ----------
function openEpics() { renderEpicList(); $('epicDlg').showModal(); }
function renderEpicList() {
  const inPlan = new Set(ws.plan.epics.map(e => e.jira_key).filter(Boolean));
  const jiraOnly = jiraEpics().filter(j => !inPlan.has(j.key));
  $('epicList').innerHTML = ws.plan.epics.map((e, i) => e.linked ? `<div class="r">
      <input value="${esc(e.summary)}" disabled title="Épica existente en Jira (no se modifica)">
      <span class="muted" style="white-space:nowrap">${e.tasks.length} tareas</span>
      <a class="key" target="_blank" href="${browse(e.jira_key)}">${esc(e.jira_key)}</a></div>` : `<div class="r">
      <input value="${esc(e.summary)}" oninput="ws.plan.epics[${i}].summary=this.value;queueSave()">
      <span class="muted" style="white-space:nowrap">${e.tasks.length} tareas</span>
      ${e.jira_key ? `<a class="key" target="_blank" href="${browse(e.jira_key)}">${esc(e.jira_key)}</a>` : ''}
      <button class="ghost" title="${e.tasks.length ? 'Mueve o borra antes sus tareas' : 'Eliminar épica'}" ${e.tasks.length ? 'disabled' : ''} onclick="ws.plan.epics.splice(${i},1);queueSave();renderEpicList()">${ic('trash')}</button></div>`).join('')
    || '<p class="muted">No hay épicas con tareas todavía.</p>';
  if (jiraOnly.length) $('epicList').innerHTML += `<p class="muted" style="margin:8px 0 0">Otras épicas abiertas en Jira (elígelas en la columna Épica de cada tarea):</p>` +
    jiraOnly.map(j => `<div class="r"><a class="key" target="_blank" href="${browse(j.key)}">${esc(j.key)}</a> ${esc(j.summary)} <span class="muted">${esc(j.status)}</span></div>`).join('');
  else if (!cfg?.jira) $('epicList').innerHTML += '<p class="muted" style="margin:8px 0 0">Conecta Jira para ver aquí las épicas existentes del proyecto.</p>';
}
function createEpicFromDlg() { const n = $('newEpicName').value; if (!n.trim()) return; createEpic(n); $('newEpicName').value = ''; queueSave(); renderEpicList(); }
$('epicDlg').addEventListener('close', () => renderAll());

// ---------- Guardado y Jira ----------
function queueSave() { clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 500); }
async function flushSave() {
  if (!saveTimer) return; clearTimeout(saveTimer); saveTimer = null;
  ws.plan.epics = ws.plan.epics.filter(e => !(e.linked && !e.tasks.length));
  try { await api('/api/plan', { method: 'PUT', body: JSON.stringify(ws.plan) }); }
  catch (e) { showNote('No se pudieron guardar los cambios: ' + e.message, true); }
}

async function pushToJira(onlyIds) {
  if (!cfg?.jira) return notice('Jira no está conectado', 'Revisa el archivo <code>.env</code> y pulsa ↻.');
  const tasks = allTasks().filter(x => !onlyIds || onlyIds.includes(x.t.id)).map(x => x.t);
  if (!tasks.length) return notice('Nada que subir', 'No hay tareas que subir.', '');
  const nNew = tasks.filter(t => !t.jira_key).length, nUpd = tasks.length - nNew;
  const noUser = tasks.filter(t => !t.assignee_id).length, empty = tasks.filter(t => !t.summary.trim()).length;
  if (empty) return notice('Faltan títulos', `${empty} tarea${empty > 1 ? 's no tienen' : ' no tiene'} título.`);
  const nSub = tasks.filter(t => !t.jira_key && t.parent_key).length, nLoose = nNew - nSub, nDone = tasks.filter(t => !t.jira_key && t.done).length;
  const li = (n, t, cls = '') => n ? `<li class="${cls}"><b>${n}</b> ${t}</li>` : '';
  if (!await confirmBox('Subir a Jira', `<p style="margin:0">Proyecto <b>${esc(cfg.jira.project)}</b>:</p><ul style="margin:0">
      ${li(nSub, 'subtareas nuevas en sus Historias')}${li(nLoose, 'tareas sueltas nuevas (sin Historia)')}
      ${li(nDone, 'se marcarán como Finalizadas')}${li(nUpd, 'ya existentes se actualizarán')}${li(noUser, 'sin responsable', 'warn')}</ul>`, 'Subir')) return;
  await flushSave();
  $('pushBtn').disabled = true; $('pushBtn').innerHTML = '<span class="spinner"></span> Subiendo…';
  try {
    const r = await api('/api/push', { method: 'POST', body: JSON.stringify({ plan: ws.plan, only_ids: onlyIds || null }) });
    ws = r.workspace; lastResults = r.results; selected.clear(); renderAll();
    // Las Historias ya tienen subtareas nuevas: se recargan para que la IA no las repita en el próximo desglose
    api('/api/config?refresh=true').then(c => { cfg = c; renderJiraStatus(); }).catch(() => {});
  } catch (e) { notice('Error de Jira', esc(e.message), 'danger'); }
  finally { $('pushBtn').disabled = false; renderTotals(); }
}
