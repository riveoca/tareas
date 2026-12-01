// Base: estado global, utilidades, datos de Jira, arranque (init) y Configuración.
let cfg = null, ws = null, mode = 'text', pickedFiles = [], saveTimer = null, lastResults = null;
const selected = new Set();
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const newId = () => Math.random().toString(16).slice(2, 12);
// Íconos de línea (en lugar de emojis): ic('bell') devuelve un <svg> con el mismo trazo que el menú lateral.
// En el HTML fijo se usa <i data-ic="bell"></i>, que se rellena al cargar.
const ICONS = {
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/>',
  clip: '<path d="m21 11-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/>',
  pencil: '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  sprint: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1z"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  warn: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  no: '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/>',
};
const ic = (n) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;
// Punto de color para los grupos de alertas
const dot = (c) => `<i class="adot" style="background:${c}"></i>`;
document.addEventListener('DOMContentLoaded', () => document.querySelectorAll('[data-ic]').forEach(e => { e.outerHTML = ic(e.dataset.ic); }));
const fmtDate = (d) => d ? d.split('-').reverse().join('/') : '';
const iso = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
const autoStart = () => iso(new Date());                                                   // hoy
const autoDue = () => { const t = new Date(); return iso(new Date(t.getFullYear(), t.getMonth() + 1, 0)); };  // fin de mes
// Configuración con las fechas automáticas resueltas (vacío en Configuración = automático)
const effDefaults = () => ({ ...ws.defaults, start_date: ws.defaults.start_date || autoStart(), due_date: ws.defaults.due_date || autoDue() });

async function api(path, opts = {}) {
  const isForm = opts.body instanceof FormData;
  const r = await fetch(path, { ...opts, headers: opts.body && !isForm ? {'Content-Type': 'application/json'} : {} });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(typeof data.detail === 'string' ? data.detail : data.detail?.message || r.statusText);
    err.status = r.status; err.data = data.detail;
    throw err;
  }
  return data;
}

// ---------- Datos de Jira ----------
const users = () => cfg?.jira?.users || [];
const sprints = () => cfg?.jira?.sprints || [];
const stdTypes = () => { const t = (cfg?.jira?.issue_types || []).filter(t => t.level === 0).map(t => t.name); return t.length ? t : ['Task', 'Story', 'Bug']; };
const priorities = () => cfg?.jira?.priorities || [];
const browse = (key) => cfg?.jira ? `${cfg.jira.base_url}/browse/${key}` : '#';
const POINTS = null;  // los puntos se estiman en Jira; el desglose ya se hace a tamaño de 1 punto
const norm = (x) => (x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\W_]+/g, ' ').trim();
// Formato "PROYECTO - descripción - info": el primer tramo es el nombre exacto de la épica
function formatTitle(epicName, title, oldEpicName = null) {
  let parts = (title || '').split(/\s+-\s+/).map(x => x.trim()).filter(Boolean);
  for (const name of [oldEpicName, epicName].filter(Boolean)) {
    for (let k = 1; k <= parts.length; k++) if (norm(parts.slice(0, k).join(' - ')) === norm(name)) { parts = parts.slice(k); break; }
  }
  return [epicName.trim(), ...parts].join(' - ');
}
const jiraEpics = () => cfg?.jira?.epics || [];
const allTasks = () => ws.plan.epics.flatMap(e => e.tasks.map(t => ({ t, e })));
const findTask = (id) => allTasks().find(x => x.t.id === id);

// ---------- Arranque ----------
// Aviso cuando la sesión de Claude Code o el token de Jira fallan o están por caducar (7 días antes)
async function checkCredentials() {
  let c; try { c = await api('/api/credentials'); } catch { return; }
  const days = (d) => Math.floor((new Date(d) - new Date()) / 864e5), when = (d) => fmtDate(String(d).slice(0, 10));
  const bad = [], soon = [];
  if (c.claude?.logged_in === false) bad.push('La sesión de Claude Code está cerrada: abre una terminal, ejecuta <code>claude</code> y escribe <code>/login</code>.');
  else if (c.claude?.expires_at && days(c.claude.expires_at) <= 7)
    (days(c.claude.expires_at) < 0 ? bad : soon).push(`La sesión de Claude Code ${days(c.claude.expires_at) < 0 ? 'caducó' : 'caduca'} el ${when(c.claude.expires_at)}: renuévala con <code>claude</code> → <code>/login</code>.`);
  if (c.jira?.ok === false) bad.push('Jira rechazó la conexión: revisa <code>JIRA_API_TOKEN</code> en <code>.env</code> (puede haber caducado) y reinicia la app.');
  else if (c.jira?.expires && days(c.jira.expires) <= 7)
    (days(c.jira.expires) < 0 ? bad : soon).push(`El token de Jira ${days(c.jira.expires) < 0 ? 'caducó' : 'caduca'} el ${when(c.jira.expires)}: crea uno nuevo en Atlassian, ponlo en <code>JIRA_API_TOKEN</code> y la fecha en <code>JIRA_TOKEN_EXPIRES</code>.`);
  const msgs = [...bad, ...soon], key = 'credHide' + [...msgs.join('')].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 0);
  let hidden = false; try { hidden = !bad.length && localStorage.getItem(key) === new Date().toDateString(); } catch {}
  const box = $('credWarn');
  box.hidden = !msgs.length || hidden;
  box.classList.toggle('bad', !!bad.length);
  box.innerHTML = `${ic('warn')}<ul>${msgs.map(m => `<li>${m}</li>`).join('')}</ul>${bad.length ? ''
    : `<button class="ghost" title="Ocultar hasta mañana" onclick="try { localStorage.setItem('${key}', new Date().toDateString()); } catch {} $('credWarn').hidden = true">✕</button>`}`;
}

async function init() {
  try { cfg = await api('/api/config'); } catch (e) { cfg = { jira: null, jira_error: e.message }; }
  const avail = cfg.providers || { claude_code: true, claude: true, ollama: true };
  for (const o of [...$('provider').options]) if (!avail[o.value]) o.remove();
  $('provider').querySelector('[value=ollama]').text = `Local (${cfg.ollama_model || 'Ollama'})`;
  const saved = localStorage.getItem('provider');
  $('provider').value = avail[saved] ? saved : (avail[cfg.default_provider] ? cfg.default_provider : $('provider').options[0].value);
  $('provider').onchange = () => localStorage.setItem('provider', $('provider').value);
  ws = await api('/api/state');
  renderJiraStatus(); renderAll();
  checkCredentials(); setInterval(checkCredentials, 30 * 60 * 1000);
  // Vista inicial: la del enlace, si no la última usada, si no la bandeja
  const fromHash = Object.keys(VIEW_HASH).find(k => VIEW_HASH[k] === location.hash) || (location.hash === '#mis-tareas' ? 'bandeja' : null);
  let v = fromHash;
  try { v = v || localStorage.getItem('view'); } catch {}
  if (v === 'mine') v = 'bandeja';
  setView(v || 'bandeja');
  if (cfg.jira && !MINE_VIEWS.includes(v || 'bandeja')) { mwInitUsers(); mwLoad(); }  // en segundo plano, para el contador de alertas
  if (!bg.list) api('/api/bugs').then(l => { bg.list = l; bgRender(); }).catch(() => {});  // contador de borradores de errores
}

function renderJiraStatus() {
  const j = cfg.jira;
  $('avatar').textContent = j ? initials(j.me) : '?'; $('avatar').title = j ? `${j.me} · ver mis tareas` : '';
  const read = MINE_VIEWS.includes(mw.view) && mw.loadedAt && !$('mineView').hidden
    ? ` · leído ${mw.loadedAt.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}` : '';
  $('jiraStatus').innerHTML = j
    ? `<span class="sync" title="${j.users.length} personas · ${j.epics.length} épicas · ${j.sprints.length} sprints">Jira ${esc(j.project)}${read}</span>
       <button class="ghost" onclick="refreshJira()" title="Recargar datos de Jira">↻</button>`
    : `<span class="sync off" title="${esc(cfg.jira_error)}">Jira no conectado (revisa .env)</span> <button class="ghost" onclick="refreshJira()">↻</button>`;
}
async function refreshJira() { cfg = await api('/api/config?refresh=true'); renderJiraStatus(); renderAll(); }

function renderAll() { renderDefaults(); renderFilters(); renderTasks(); }

// ---------- Configuración ----------
function renderDefaults() {
  const d = ws.defaults;
  $('defaultsBar').innerHTML = `Las tareas nuevas se crean para ${ic('user')} <b>${esc(d.assignee_name || 'sin responsable')}</b>
    en ${ic('sprint')} <b>${esc(d.sprint_name || 'ningún sprint')}</b> (si no tienen Historia; si la tienen, van como subtareas en su sprint), del ${ic('cal')} <b>${d.start_date ? fmtDate(d.start_date) : `hoy (${fmtDate(autoStart())})`}</b>
    al <b>${d.due_date ? fmtDate(d.due_date) : `fin de mes (${fmtDate(autoDue())})`}</b>.
    <button class="hero-link" onclick="openConfig()">Cambiar</button>`;
  $('bgDefaults').innerHTML = `Se crean para ${ic('user')} <b>${esc(d.assignee_name || cfg?.jira?.me || 'sin responsable')}</b> · en el backlog · ${ic('cal')} ${d.start_date ? fmtDate(d.start_date) : 'hoy'} → ${d.due_date ? fmtDate(d.due_date) : 'fin de mes'}`;
}
function userOptions(selectedId, empty = '— Sin responsable —', selectedName = null) {
  const missing = selectedId && !users().some(u => u.accountId === selectedId);
  return `<option value="">${empty}</option>` + (missing ? `<option value="${esc(selectedId)}" selected>${cfg?.jira ? '⚠ ' : ''}${esc(selectedName || 'Responsable guardado')}${cfg?.jira ? ' (no está en Jira)' : ''}</option>` : '') + users().map(u => `<option value="${u.accountId}" ${u.accountId === selectedId ? 'selected' : ''}>${esc(u.displayName)}</option>`).join('');
}
function sprintOptions(selectedId, empty = '— Sin sprint —', selectedName = null) {
  const missing = selectedId && !sprints().some(s => s.id === selectedId);
  return `<option value="">${empty}</option>` + (missing ? `<option value="${selectedId}" selected>${cfg?.jira ? '⚠ ' : ''}${esc(selectedName || 'Sprint ' + selectedId)}${cfg?.jira ? ' (no existe o está cerrado)' : ''}</option>` : '') + sprints().map(s => `<option value="${s.id}" ${s.id === selectedId ? 'selected' : ''}>${esc(s.name)}${s.state === 'active' ? ' (activo)' : ''}</option>`).join('');
}
function openConfig() {
  const d = ws.defaults;
  $('cAssignee').innerHTML = userOptions(d.assignee_id, undefined, d.assignee_name);
  $('cSprint').innerHTML = sprintOptions(d.sprint_id, undefined, d.sprint_name);
  $('cStart').value = d.start_date || ''; $('cDue').value = d.due_date || ''; dateHints();
  $('cStart').oninput = $('cDue').oninput = dateHints;
  $('cSprintHint').textContent = cfg.jira ? (sprints().length ? '' : 'El proyecto no tiene sprints activos o futuros (¿tablero kanban?)') : 'Conecta Jira para ver el equipo y los sprints';
  $('cfgDlg').showModal();
}
function dateHints() {
  $('cStartHint').textContent = $('cStart').value ? 'Fecha fija' : `Vacío = automático: hoy (${fmtDate(autoStart())})`;
  $('cDueHint').textContent = $('cDue').value ? 'Fecha fija' : `Vacío = automático: último día del mes (${fmtDate(autoDue())})`;
}
function sprintDates() {
  const s = sprints().find(s => s.id === Number($('cSprint').value));
  $('cSprintHint').textContent = s?.startDate ? `Sprint: ${fmtDate(s.startDate)} → ${fmtDate(s.endDate)}` : '';
}
function readConfig() {
  const d = ws.defaults, a = $('cAssignee').value, sp = Number($('cSprint').value) || null;
  const u = users().find(u => u.accountId === a) || (a && a === d.assignee_id ? { accountId: a, displayName: d.assignee_name } : null);
  const s = sprints().find(s => s.id === sp) || (sp && sp === d.sprint_id ? { id: sp, name: d.sprint_name } : null);
  return { assignee_id: u?.accountId || null, assignee_name: u?.displayName || null,
           sprint_id: s?.id || null, sprint_name: s?.name || null,
           start_date: $('cStart').value || null, due_date: $('cDue').value || null };
}
async function saveConfig(applyToPending) {
  const d = readConfig();
  if (d.start_date && d.due_date && d.start_date > d.due_date) return notice('Fechas al revés', 'La fecha de inicio es posterior a la de finalización.');
  ws.defaults = (await api('/api/defaults', { method: 'PUT', body: JSON.stringify(d) })).defaults;
  if (applyToPending) {
    const pend = allTasks().filter(x => !x.t.jira_key);
    if (pend.length && await confirmBox('Aplicar a las pendientes', `<p style="margin:0">¿Aplicar el responsable, el sprint y las fechas a las <b>${pend.length}</b> tareas que aún no se suben a Jira?</p>`, 'Aplicar')) {
      const eff = { ...d, start_date: d.start_date || autoStart(), due_date: d.due_date || autoDue() };
      pend.forEach(({ t }) => Object.assign(t, eff));
      saveTimer = 1; await flushSave();
    }
  }
  $('cfgDlg').close(); renderAll();
}

// ---------- Diálogos propios (en vez de alert/confirm/prompt del navegador) ----------
// tone: '' (informativo), 'warn' (advertencia) o 'danger' (borra o no tiene vuelta atrás)
const DLG_IC = { '': 'bell', info: 'bell', warn: 'warn', danger: 'trash', ok: 'ok', edit: 'pencil' };
function ask(title, bodyHtml, buttons, tone = '') {
  return new Promise(resolve => {
    const dlg = $('askDlg');
    dlg.dataset.tone = tone; $('askIc').innerHTML = ic(DLG_IC[tone] || 'bell');
    $('askTitle').textContent = title; $('askBody').innerHTML = bodyHtml;
    $('askFoot').innerHTML = buttons.map((b, i) => `<button class="${b.primary ? 'primary' : ''} ${b.danger ? 'danger-fill' : ''}" data-i="${i}">${esc(b.label)}</button>`).join('');
    const done = (v) => { dlg.close(); resolve(v); };
    $('askFoot').onclick = (e) => { const i = e.target.closest('button')?.dataset.i; if (i != null) done(buttons[i].value); };
    dlg.oncancel = (e) => { e.preventDefault(); done(null); };
    dlg.showModal();
    // El foco va al botón principal (Enter acepta), o al campo de texto si lo hay
    ($('askBody').querySelector('input, textarea') || $('askFoot').querySelector('.primary, .danger-fill'))?.focus();
  });
}
const notice = (title, html, tone = 'warn') => ask(title, html, [{ label: 'Entendido', value: true, primary: true }], tone);
const confirmBox = (title, html, okLabel = 'Aceptar', tone = '') =>
  ask(title, html, [{ label: 'Cancelar', value: false }, { label: okLabel, value: true, primary: tone !== 'danger', danger: tone === 'danger' }], tone).then(Boolean);
async function promptBox(title, label, value = '', okLabel = 'Aceptar') {
  const body = `<label>${esc(label)}<input id="askInput" value="${esc(value)}" maxlength="200"
    onkeydown="if (event.key === 'Enter') { event.preventDefault(); $('askFoot').querySelector('.primary').click(); }"></label>`;
  const p = ask(title, body, [{ label: 'Cancelar', value: null }, { label: okLabel, value: 'ok', primary: true }], 'edit');
  $('askInput').select();
  const v = (await p) === 'ok' ? $('askInput').value.trim() : null;
  return v || null;
}
