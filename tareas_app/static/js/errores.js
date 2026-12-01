// Vista Reporte de errores y arranque de la app (init() al final, cuando ya están cargados todos los archivos).
// ---------- Reporte de errores ----------
const bg = { list: null, tab: 'draft', pending: [], busy: false, open: null, sel: new Set() };
const bgImg = (n) => `/api/bugs/images/${encodeURIComponent(n)}`;
const bgDrafts = () => (bg.list || []).filter(b => b.status === 'borrador');
// Épicas para errores: sin las viejas que se redirigen a la actual del mismo proyecto (BUG_EPIC_REDIRECT)
const bgEpics = () => jiraEpics().filter(e => !(cfg?.bug_epic_redirect || {})[e.key]);

function bgShow() {
  const cur = $('bgEpic').value;
  $('bgEpic').innerHTML = '<option value="">Que lo deduzca la IA</option>' + bgEpics().map(e => `<option value="${e.key}">${esc(e.summary)}</option>`).join('');
  $('bgEpic').value = bgEpics().some(e => e.key === cur) ? cur : '';
  if (!bg.list) bgLoad(); else bgRender();
}
async function bgLoad() {
  try { bg.list = await api('/api/bugs'); bgRender(); }
  catch (e) { $('bgList').innerHTML = `<div class="note err">${esc(e.message)}</div>`; }
}

// Capturas del reporte nuevo (aún sin guardar): elegidas, arrastradas o pegadas
function bgPick(files) {
  for (const f of files) if (f.type.startsWith('image/')) bg.pending.push({ file: f, url: URL.createObjectURL(f) });
  bgRenderPending();
}
function bgRenderPending() {
  $('bgNewThumbs').innerHTML = bg.pending.map((p, i) => `<div class="bg-thumb"><img src="${p.url}" alt="Captura ${i + 1}">
    <button onclick="bgUnpick(${i})" title="Quitar" aria-label="Quitar captura">×</button></div>`).join('');
}
function bgUnpick(i) { URL.revokeObjectURL(bg.pending[i].url); bg.pending.splice(i, 1); bgRenderPending(); }
function bgPasteFiles(e) {
  const files = [...(e.clipboardData?.items || [])].filter(it => it.kind === 'file' && it.type.startsWith('image/')).map(it => {
    const f = it.getAsFile(); return new File([f], `captura-${Date.now()}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: f.type });
  });
  if (files.length) { e.preventDefault(); bgPick(files); }
}

async function bgCreate() {
  const text = $('bgText').value.trim();
  if (!text) return $('bgNote').innerHTML = '<div class="note err">Describe el error antes de redactarlo.</div>';
  if (bg.busy) return;
  bg.busy = true; $('bgBtn').disabled = true;
  $('bgBtn').innerHTML = '<span class="spinner"></span> Redactando…'; $('bgNote').innerHTML = '';
  const fd = new FormData();
  fd.append('text', text); fd.append('provider', $('provider').value); fd.append('epic_key', $('bgEpic').value);
  for (const p of bg.pending) fd.append('files', p.file, p.file.name);
  try {
    const b = await api('/api/bugs', { method: 'POST', body: fd });
    (bg.list ||= []).unshift(b);
    $('bgText').value = ''; bg.pending.forEach(p => URL.revokeObjectURL(p.url)); bg.pending = []; bgRenderPending();
    await bgCollapse(); bg.tab = 'draft'; bg.open = b.id; bgRender();
    document.getElementById('bug-' + b.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('Borrador listo: revísalo y créalo en Jira');
  } catch (e) { $('bgNote').innerHTML = `<div class="note err">${esc(e.message)}</div>`; }
  finally { bg.busy = false; $('bgBtn').disabled = false; $('bgBtn').textContent = 'Redactar con IA'; }
}

const BG_KINDS = { Error: 'k-error', Bug: 'k-bug', Mejora: 'k-mejora' };
const bgProj = (b) => b.epic_name || (b.project_name || '').toUpperCase();
const bgTitle = (b) => `${bgProj(b) || 'PROYECTO'} - ${(b.title || '').replace(/\s+-\s+(error|bug|mejora)\s*$/i, '') || '(sin título)'} - ${b.kind}`;

function bgRender() {
  const drafts = bgDrafts(), done = (bg.list || []).filter(b => b.status !== 'borrador');
  $('bg-k-draft').textContent = drafts.length; $('bg-k-jira').textContent = done.length;
  $('bgBadge').textContent = drafts.length; $('bgBadge').hidden = !drafts.length;
  $('bgTabs').innerHTML = [['draft', 'Borradores', drafts.length], ['jira', 'Creados en Jira', done.length]].map(([k, l, n]) =>
    `<button class="${bg.tab === k ? 'on' : ''}" onclick="bgTab('${k}')">${l}<span class="cnt">${n}</span></button>`).join('');
  const list = bg.tab === 'draft' ? drafts : done;
  for (const id of [...bg.sel]) if (!list.some(b => b.id === id)) bg.sel.delete(id);  // solo lo visible
  if (!list.length) return $('bgList').innerHTML = `<div class="empty">${bg.tab === 'draft' ? 'No hay borradores. Describe un error arriba y pulsa «Redactar con IA».' : 'Aún no has creado reportes en Jira desde aquí.'}</div>`;
  const all = list.every(b => bg.sel.has(b.id));
  $('bgList').innerHTML = bgBulkBar() + `<div class="bug-list">
    <div class="bug-head-row"><input type="checkbox" ${all ? 'checked' : ''} onchange="bgSelAll(this.checked)" title="Seleccionar todos" aria-label="Seleccionar todos">
      <span class="muted">${bg.sel.size ? `${bg.sel.size} de ${list.length} seleccionados` : `${list.length} ${bg.tab === 'draft' ? 'borradores' : 'creados en Jira'}`}</span></div>
    ${list.map(bgRow).join('')}</div>`
    + `<p class="muted" style="margin:10px 0 0">Haz clic en un reporte para ver y editar el detalle. Se crean en el backlog, sin sprint.</p>`;
}
async function bgTab(k) { await bgCollapse(); bg.tab = k; bgRender(); }

// Fila compacta; al abrirla muestra el detalle (solo una abierta a la vez)
function bgRow(b) {
  const open = bg.open === b.id, draft = b.status === 'borrador';
  const flag = b.related_key ? (b.related_done ? '<span class="kind impk" title="Reincidencia de un error cerrado">' + ic('repeat') + ' Reincidencia</span>'
    : '<span class="kind bugk" title="Ya está reportado y abierto">' + ic('ban') + ' Duplicado</span>') : '';
  const warn = draft && !b.epic_key ? (b.project_name ? '<span class="kind" title="Se creará suelto, sin épica">Sin épica</span>'
    : '<span class="kind impk" title="Falta la épica o el nombre del proyecto">Sin proyecto</span>') : '';
  return `<article class="bug-row ${open ? 'open' : ''}" id="bug-${b.id}">
    <div class="bug-sum ${bg.sel.has(b.id) ? 'chk' : ''}" onclick="bgToggle('${b.id}')" tabindex="0" onkeydown="if (event.key === 'Enter') bgToggle('${b.id}')" aria-expanded="${open}">
      <input type="checkbox" ${bg.sel.has(b.id) ? 'checked' : ''} onclick="event.stopPropagation()" onchange="bgSelOne('${b.id}', this.checked)" aria-label="Seleccionar">
      <span class="kind ${BG_KINDS[b.kind] || 'k-error'}" ${b.reported_kind && b.reported_kind !== b.kind ? `title="El reporte decía «${esc(b.reported_kind)}»; la IA lo clasificó como ${esc(b.kind)}"` : ''}>${esc(b.kind)}${b.reported_kind && b.reported_kind !== b.kind ? ' ⇄' : ''}</span>
      ${draft ? '' : `<a class="ikey" href="${browse(b.jira_key)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(b.jira_key)} ↗</a>`}
      <span class="t">${esc(draft ? bgTitle(b) : (b.jira_summary || bgTitle(b)))}</span>
      ${flag}${warn}
      ${b.priority ? `<span class="kind">${esc(b.priority)}</span>` : ''}
      ${b.images.length ? `<span class="muted" title="Capturas">${ic('clip')} ${b.images.length}</span>` : ''}
      <span class="muted">${fmtHora(b.created_at)}</span>
      <span class="chev" aria-hidden="true">▾</span>
    </div>
    ${open ? (draft ? bgDraftBody(b) : bgDoneBody(b)) : ''}
  </article>`;
}
// ---------- Selección múltiple (como en Tareas) ----------
function bgSelOne(id, on) { on ? bg.sel.add(id) : bg.sel.delete(id); bgRender(); }
function bgSelAll(on) {
  const list = (bg.list || []).filter(b => (b.status === 'borrador') === (bg.tab === 'draft'));
  list.forEach(b => on ? bg.sel.add(b.id) : bg.sel.delete(b.id)); bgRender();
}
function bgBulkBar() {
  const n = bg.sel.size;
  if (!n) return '';
  if (bg.tab !== 'draft') return `<div class="bulk bg-bulk"><b>${n} seleccionados</b><span class="spacer"></span>
    <button class="danger" onclick="bgBulkRemove()">Quitar de la lista</button>
    <button class="ghost" onclick="bg.sel.clear();bgRender()" title="Quitar la selección">✕</button></div>`;
  return `<div class="bulk bg-bulk"><b>${n} seleccionados</b>
    <select id="bbKind"><option value="">Tipo…</option>${Object.keys(BG_KINDS).map(k => `<option>${k}</option>`).join('')}</select>
    <select id="bbEpic"><option value="">Épica…</option><option value="__none">— Sin épica (suelto) —</option>${bgEpics().map(e => `<option value="${e.key}">${esc(e.summary)}</option>`).join('')}</select>
    <select id="bbPrio"><option value="">Prioridad…</option>${priorities().map(p => `<option>${esc(p)}</option>`).join('')}</select>
    <select id="bbUser">${userOptions(null, 'Responsable…').replace('</option>', '</option><option value="__none">— Sin responsable —</option>')}</select>
    <input id="bbPts" type="number" min="0" step="0.5" placeholder="Puntos" style="width:80px">
    <button onclick="bgBulkApply()">Aplicar</button>
    <span class="spacer"></span>
    <button class="primary" onclick="bgBulkJira()">Crear en Jira</button>
    <button class="danger" onclick="bgBulkRemove()">Descartar</button>
    <button class="ghost" onclick="bg.sel.clear();bgRender()" title="Quitar la selección">✕</button></div>`;
}
// Cuerpo para guardar/crear un borrador tal como está guardado (con cambios opcionales encima)
const bgBody = (b, ch = {}) => ({ title: b.title, epic_key: b.epic_key, module: b.module, submodule: b.submodule,
  description: b.description, steps: b.steps, expected: b.expected, recommendation: b.recommendation, message: b.message,
  priority: b.priority, assignee_id: b.assignee_id, story_points: b.story_points, related_key: b.related_key, kind: b.kind,
  project_name: b.project_name || '', ...ch });
const bgSelected = () => (bg.list || []).filter(b => bg.sel.has(b.id));

async function bgBulkApply() {
  const ch = {};
  if ($('bbKind').value) ch.kind = $('bbKind').value;
  if ($('bbEpic').value) ch.epic_key = $('bbEpic').value === '__none' ? null : $('bbEpic').value;
  if ($('bbPrio').value) ch.priority = $('bbPrio').value;
  if ($('bbUser').value) ch.assignee_id = $('bbUser').value === '__none' ? null : $('bbUser').value;
  if ($('bbPts').value !== '') ch.story_points = Number($('bbPts').value);
  if (!Object.keys(ch).length) return toast('Elige al menos un valor para aplicar', true);
  await bgCollapse();
  let ok = 0, errs = [];
  for (const b of bgSelected()) {
    try { bgPut(await api(`/api/bugs/${b.id}`, { method: 'PUT', body: JSON.stringify(bgBody(b, ch)) })); ok++; }
    catch (e) { errs.push(`${b.title}: ${e.message}`); }
  }
  bgRender();
  toast(errs.length ? `${ok} actualizados; ${errs.length} con error: ${errs.join(' · ')}` : `${ok} borradores actualizados`, errs.length > 0);
}

async function bgBulkRemove() {
  const sel = bgSelected(), draft = bg.tab === 'draft';
  const ok = await ask(draft ? `Descartar ${sel.length} borradores` : `Quitar ${sel.length} de la lista`,
    draft ? 'Se borran estos borradores y sus capturas. No se ha creado nada en Jira.' : 'Se quitan solo de esta lista; las incidencias siguen en Jira.',
    [{ label: 'Cancelar', value: false }, { label: draft ? 'Descartar' : 'Quitar', value: true, primary: true }]);
  if (!ok) return;
  if (sel.some(b => b.id === bg.open)) bg.open = null;
  for (const b of sel) {
    try { await api(`/api/bugs/${b.id}`, { method: 'DELETE' }); bg.list = bg.list.filter(x => x.id !== b.id); bg.sel.delete(b.id); }
    catch (e) { toast(e.message, true); }
  }
  bgRender();
}

async function bgBulkJira() {
  await bgCollapse();
  const sel = bgSelected();
  const blocked = sel.filter(b => !bgProj(b) || !b.title.trim() || (b.related_key && !b.related_done));
  const go = sel.filter(b => !blocked.includes(b));
  const why = (b) => !bgProj(b) ? 'sin épica ni proyecto' : !b.title.trim() ? 'sin título' : `duplicado de ${b.related_key}, que sigue abierto`;
  if (!go.length) return toast(`Ninguno se puede crear: ${blocked.map(b => `${b.title || '(sin título)'} (${why(b)})`).join(' · ')}`, true);
  const d = ws.defaults, count = (k) => go.filter(b => b.kind === k).length;
  const ok = await ask(`Crear ${go.length} en Jira`, `<p>Se crearán en <b>${esc(cfg.jira?.project || 'Jira')}</b>, en el <b>backlog</b> (sin sprint),
      del ${fmtDate(d.start_date || autoStart())} al ${fmtDate(d.due_date || autoDue())}:
      ${['Error', 'Bug', 'Mejora'].filter(count).map(k => `${count(k)} ${k === 'Mejora' ? 'mejora(s) como Historia' : k + (count(k) > 1 ? 's' : '')}`).join(', ')}.</p>
    ${go.some(b => !b.epic_key) ? `<p>${ic('warn')} ${go.filter(b => !b.epic_key).length} irán <b>sueltos, sin épica</b> (con el proyecto en el título).</p>` : ''}
    <ul style="margin:6px 0;padding-left:18px">${go.map(b => `<li>${esc(bgTitle(b))}${!b.epic_key ? ' <span class="muted">(sin épica)</span>' : ''}${b.related_key ? ` <span class="muted">(${ic('repeat')} enlazado con ${esc(b.related_key)})</span>` : ''}</li>`).join('')}</ul>
    ${blocked.length ? `<p class="muted">No se crearán ${blocked.length}: ${blocked.map(b => `${esc(b.title || '(sin título)')} (${why(b)})`).join(' · ')}.</p>` : ''}`,
    [{ label: 'Cancelar', value: false }, { label: `Crear ${go.length} en Jira`, value: true, primary: true }]);
  if (!ok) return;
  const done = [], errs = [], warns = [];
  for (const [i, b] of go.entries()) {
    toast(`Creando ${i + 1} de ${go.length}…`);
    try {
      const r = await api(`/api/bugs/${b.id}/jira`, { method: 'POST', body: JSON.stringify(bgBody(b)) });
      bgPut(r.bug); bg.sel.delete(b.id); done.push(r.key);
      if (r.warnings.length) warns.push(`${r.key}: ${r.warnings.join('; ')}`);
    } catch (e) { errs.push(`${b.title}: ${e.message}`); }
    bgRender();
  }
  const msg = [`${done.length} creados en Jira${done.length ? ` (${done.join(', ')})` : ''}`];
  if (errs.length) msg.push(`${errs.length} con error: ${errs.join(' · ')}`);
  if (warns.length) msg.push(`avisos: ${warns.join(' · ')}`);
  toast(msg.join('. '), errs.length + warns.length > 0);
}

async function bgCollapse() {  // al cerrar un borrador se guarda lo que haya en pantalla
  const cur = bg.open && bg.list.find(x => x.id === bg.open);
  if (cur && cur.status === 'borrador' && document.getElementById('bug-' + cur.id)?.querySelector('[data-f]')) {
    try { await bgSave(cur.id, true); } catch {}
  }
  bg.open = null;
}
async function bgToggle(id) {
  const wasOpen = bg.open === id;
  await bgCollapse();
  if (!wasOpen) bg.open = id;
  bgRender();
  if (!wasOpen) document.getElementById('bug-' + id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function bgDoneBody(b) {
  const sec = (t, v) => v ? `<div><div class="muted" style="font-weight:700">${t}</div><div style="white-space:pre-wrap">${esc(v)}</div></div>` : '';
  return `<div class="bug-body">
    ${b.related_key ? `<div class="note warn-note" style="margin:0">${ic('repeat')} Reincidencia de <a href="${browse(b.related_key)}" target="_blank" rel="noopener">${esc(b.related_key)}</a> «${esc(b.related_summary)}».</div>` : ''}
    <div class="muted">${esc(b.epic_name || '')}${b.assignee_name ? ` · ${ic('user')} ${esc(b.assignee_name)}` : ''}${b.module ? ` · ${esc(b.module)}${b.submodule ? ' / ' + esc(b.submodule) : ''}` : ''}</div>
    ${sec('Descripción', b.description)}${sec('Pasos para reproducir', b.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'))}
    ${sec('Resultado esperado', b.expected)}${sec('Recomendación', b.recommendation)}
    ${b.images.length ? `<div class="bg-thumbs">${b.images.map(n => `<div class="bg-thumb"><a href="${bgImg(n)}" target="_blank" rel="noopener"><img src="${bgImg(n)}" alt="Captura" loading="lazy"></a></div>`).join('')}</div>` : ''}
    <div class="actions"><a class="mini" href="${browse(b.jira_key)}" target="_blank" rel="noopener" style="text-decoration:none">Abrir ${esc(b.jira_key)} en Jira ↗</a>
      <button class="ghost" onclick="bgRemove('${b.id}', false)" title="Quitar de esta lista (en Jira sigue)">Quitar de la lista</button></div>
  </div>`;
}

function bgDraftBody(b) {
  const epicOpts = '<option value="">— Sin épica (suelto) —</option>' + bgEpics().map(e =>
    `<option value="${e.key}" ${e.key === b.epic_key ? 'selected' : ''}>${esc(e.summary)}</option>`).join('')
    + (b.epic_key && !bgEpics().some(e => e.key === b.epic_key) ? `<option value="${b.epic_key}" selected>${esc(b.epic_name || b.epic_key)}</option>` : '');
  const prioOpts = '<option value="">— Por defecto —</option>' + priorities().map(p => `<option ${p === b.priority ? 'selected' : ''}>${esc(p)}</option>`).join('');
  const kindOpts = Object.keys(BG_KINDS).map(k => `<option ${k === b.kind ? 'selected' : ''}>${k}</option>`).join('');
  const ta = (f, label, val, rows = 2, cls = '') => `<label class="f">${label}<textarea data-f="${f}" rows="${rows}" class="${cls}">${esc(val)}</textarea></label>`;
  return `<div class="bug-body">
    ${b.ai_note ? `<div class="note ${b.ai_note.startsWith('⚠') ? 'err' : ''}" style="margin:0">${esc(b.ai_note)}</div>` : ''}
    <input type="hidden" data-f="related_key" value="${esc(b.related_key || '')}">
    ${b.related_key ? `<div class="note ${b.related_done ? 'warn-note' : 'err'}" style="margin:0;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <span style="flex:1">${b.related_done
        ? `${ic('repeat')} <b>Reincidencia</b> de <a href="${browse(b.related_key)}" target="_blank" rel="noopener">${esc(b.related_key)}</a> «${esc(b.related_summary)}», que está <b>${esc(b.related_status)}</b>. Se puede crear: quedará enlazado y la descripción lo dirá.`
        : `${ic('ban')} <b>Duplicado</b>: ya está reportado en <a href="${browse(b.related_key)}" target="_blank" rel="noopener">${esc(b.related_key)}</a> «${esc(b.related_summary)}», que sigue <b>${esc(b.related_status)}</b>. Un error solo se repite si el anterior está cerrado.`}</span>
      <button class="mini" onclick="bgUnrelate('${b.id}')">No es el mismo error</button></div>` : ''}
    ${b.kind_reason ? `<div class="note ${b.reported_kind && b.reported_kind !== b.kind ? 'warn-note' : ''}" style="margin:0;background:${b.reported_kind && b.reported_kind !== b.kind ? '' : 'var(--sunk)'}">
      <b>Por qué es ${esc(b.kind)}:</b> ${esc(b.kind_reason)}${b.reported_kind && b.reported_kind !== b.kind
        ? ` <b>El reporte lo llamaba «${esc(b.reported_kind)}»; la IA lo corrigió.</b>` : ''}</div>` : ''}
    <div class="title-row"><span class="pre" data-pre ${b.epic_key ? '' : 'hidden'}>${esc(b.epic_name || '')} -</span>
      <input data-f="project_name" class="proj" value="${esc(b.project_name || '')}" placeholder="PROYECTO" ${b.epic_key ? 'hidden' : ''}
        title="Sin épica, el título empieza por el nombre del proyecto" aria-label="Proyecto del título" oninput="this.value = this.value.toUpperCase()"><span class="pre" ${b.epic_key ? 'hidden' : ''} data-dash>-</span>
      <input data-f="title" value="${esc((b.title || '').replace(/\s+-\s+(error|bug|mejora)\s*$/i, ''))}" placeholder="Qué falla y dónde" aria-label="Título">
      <span class="pre" data-suf>- ${esc(b.kind)}</span></div>
    <div class="bug-grid five">
      <label class="f">Tipo<select data-f="kind" onchange="bgTitleParts('${b.id}')" title="Error: no deja completar la acción · Bug: se completa pero se comporta mal · Mejora: no es un fallo">${kindOpts}</select></label>
      <label class="f">Proyecto (épica)<select data-f="epic_key" onchange="bgTitleParts('${b.id}')">${epicOpts}</select></label>
      <label class="f">Prioridad<select data-f="priority">${prioOpts}</select></label>
      <label class="f">Responsable<select data-f="assignee_id">${userOptions(b.assignee_id, '— Sin responsable —', b.assignee_name)}</select></label>
      <label class="f">Puntos<input data-f="story_points" type="number" min="0" step="0.5" value="${b.story_points ?? ''}"></label>
    </div>
    <div class="bug-grid two">
      <label class="f">Módulo<input data-f="module" value="${esc(b.module)}"></label>
      <label class="f">Submódulo / pantalla<input data-f="submodule" value="${esc(b.submodule)}"></label>
    </div>
    ${ta('description', 'Descripción', b.description, 3)}
    ${ta('steps', 'Pasos para reproducir (uno por línea)', b.steps.join('\n'), Math.max(2, b.steps.length))}
    <div class="bug-grid two">${ta('expected', 'Resultado esperado', b.expected)}${ta('recommendation', 'Recomendación', b.recommendation)}</div>
    ${ta('message', 'Mensaje de error / traza', b.message, b.message ? 4 : 2, 'mono')}
    <div><div class="muted" style="font-weight:700;margin-bottom:4px">Evidencia (se adjunta en Jira)</div>
      <div class="bg-thumbs">${b.images.map(n => `<div class="bg-thumb"><a href="${bgImg(n)}" target="_blank" rel="noopener"><img src="${bgImg(n)}" alt="Captura" loading="lazy"></a>
        <button onclick="bgDelImage('${b.id}', '${esc(n)}')" title="Quitar captura" aria-label="Quitar captura">×</button></div>`).join('')}
        <label class="bg-add mini" style="display:grid;place-items:center;cursor:pointer">+ Captura<input type="file" accept="image/*" multiple hidden onchange="bgAddImages('${b.id}', this.files)"></label></div></div>
    <details><summary>Texto original</summary><pre>${esc(b.source_text)}</pre></details>
    <div class="actions"><span class="muted" style="margin-right:auto;align-self:center">Se crea en el backlog (sin sprint), con las fechas de ${ic('gear')} Configuración</span>
      <button class="danger" onclick="bgRemove('${b.id}', true)">Descartar</button>
      <button onclick="bgSave('${b.id}')">Guardar</button>
      <button class="primary" onclick="bgToJira('${b.id}', this)" ${b.related_key && !b.related_done ? 'disabled title="Duplicado de un error abierto"' : ''}>Crear en Jira</button></div>
  </div>`;
}

function bgTitleParts(id) {
  const card = document.getElementById('bug-' + id), sel = card.querySelector('[data-f=epic_key]');
  card.querySelector('[data-pre]').textContent = `${sel.value ? sel.options[sel.selectedIndex].text : ''} -`;
  for (const [q, show] of [['[data-pre]', !!sel.value], ['[data-f=project_name]', !sel.value], ['[data-dash]', !sel.value]]) card.querySelector(q).hidden = !show;
  card.querySelector('[data-suf]').textContent = `- ${card.querySelector('[data-f=kind]').value}`;
}
function bgForm(id) {
  const out = {}, card = document.getElementById('bug-' + id);
  for (const el of card.querySelectorAll('[data-f]')) out[el.dataset.f] = el.value;
  out.steps = out.steps.split('\n').map(x => x.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean);
  out.story_points = out.story_points === '' ? null : Number(out.story_points);
  for (const k of ['epic_key', 'priority', 'assignee_id']) out[k] = out[k] || null;
  out.title = out.title.replace(/\s+-\s+(error|bug|mejora)\s*$/i, '').trim();
  return out;
}
const bgPut = (b) => { const i = bg.list.findIndex(x => x.id === b.id); if (i >= 0) bg.list[i] = b; };

async function bgSave(id, quiet = false) {
  try { const b = await api(`/api/bugs/${id}`, { method: 'PUT', body: JSON.stringify(bgForm(id)) }); bgPut(b); if (!quiet) toast('Borrador guardado'); return b; }
  catch (e) { toast(e.message, true); throw e; }
}
async function bgUnrelate(id) {
  document.querySelector(`#bug-${id} [data-f=related_key]`).value = '';
  try { await bgSave(id, true); bgRender(); toast('Vínculo quitado: se tratará como un error nuevo'); } catch {}
}
async function bgAddImages(id, files) {
  try {
    await bgSave(id, true);
    const fd = new FormData(); for (const f of files) fd.append('files', f, f.name);
    bgPut(await api(`/api/bugs/${id}/images`, { method: 'POST', body: fd })); bgRender();
  } catch (e) { toast(e.message, true); }
}
async function bgDelImage(id, name) {
  try { await bgSave(id, true); bgPut(await api(`/api/bugs/${id}/images/${encodeURIComponent(name)}`, { method: 'DELETE' })); bgRender(); }
  catch (e) { toast(e.message, true); }
}
async function bgRemove(id, draft) {
  const ok = await ask(draft ? 'Descartar borrador' : 'Quitar de la lista',
    draft ? 'Se borra este borrador y sus capturas. No se ha creado nada en Jira.' : 'Se quita solo de esta lista; la incidencia sigue en Jira.',
    [{ label: 'Cancelar', value: false }, { label: draft ? 'Descartar' : 'Quitar', value: true, primary: true }]);
  if (!ok) return;
  try { await api(`/api/bugs/${id}`, { method: 'DELETE' }); bg.list = bg.list.filter(b => b.id !== id); bgRender(); }
  catch (e) { toast(e.message, true); }
}
async function bgToJira(id, btn) {
  const f = bgForm(id);
  if (!f.title.trim()) return toast('Ponle un título al error', true);
  const b = bg.list.find(x => x.id === id), epic = f.epic_key ? (jiraEpics().find(e => e.key === f.epic_key)?.summary || b.epic_name) : null;
  if (!epic && !f.project_name.trim()) return toast('Elige la épica o escribe el nombre del proyecto para el título', true);
  const d = ws.defaults, jt = { Error: 'un Error', Bug: 'un Bug (tipo 10114)', Mejora: 'una Historia de mejora' }[f.kind];
  const ok = await ask(`Crear ${f.kind.toLowerCase()} en Jira`, `<p>Se creará en <b>${esc(cfg.jira?.project || 'Jira')}</b> ${jt} ${epic ? `en la épica <b>${esc(epic)}</b>` : '<b>suelto, sin épica</b>'}, en el <b>backlog</b>:</p>
    <p><b>${esc(bgTitle({ ...f, epic_name: epic }))}</b></p>
    <p class="muted">${f.assignee_id ? `Para ${esc(users().find(u => u.accountId === f.assignee_id)?.displayName || '')}, ` : 'Sin responsable, '}sin sprint,
      del ${fmtDate(d.start_date || autoStart())} al ${fmtDate(d.due_date || autoDue())}${b.images.length ? `, con ${b.images.length} captura(s) adjunta(s)` : ''}.</p>
    ${b.related_key && f.related_key ? `<p>${ic('repeat')} Reincidencia: quedará enlazado con <b>${esc(b.related_key)}</b>.</p>` : ''}`,
    [{ label: 'Cancelar', value: false }, { label: 'Crear en Jira', value: true, primary: true }]);
  if (!ok) return;
  btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Creando…';
  try {
    const r = await api(`/api/bugs/${id}/jira`, { method: 'POST', body: JSON.stringify(f) });
    bgPut(r.bug); bgRender();
    bg.open = null; bgRender();
    toast(`${f.kind} ${r.key} creado en Jira${r.warnings.length ? ` (avisos: ${r.warnings.join('; ')})` : ''}`, r.warnings.length > 0);
  } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = 'Crear en Jira'; }
}

$('bgText').addEventListener('paste', bgPasteFiles);
$('bgText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) bgCreate(); });
for (const ev of ['dragover', 'dragenter']) $('bgDrop').addEventListener(ev, (e) => { e.preventDefault(); $('bgDrop').classList.add('over'); });
for (const ev of ['dragleave', 'drop']) $('bgDrop').addEventListener(ev, () => $('bgDrop').classList.remove('over'));
$('bgDrop').addEventListener('drop', (e) => { e.preventDefault(); bgPick(e.dataTransfer.files); });

init();
