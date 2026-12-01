// Vistas de Mis tareas (Bandeja, Tablero y Tabla tipo backlog), alertas, detalle y escritura en Jira.
// ---------- Mis tareas: Historias y subtareas de una persona, editadas directamente en Jira ----------
// Tres vistas sobre los mismos datos: Bandeja (lo urgente primero), Tablero (columnas por estado) y Tabla (con panel
// de detalle). Las Historias son el espejo de las tareas del Planner (la sincronización del jefe lleva los cambios
// allí): se pueden editar tras un aviso. Las subtareas solo si las creó el usuario (el servidor también lo exige).
const FESTIVOS = new Set(['2026-11-02', '2026-11-16', '2026-12-08', '2026-12-25', '2027-01-01', '2027-01-11',
  '2027-03-22', '2027-03-25', '2027-03-26', '2027-05-01', '2027-05-10', '2027-05-31', '2027-06-07', '2027-07-05',
  '2027-07-20', '2027-08-07', '2027-08-16', '2027-10-18', '2027-11-01', '2027-11-15', '2027-12-08', '2027-12-25']);
const mw = { data: null, byKey: {}, account: null, loading: false, ticket: 0, warned: false, view: 'bandeja',
             scope: null, epicP2: null, filt: 'open', query: '', selected: null, openEpics: {}, showDone: {},
             attnAll: false, log: [], alertOpen: null, lanes: {} };
let mwSoonDays = 3; try { mwSoonDays = Number(localStorage.getItem('mwSoon')) || 3; } catch {}
const MINE_VIEWS = ['bandeja', 'tablero', 'tabla'];
const STALE_DAYS = 5;  // «En curso» sin ningún cambio en Jira durante estos días hábiles = alerta
const CATS = [['new', 'Por hacer'], ['indeterminate', 'En curso'], ['done', 'Finalizada']];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const EPIC_COLORS = ['#5B5BD6', '#D6409F', '#12A594', '#E5484D', '#F76B15', '#0090FF', '#8E4EC6', '#3E9B4F'];
const isHist = (it) => !it.subtask;
const isOpen = (it) => it.category !== 'done';
const isStory = (it) => /histor|story/i.test(it.type);
const canEdit = (it) => !it.subtask || it.mine;
const mwItems = () => mw.data ? mw.data.items : [];
const mwParents = () => mwItems().filter(isHist);
const mwSubsOf = (key) => mwItems().filter(i => i.subtask && i.parent === key);
const byDue = (a, b) => (a.due_date || '9').localeCompare(b.due_date || '9') || a.key.localeCompare(b.key);
const isWorkday = (d) => !isWeekend(d) && !FESTIVOS.has(iso(d));
const shortDate = (d) => d ? `${Number(d.slice(8, 10))} ${MESES[Number(d.slice(5, 7)) - 1]}` : '';
const activeSprint = () => sprints().find(s => s.state === 'active');
const inSprint = (p) => p.sprint?.state === 'active';
const epicName = (k) => k ? (mw.data?.epics[k] || k) : 'Sin épica';
// Color por épica: cada épica cargada recibe uno distinto, en orden de clave (sin épica = gris)
const epicColor = (k) => { const ks = Object.keys(mw.data?.epics || {}).sort(); return k && ks.includes(k) ? EPIC_COLORS[ks.indexOf(k) % EPIC_COLORS.length] : 'var(--faint)'; };
const epicOf = (it) => it.subtask ? mw.byKey[it.parent]?.parent : it.parent;
const etag = (it) => { const k = epicOf(it); return `<span class="etag" style="--ec:${epicColor(k)}">${esc(epicName(k))}</span>`; };
// "PROYECTO/CLIENTE - Instalar…" → "Instalar…": el prefijo del proyecto ya lo dice la etiqueta de la épica
function cleanTitle(s) {
  const parts = (s || '').split(/\s+-\s+/);
  return parts.length > 1 && !/[a-záéíóúñ]/.test(parts[0]) ? parts.slice(1).join(' - ') : s;
}
function addWorkdays(fromIso, n) {
  let d = parseDay(fromIso);
  while (n > 0) { d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); if (isWorkday(d)) n--; }
  return iso(d);
}
function prevWorkday(isoDay) {
  const d = new Date(isoDay + 'T00:00');
  do d.setDate(d.getDate() - 1); while (!isWorkday(d));
  return iso(d);
}
function workdaysBetween(a, b) {
  let n = 0, d = parseDay(a); const end = parseDay(b);
  while (d < end) { d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); if (isWorkday(d)) n++; }
  return n;
}
// Las fechas solo son urgentes en el sprint activo; en el backlog son orientativas (se muestran sin alarma)
const inSprintItem = (it) => inSprint(it.subtask ? (mw.byKey[it.parent] || it) : it);
const isLate = (it) => isOpen(it) && it.due_date && it.due_date < autoStart() && inSprintItem(it);
const isSoon = (it) => isOpen(it) && it.due_date && !isLate(it) && inSprintItem(it) && it.due_date <= addWorkdays(autoStart(), mwSoonDays);
const isPastBacklog = (it) => isOpen(it) && it.due_date && it.due_date < autoStart() && !inSprintItem(it);
const progress = (p) => p.progress?.total ? p.progress.done / p.progress.total : (isOpen(p) ? 0 : 1);
const progTxt = (p) => p.progress?.total ? `${p.progress.done}/${p.progress.total}` : '';
const bar = (f, extra = '') => `<span class="bar" ${extra}><i style="width:${Math.round(f * 100)}%"></i></span>`;
function dueHtml(it) {
  if (!it.due_date) return '<span class="due">sin fecha</span>';
  const backlog = !inSprintItem(it);
  return `<span class="due ${isLate(it) ? 'late' : isSoon(it) ? 'soon' : backlog ? 'bl' : ''}"
    title="Cierre: ${fmtDate(it.due_date)}${backlog ? ' · backlog: fecha orientativa' : ''}"><svg class="ico" viewBox="0 0 24 24">
    <rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>${shortDate(it.due_date)}${isLate(it) ? ' · vencida' : isPastBacklog(it) ? ' · pasada' : ''}</span>`;
}
const quickDue = (it) => (isSoon(it) || isLate(it)) && canEdit(it) && autoDue() > it.due_date
  ? `<button class="mini qd" onclick="event.stopPropagation(); mwPostpone('${it.key}', autoDue())" title="Cambiar el cierre al ${fmtDate(autoDue())} (fin de mes)">→ ${shortDate(autoDue())}</button>` : '';
const placeTag = (it) => inSprintItem(it) ? `<span class="kind sp">${ic('sprint')} Sprint</span>` : `<span class="kind">${ic('inbox')} Backlog</span>`;
const pillHtml = (it) => canEdit(it)
  ? `<button type="button" class="pill s-${it.category}" onclick="mwStMenu(event, '${it.key}')" title="Cambiar estado">${esc(it.status)}</button>`
  : `<span class="pill s-${it.category}" title="La creó ${esc(it.creator || 'otra persona')}: solo lectura">${esc(it.status)}</span>`;
// Elementos de la persona según el alcance elegido (sprint activo, backlog o todo)
function scoped() {
  const all = mwParents();
  return mw.scope === 'sprint' ? all.filter(inSprint) : mw.scope === 'backlog' ? all.filter(p => !inSprint(p)) : all;
}
function scopeSeg(id) {
  const all = mwParents(), n = { sprint: all.filter(inSprint).length, backlog: all.filter(p => !inSprint(p)).length, all: all.length };
  $(id).innerHTML = [['sprint', ic('sprint') + ' Sprint actual'], ['backlog', ic('inbox') + ' Backlog'], ['all', 'Todo']].map(([k, l]) =>
    `<button class="${mw.scope === k ? 'on' : ''}" onclick="mw.scope = '${k}'; mwRender()">${l}<span class="cnt">${n[k]}</span></button>`).join('');
}

function mwInitUsers() {
  const sel = $('mwUser');
  if (sel.options.length || !cfg?.jira) return;
  const me = cfg.jira.me_id;
  sel.innerHTML = users().map(u => `<option value="${u.accountId}">${esc(u.displayName)}${u.accountId === me ? ' (yo)' : ''}</option>`).join('');
  sel.value = me;
  $('mwSoon').value = String(mwSoonDays);
}

async function mwLoad() {
  if (!cfg?.jira) { $('mwMsg').innerHTML = '<div class="empty">Conecta Jira para ver tus tareas.</div>'; return; }
  const acc = $('mwUser').value || cfg.jira.me_id, ticket = ++mw.ticket;
  mw.loading = true;
  if (!mw.data || mw.account !== acc) $('mwMsg').innerHTML = '<div class="empty"><span class="spinner"></span> Leyendo de Jira…</div>';
  try {
    const d = await api(`/api/mywork?account_id=${encodeURIComponent(acc)}&done=${$('mwDone').checked}`);
    if (ticket !== mw.ticket) return;
    if (mw.account !== acc) mw.scope = null;
    mw.data = d; mw.account = acc; mw.loadedAt = new Date();
    mw.byKey = Object.fromEntries(d.items.map(i => [i.key, i]));
    $('mwMsg').innerHTML = '';
  } catch (e) {
    if (ticket === mw.ticket) $('mwMsg').innerHTML = `<div class="note err">${esc(e.message)}</div>`;
    return;
  } finally { if (ticket === mw.ticket) mw.loading = false; }
  mw.scope ||= mwParents().some(inSprint) ? 'sprint' : 'backlog';
  mwRender();
}

// ---------- Alertas (panel lateral) ----------
function mwAlerts() {
  const t = autoStart();
  const mine = mwItems().filter(i => i.assigned && isOpen(i));
  const parentDue = (i) => i.subtask ? mw.byKey[i.parent]?.due_date : null;
  return [
    { id: 'late', icon: dot('var(--late)'), label: 'Vencidas en el sprint', cls: 'late', items: mine.filter(isLate),
      note: (i) => `venció el ${fmtDate(i.due_date)} · ${workdaysBetween(i.due_date, t)} días hábiles de retraso` },
    { id: 'soon', icon: dot('var(--prog)'), label: 'Por vencer en el sprint', cls: 'soon', items: mine.filter(isSoon),
      note: (i) => i.due_date === t ? 'vence hoy' : `vence el ${fmtDate(i.due_date)}` },
    { id: 'backlog', icon: ic('inbox'), label: 'Backlog con fecha pasada', items: mine.filter(isPastBacklog),
      note: (i) => `fecha orientativa: ${fmtDate(i.due_date)} · no está en el sprint` },
    { id: 'hist', icon: dot('var(--accent)'), label: 'Historias pendientes', items: mine.filter(isHist),
      note: (i) => `${progTxt(i) || '0/0'} subtareas · cierre ${fmtDate(i.due_date) || 'sin fecha'}` },
    { id: 'ready', icon: ic('ok'), label: 'Listas para cerrar', items: mine.filter(i => isHist(i) && i.progress.total && i.progress.done === i.progress.total),
      note: () => 'todas sus subtareas están finalizadas' },
    { id: 'nobreak', icon: dot('var(--faint)'), label: 'Sin desglosar', items: mine.filter(i => isHist(i) && !i.progress.total && isStory(i)),
      note: () => 'no tiene subtareas' },
    { id: 'carry', icon: ic('repeat'), label: 'Quedaron abiertas al cerrar un sprint', cls: 'soon',
      items: mine.filter(i => i.closed_sprint),
      note: (i) => `venía del ${i.closed_sprint.name}${i.closed_sprint.end ? ` (cerró el ${fmtDate(i.closed_sprint.end)})` : ''} · ${inSprintItem(i) ? `ahora en el ${(i.subtask ? mw.byKey[i.parent]?.sprint : i.sprint)?.name || 'sprint'}` : 'quedó en el backlog'}` },
    { id: 'stale', icon: dot('var(--prog)'), label: `En curso sin movimiento (${STALE_DAYS}+ días hábiles)`, cls: 'soon',
      items: mine.filter(i => i.category === 'indeterminate' && i.updated && workdaysBetween(i.updated.slice(0, 10), t) >= STALE_DAYS),
      note: (i) => `último cambio en Jira el ${fmtDate(i.updated.slice(0, 10))} · hace ${workdaysBetween(i.updated.slice(0, 10), t)} días hábiles` },
    { id: 'holiday', icon: ic('cal'), label: 'Cierre en día no hábil',
      items: mine.filter(i => i.due_date && !isWorkday(new Date(i.due_date + 'T00:00'))),
      note: (i) => `cierra el ${fmtDate(i.due_date)}, que es ${FESTIVOS.has(i.due_date) ? 'festivo' : ['domingo', '', '', '', '', '', 'sábado'][new Date(i.due_date + 'T00:00').getDay()]} · el día hábil anterior es el ${fmtDate(prevWorkday(i.due_date))}` },
    { id: 'dates', icon: ic('warn'), label: 'Fechas incoherentes',
      items: mine.filter(i => !i.due_date || (i.start_date && i.start_date > i.due_date) || (parentDue(i) && i.due_date > parentDue(i))),
      note: (i) => !i.due_date ? 'sin fecha de cierre' : i.start_date && i.start_date > i.due_date ? 'empieza después de su cierre'
        : `cierra después que su Historia (${fmtDate(parentDue(i))})` },
  ];
}
function mwRenderAlerts() {
  const groups = mwAlerts(), mine = mw.account === cfg.jira.me_id;
  const urgent = groups[0].items.length + groups[1].items.length;
  for (const id of mine ? ['mwBadge', 'mwBell'] : ['mwBell']) {  // el del menú es siempre el del usuario conectado
    $(id).hidden = !urgent; $(id).textContent = urgent;
    $(id).title = `${groups[0].items.length} vencidas · ${groups[1].items.length} por vencer`;
  }
  $('mwAlertInfo').textContent = mine ? '' : `de ${users().find(u => u.accountId === mw.account)?.displayName || 'otra persona'}`;
  mw.alertOpen ||= new Set(groups.filter(g => ['late', 'soon', 'ready'].includes(g.id) && g.items.length).map(g => g.id));
  $('mwAlerts').innerHTML = groups.map(g => `<details class="al-group" ${mw.alertOpen.has(g.id) ? 'open' : ''}
      ontoggle="this.open ? mw.alertOpen.add('${g.id}') : mw.alertOpen.delete('${g.id}')">
    <summary><span>${g.icon} ${g.label}</span><b class="${g.items.length ? g.cls || '' : 'muted'}">${g.items.length}</b></summary>
    ${g.items.length ? g.items.sort(byDue).map(i => `<div class="al-item" onclick="mwOpen('${i.key}')"><span class="pill s-${i.category}" style="padding:2px 6px"></span>
      <div><div class="al-title">${esc(cleanTitle(i.summary))}</div><div class="muted">${i.key} · ${esc(g.note(i))}</div></div></div>`).join('')
      : '<p class="muted al-empty">Nada por aquí.</p>'}</details>`).join('');
}
function mwSetSoon(v) { mwSoonDays = Number(v); try { localStorage.setItem('mwSoon', v); } catch {} mwRender(); }
function mwDrawer(open, group) {
  open = open ?? !$('mwDrawer').classList.contains('open');
  if (group) { mw.alertOpen?.add(group); mwRenderAlerts(); }
  $('mwDrawer').classList.toggle('open', open);
}

// ---------- Render ----------
function mwRender() {
  if (!mw.data) return;
  mwRenderAlerts();
  if (mw.view === 'bandeja') renderP1();
  if (mw.view === 'tablero') renderP2();
  if (mw.view === 'tabla') renderP3();
  if (mw.selected && mw.byKey[mw.selected]) mwOpen(mw.selected, true);
  renderJiraStatus();
}

// 1. Bandeja
function renderP1() {
  scopeSeg('p1-scope');
  const me = mw.account === cfg.jira.me_id, who = users().find(u => u.accountId === mw.account)?.displayName || '';
  const list = scoped(), open = list.filter(isOpen), sp = activeSprint(), today = autoStart();
  const scopeTxt = { sprint: 'en el sprint', backlog: 'en el backlog', all: 'en total' }[mw.scope];
  const d = new Date().toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
  $('p1-date').textContent = d.charAt(0).toUpperCase() + d.slice(1);
  $('p1-hello').textContent = me ? `Tareas de ${(cfg.jira.me || '').split(' ')[0].replace(/^./, c => c.toUpperCase())}` : `Tareas de ${who}`;
  $('p1-sum').textContent = open.length ? `${me ? 'Tienes' : 'Tiene'} ${open.length} ${open.length === 1 ? 'historia o tarea abierta' : 'historias o tareas abiertas'} ${scopeTxt}.`
    : `No hay historias ni tareas abiertas ${scopeTxt}.`;
  const late = mwItems().filter(i => i.assigned && isLate(i)), need = mwItems().filter(i => i.assigned && (isLate(i) || isSoon(i))).sort(byDue);
  const pastBl = mwItems().filter(i => i.assigned && isPastBacklog(i));
  const blLine = pastBl.length ? `<p class="muted" style="margin:10px 0 0;font-size:13px">${ic('inbox')} En el backlog ${pastBl.length === 1 ? 'hay 1 tarea' : `hay ${pastBl.length} tareas`}
    con fecha pasada; como no están en el sprint no se cuentan como vencidas. <button class="linkbtn" onclick="mwDrawer(true, 'backlog')">Ver</button></p>` : '';
  $('k-open').textContent = open.length;
  $('k-late').textContent = late.length;
  $('attn').classList.toggle('calm', !need.length);
  $('k-days').textContent = sp ? workdaysBetween(today, sp.endDate) : '—';
  $('k-days-l').textContent = sp ? 'días hábiles' : 'sin sprint';
  $('p1-info').textContent = `Leído a las ${mw.loadedAt.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}`;

  // Necesita tu atención: vencidas y por vencer de todo lo asignado (no solo del alcance)
  const a = $('attn');
  if (!need.length) a.innerHTML = `<p class="ok-msg">Nada vencido ni por vencer en el sprint. Buen trabajo.</p>${blLine}`;
  else {
    const shown = mw.attnAll ? need : need.slice(0, 5), target = mwPostponeDate();
    a.innerHTML = '<h3>Necesita tu atención</h3>' + shown.map(it => `<div class="attn-row" onclick="mwOpen('${it.key}')">
        <div class="t"><div>${esc(cleanTitle(it.summary))}</div><div class="ikey">${it.key}${it.subtask ? ' · subtarea' : ''}</div></div>
        ${dueHtml(it)}${pillHtml(it)}
        ${canEdit(it) ? `<div class="acts" onclick="event.stopPropagation()"><button class="mini go" onclick="mwSetStatus('${it.key}', 'done')">Marcar finalizada</button>
          ${target !== autoDue() ? `<button class="mini" onclick="mwPostpone('${it.key}')">Mover al ${shortDate(target)}</button>` : ''}${quickDue(it)}</div>` : ''}</div>`).join('')
      + (need.length > 5 ? `<div style="margin-top:8px"><button class="linkbtn" onclick="mw.attnAll = !mw.attnAll; renderP1()">${mw.attnAll ? 'Ver menos' : `Ver las ${need.length}`}</button></div>` : '') + blLine;
  }

  // Épicas plegables con su avance; las finalizadas se esconden en una línea
  const byEpic = {};
  for (const p of list) (byEpic[p.parent || ''] ||= []).push(p);
  const keys = Object.keys(byEpic).sort((x, y) => epicName(x).localeCompare(epicName(y)));
  $('p1-epics').innerHTML = keys.length ? keys.map(ek => {
    const items = byEpic[ek].sort(byDue), done = items.filter(i => !isOpen(i)), act = items.filter(isOpen);
    if (!(ek in mw.openEpics)) mw.openEpics[ek] = act.length > 0;
    let rows = act.map(rowP1).join('');
    if (done.length) {
      if (mw.showDone[ek]) rows += done.map(rowP1).join('');
      rows += `<div class="more"><button class="linkbtn" onclick="mw.showDone['${ek}'] = !mw.showDone['${ek}']; renderP1()">${mw.showDone[ek]
        ? 'Ocultar finalizadas' : `Ver ${done.length} ${done.length === 1 ? 'finalizada' : 'finalizadas'}`}</button></div>`;
    }
    return `<div class="epic ${mw.openEpics[ek] ? '' : 'closed'}" style="--ec:${epicColor(ek)}">
      <button class="epic-h" onclick="mw.openEpics['${ek}'] = !mw.openEpics['${ek}']; renderP1()" aria-expanded="${!!mw.openEpics[ek]}">
        <span class="chev">▾</span><span class="name">${esc(epicName(ek))}</span>${bar(done.length / items.length)}<span class="cnt">${done.length} de ${items.length}</span></button>
      <div class="epic-b">${rows}</div></div>`;
  }).join('') : `<div class="epic"><div class="empty">${mw.scope === 'sprint' ? 'No hay nada asignado en el sprint activo. Mira el backlog.' : 'No hay nada por aquí.'}</div></div>`;

  // Lateral: sprint, resumen y actividad
  const mineSprint = mwParents().filter(inSprint), pct = mineSprint.length ? Math.round(100 * mineSprint.filter(i => !isOpen(i)).length / mineSprint.length) : 0;
  $('p1-sprint-name').textContent = sp ? sp.name : 'Sin sprint activo';
  $('p1-left').textContent = sp ? `${shortDate(sp.startDate)} → ${shortDate(sp.endDate)} · ${workdaysBetween(today, sp.endDate)} días hábiles restantes` : '';
  $('p1-ring').style.strokeDashoffset = (326.7 * (1 - pct / 100)).toFixed(1);
  $('p1-ringpct').textContent = pct + '%';
  $('p1-pct').textContent = mineSprint.length ? `${pct}% de ${me ? 'tus' : 'sus'} ${mineSprint.length} historias y tareas del sprint finalizadas` : `${me ? 'No tienes' : 'No tiene'} historias en el sprint activo.`;
  let days = '';
  if (sp) for (let c = parseDay(sp.startDate); iso(c) <= sp.endDate; c = new Date(c.getFullYear(), c.getMonth(), c.getDate() + 1))
    if (isWorkday(c)) days += `<i class="${iso(c) < today ? 'past' : iso(c) === today ? 'now' : ''}" title="${fmtDate(iso(c))}"></i>`;
  $('p1-days').innerHTML = days;
  const groups = mwAlerts();
  $('p1-stats').innerHTML = `<h3>Resumen</h3><p class="sub">Historias y tareas ${scopeTxt}</p>`
    + CATS.map(([c, l]) => `<div class="stat"><span class="pill s-${c}">${l}</span><b>${list.filter(i => i.category === c).length}</b></div>`).join('')
    + groups.filter(g => ['backlog', 'ready', 'nobreak', 'dates'].includes(g.id) && g.items.length).map(g =>
      `<button class="stat" onclick="mwDrawer(true, '${g.id}')"><span>${g.icon} ${g.label}</span><b>${g.items.length}</b></button>`).join('');
  $('feed').innerHTML = mw.log.length ? mw.log.slice(0, 6).map(m => `<li><i>${esc(initials(cfg.jira.me))}</i><div>${esc(m.text)}
    <small>${m.at.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}</small></div></li>`).join('')
    : '<li class="empty-f">Aún no hay cambios. Cambia un estado o una fecha y aparecerá aquí.</li>';
}
function rowP1(it) {
  const p = it.progress?.total ? `${bar(progress(it))}<span class="ikey">${progTxt(it)}</span>` : '';
  return `<div class="row" onclick="mwOpen('${it.key}')"><div class="ttl"><b title="${esc(it.summary)}">${esc(cleanTitle(it.summary))}</b>
    <div class="meta">${placeTag(it)}<span class="kind">${esc(it.type)}</span><span class="ikey">${it.key}</span>${p}${it.assigned ? '' : `<span class="muted">de ${esc(it.assignee || 'nadie')}</span>`}</div></div>
    <span style="display:flex;gap:6px;align-items:center">${quickDue(it)}${dueHtml(it)}</span><span onclick="event.stopPropagation()">${pillHtml(it)}</span></div>`;
}

// 2. Tablero
function renderP2() {
  scopeSeg('p2-scope');
  const sp = activeSprint(), list = scoped(), today = autoStart();
  const eks = [...new Set(list.map(p => p.parent || ''))].sort((x, y) => epicName(x).localeCompare(epicName(y)));
  if (mw.epicP2 != null && !eks.includes(mw.epicP2)) mw.epicP2 = null;
  $('p2-epics').innerHTML = `<button class="${mw.epicP2 == null ? 'on' : ''}" onclick="mw.epicP2 = null; renderP2()">Todas las épicas</button>`
    + eks.map(k => `<button class="${mw.epicP2 === k ? 'on' : ''}" onclick="mw.epicP2 = '${k}'; renderP2()">${esc(epicName(k))}</button>`).join('');
  const parents = list.filter(p => mw.epicP2 == null || (p.parent || '') === mw.epicP2);
  // Carriles: una Historia por fila con sus subtareas; las tareas sueltas (sin subtareas y que no son Historia) van juntas al final
  const loose = parents.filter(p => !isStory(p) && !mwSubsOf(p.key).length);
  const lanes = parents.filter(p => !loose.includes(p))
    .sort((a, b) => (isOpen(b) - isOpen(a)) || epicName(a.parent).localeCompare(epicName(b.parent)) || byDue(a, b));
  const cards = [...lanes.flatMap(h => mwSubsOf(h.key)), ...loose];
  const done = cards.filter(i => !isOpen(i)).length, pct = cards.length ? Math.round(100 * done / cards.length) : 0;
  $('p2-title').textContent = mw.scope === 'sprint' ? (sp ? sp.name : 'Sprint actual') : mw.scope === 'backlog' ? 'Backlog' : 'Todo';
  $('p2-bar').style.width = pct + '%';
  $('p2-left').textContent = `${pct}% de las subtareas listo` + (mw.scope === 'sprint' && sp ? ` · quedan ${workdaysBetween(today, sp.endDate)} días hábiles` : '');
  const count = (c) => cards.filter(i => i.category === c).length;
  const card = (it) => `<div class="scard ${isOpen(it) ? '' : 'd'} ${isLate(it) ? 'lateC' : ''}" draggable="${canEdit(it)}"
      ondragstart="event.dataTransfer.setData('text/plain', '${it.key}')" onclick="mwOpen('${it.key}')">
    <input type="checkbox" ${isOpen(it) ? '' : 'checked'} ${canEdit(it) ? '' : `disabled title="La creó ${esc(it.creator || 'otra persona')}: solo lectura"`}
      onclick="event.stopPropagation()" onchange="mwToggleSub('${it.key}', this.checked)" aria-label="Finalizar ${it.key}">
    <div class="b"><div class="t">${esc(cleanTitle(it.summary))}</div>
      <div class="f"><span class="mav" title="${esc(it.assignee || 'Sin asignar')}">${esc(initials(it.assignee))}</span><span class="ikey">${it.key}</span>
        ${dueHtml(it)}${quickDue(it)}${it.category === 'indeterminate' ? `<span class="pill s-${it.category}">${esc(it.status)}</span>` : ''}</div></div></div>`;
  const cells = (items) => CATS.map(([c]) => `<div class="cell" data-col="${c}" ondragover="mwDragOver(event)" ondragleave="this.classList.remove('over')"
      ondrop="mwDrop(event, '${c}')">${items.filter(i => i.category === c).sort(byDue).map(card).join('')}</div>`).join('');
  const lane = (h) => {
    const subs = mwSubsOf(h.key), shut = mw.lanes[h.key] ?? !isOpen(h);
    return `<section class="lane ${h.assigned ? '' : 'other'}" style="--ec:${epicColor(h.parent)}">
      <div class="lane-h"><button class="tg" onclick="mw.lanes['${h.key}'] = ${!shut}; renderP2()" aria-expanded="${!shut}" title="${shut ? 'Mostrar' : 'Ocultar'} subtareas">${shut ? '▸' : '▾'}</button>
        ${etag(h)}<span class="nm" onclick="mwOpen('${h.key}')" title="${esc(h.summary)}">${esc(cleanTitle(h.summary))}
          <span class="ikey" style="font-weight:400"> · ${h.key}${h.assigned ? '' : ` · de ${esc(h.assignee || 'nadie')}`}</span></span>
        ${h.progress?.total ? `${bar(progress(h))}<span class="ikey">${progTxt(h)}</span>` : ''}${dueHtml(h)}
        <span onclick="event.stopPropagation()">${pillHtml(h)}</span>
        ${isOpen(h) && !inSprint(h) && activeSprint() ? `<button class="mini" onclick="mwToSprint('${h.key}')" title="Pasar la Historia (y sus subtareas) al ${esc(activeSprint().name)}">→ Sprint</button>` : ''}
        ${isOpen(h) ? `<button class="mini" onclick="mwSetStatus('${h.key}', 'done')" title="Finalizar la Historia (pregunta si cerrar también tus subtareas abiertas)">✓ Cerrar Historia</button>` : ''}
        <button class="mini" onclick="mwOpen('${h.key}'); setTimeout(() => $('mdNewSub')?.focus(), 50)" title="Agregar una subtarea a esta Historia">+ Subtarea</button></div>
      ${shut ? '' : `<div class="lane-b">${subs.length ? cells(subs) : '<div class="lane-empty">Sin subtareas tuyas todavía: usa «+ Subtarea» para desglosarla.</div>'}</div>`}</section>`;
  };
  $('board').innerHTML = `<div class="lanes-h">${CATS.map(([c, l]) => `<div data-col="${c}"><span class="pill s-${c}">${l}</span><span>${count(c)}</span></div>`).join('')}</div>`
    + lanes.map(lane).join('')
    + (loose.length ? `<section class="lane" style="--ec:var(--faint)"><div class="lane-h"><span class="nm" style="cursor:default">Tareas sin Historia</span>
        <span class="ikey">${loose.length}</span></div><div class="lane-b">${cells(loose)}</div></section>` : '')
    + (lanes.length || loose.length ? '' : '<p class="muted" style="padding:20px 4px">No hay Historias ni tareas en este alcance. Prueba con «Todo».</p>');
}
function mwDragOver(e) {
  e.preventDefault();
  document.querySelectorAll('.cell.over').forEach(x => x.classList.remove('over'));
  e.currentTarget.classList.add('over');
}
function mwDrop(e, cat) {
  e.preventDefault(); e.currentTarget.classList.remove('over');
  const it = mw.byKey[e.dataTransfer.getData('text/plain')];
  if (it && it.category !== cat) mwSetStatus(it.key, cat);
}

// 3. Tabla: como el backlog de Jira (una caja por sprint activo/futuro y otra para el backlog), con el estado, la fecha
// de cierre y los puntos editables en la fila. Solo Historias y tareas (las subtareas se ven en su detalle).
const blType = (it) => /bug|error/i.test(it.type) ? ['bug', 'B'] : isStory(it) ? ['story', 'H'] : /tarea|task/i.test(it.type) ? ['task', 'T'] : ['other', '•'];
const blSecOf = (it) => it.sprint && ['active', 'future'].includes(it.sprint.state) ? String(it.sprint.id) : 'backlog';
const blPts = (v) => v == null ? '' : String(Math.round(v * 10) / 10);
function renderP3() {
  const all = mwParents(), q = norm(mw.query), f = (mw.bl ||= { epic: '', cat: '', shut: {} });
  const eks = [...new Set(all.map(p => p.parent || ''))].sort((x, y) => epicName(x).localeCompare(epicName(y)));
  if (f.epic && !eks.includes(f.epic)) f.epic = '';
  const filtered = !!(q || f.epic || f.cat);
  $('p3-chips').innerHTML = `<input class="bl-q" type="search" placeholder="Buscar en el backlog" value="${esc(mw.query)}"
      oninput="mw.query = this.value; $('gsearch').value = this.value; renderP3(); this.focus(); this.setSelectionRange(this.value.length, this.value.length)">
    <select onchange="mw.bl.epic = this.value; renderP3()" aria-label="Épica"><option value="">Todas las épicas</option>
      ${eks.map(k => `<option value="${k}" ${f.epic === k ? 'selected' : ''}>${esc(epicName(k))}</option>`).join('')}</select>
    <div class="seg">${[['', 'Todos'], ...CATS].map(([c, l]) => `<button class="${f.cat === c ? 'on' : ''}" onclick="mw.bl.cat = '${c}'; renderP3()">${l}</button>`).join('')}</div>
    ${filtered ? `<button class="ghost" onclick="mw.query = ''; $('gsearch').value = ''; mw.bl.epic = ''; mw.bl.cat = ''; renderP3()">Borrar filtros</button>` : ''}`;
  const hit = (x) => (!q || norm(x.key + ' ' + x.summary).includes(q) || mwSubsOf(x.key).some(s => norm(s.key + ' ' + s.summary).includes(q)))
    && (!f.epic || (x.parent || '') === f.epic) && (!f.cat || x.category === f.cat);
  // Secciones: sprints activos y futuros (los de las tareas y los del proyecto) y al final el backlog
  const secs = [];
  for (const sp of [...sprints().filter(s => s.state === 'active'), ...sprints().filter(s => s.state === 'future')])
    secs.push({ id: String(sp.id), sp });
  for (const it of all) { const id = blSecOf(it); if (id !== 'backlog' && !secs.some(x => x.id === id)) secs.push({ id, sp: { id: it.sprint.id, name: it.sprint.name, state: it.sprint.state, startDate: it.sprint.start, endDate: it.sprint.end } }); }
  secs.push({ id: 'backlog' });
  const order = (a, b) => (isOpen(b) - isOpen(a)) || byDue(a, b);
  mw.bl.pick = new Set([...(mw.bl.pick || [])].filter(k => mw.byKey[k]));
  $('p3-table').innerHTML = blBulkBar() + secs.map(sec => {
    const inSec = all.filter(it => blSecOf(it) === sec.id), rows = inSec.filter(hit).sort(order), shut = f.shut[sec.id];
    const pts = (c) => inSec.filter(i => i.category === c).reduce((n, i) => n + (i.points || 0), 0);
    const title = sec.sp ? esc(sec.sp.name) : 'Backlog';
    const dates = sec.sp?.startDate ? `${shortDate(sec.sp.startDate.slice(0, 10))} – ${shortDate((sec.sp.endDate || '').slice(0, 10))}` : '';
    const count = `${rows.length === inSec.length ? `${inSec.length}` : `${rows.length} de ${inSec.length}`} ${inSec.length === 1 ? 'elemento' : 'elementos'}${rows.length !== inSec.length ? ' visibles' : ''}`;
    return `<section class="bl-sec" data-sec="${sec.id}" ondragover="blDragOver(event)" ondragleave="if (!this.contains(event.relatedTarget)) this.classList.remove('over')" ondrop="blDrop(event, '${sec.id}')">
      <div class="bl-h">${(() => { const ks = rows.filter(canEdit).map(r => r.key), on = ks.length && ks.every(k => mw.bl.pick?.has(k));
          return ks.length ? `<input type="checkbox" class="ck-all" ${on ? 'checked' : ''} title="Seleccionar las ${ks.length} visibles de esta caja"
            onchange="blPick(${esc(JSON.stringify(ks))}, this.checked)">` : ''; })()}<button class="tg" onclick="mw.bl.shut['${sec.id}'] = ${!shut}; renderP3()" aria-expanded="${!shut}">${shut ? '▸' : '▾'}</button>
        <h3>${title}</h3><span class="sub">${dates ? dates + ' · ' : ''}${count}${sec.sp?.state === 'future' ? ' · futuro' : ''}</span>
        <span class="pts" title="Puntos por estado: por hacer, en curso y finalizados">${CATS.map(([c, l]) => `<span class="s-${c}" style="background:var(--${c === 'new' ? 'todo' : c === 'indeterminate' ? 'prog' : 'done'}-bg);color:var(--${c === 'new' ? 'todo' : c === 'indeterminate' ? 'prog' : 'done'})" title="${l}">${blPts(pts(c)) || 0}</span>`).join('')}</span></div>
      ${sec.sp?.goal ? `<div class="bl-goal">${esc(sec.sp.goal)}</div>` : ''}
      ${shut ? '' : rows.length ? rows.map(it => blRow(it, sec)).join('')
        : `<div class="bl-empty">${inSec.length ? 'Nada coincide con los filtros.' : sec.sp ? 'No tiene nada de esta persona.' : 'El backlog de esta persona está vacío.'}</div>`}
      ${shut ? '' : blFoot(sec)}
    </section>`;
  }).join('') + (!$('mwDone').checked ? `<p class="muted" style="margin-top:-6px">Las finalizadas no se muestran: activa «Cerradas» arriba para verlas tachadas, como en Jira.</p>` : '');
}
function blRow(it, sec, isSub = false, last = false) {
  const [tc, tl] = isSub ? ['sub', 'S'] : blType(it), ed = canEdit(it), late = isLate(it);
  const subs = !isSub && it.progress?.total ? `<small title="Subtareas finalizadas">☰ ${progTxt(it)}</small>` : '';
  const kids = isSub ? [] : mwSubsOf(it.key).sort((a, b) => (isOpen(b) - isOpen(a)) || byDue(a, b)), open = !!mw.bl.open?.[it.key];
  const ex = kids.length ? `<button class="ex" onclick="event.stopPropagation(); (mw.bl.open ||= {})['${it.key}'] = ${!open}; renderP3()"
      aria-expanded="${open}" title="${open ? 'Ocultar' : 'Mostrar'} ${kids.length} subtarea${kids.length > 1 ? 's' : ''}">${open ? '▾' : '▸'}</button>` : '<span></span>';
  const drag = !isSub && ed ? `draggable="true" ondragstart="blDragStart(event, '${it.key}', this)" ondragend="document.querySelectorAll('.bl-row.dragging').forEach(r => r.classList.remove('dragging'))"` : '';
  const picked = mw.bl.pick?.has(it.key);
  const box = `<span class="ck" onclick="event.stopPropagation()">${ed ? `<input type="checkbox" ${picked ? 'checked' : ''}
      onchange="blPick(['${it.key}'], this.checked)" aria-label="Seleccionar ${it.key}">` : ''}</span>`;
  return `<div class="bl-row ${isSub ? `sub ${last ? 'last' : ''}` : ''} ${isOpen(it) ? '' : 'd'} ${mw.selected === it.key ? 'sel' : ''} ${picked ? 'picked' : ''}" id="row-${it.key}" tabindex="0" ${drag}
      onclick="mwOpen('${it.key}')" onkeydown="if (event.key === 'Enter' && event.target === this) mwOpen('${it.key}')">
    ${box}${isSub ? '<span></span>' : ex}<span class="ty ${tc}" title="${esc(it.type)}">${tl}</span>
    <span class="k">${it.key}</span>
    <span class="s" title="${esc(it.summary)}">${esc(cleanTitle(it.summary))}${subs}${it.assignee_id === mw.account ? '' : `<small>de ${esc(it.assignee || 'nadie')}</small>`}</span>
    <span>${isSub ? '' : etag(it)}</span>
    <span onclick="event.stopPropagation()">${pillHtml(it)}</span>
    <span class="dcell" onclick="event.stopPropagation()"><input class="dd ${late ? 'late' : ''}" type="date" value="${it.due_date || ''}" ${ed ? '' : 'disabled'}
      title="${late ? 'Vencida · ' : ''}Fecha de cierre" onchange="blSet('${it.key}', 'due_date', this.value)"></span>
    <span class="pcell" onclick="event.stopPropagation()"><input class="pt" type="number" min="0" step="0.5" value="${blPts(it.points)}" placeholder="–" ${ed ? '' : 'disabled'}
      title="Story points" onchange="blSet('${it.key}', 'points', this.value)"></span>
    <span class="mav" title="${esc(it.assignee || 'Sin asignar')}">${esc(initials(it.assignee))}</span>
    <button class="more" onclick="event.stopPropagation(); blMenu(event, '${it.key}')" title="Más acciones" aria-label="Más acciones de ${it.key}">⋯</button>
  </div>${open ? kids.map((k, i) => blRow(k, sec, true, i === kids.length - 1)).join('') : ''}`;
}
// Edición masiva: casillas en las filas (y en cada caja) + barra para cambiar estado, sprint o cierre de todas a la vez
function blPick(keys, on) {
  const p = (mw.bl.pick ||= new Set());
  for (const k of keys) on ? p.add(k) : p.delete(k);
  renderP3();
}
function blBulkBar() {
  const n = mw.bl.pick?.size || 0;
  if (!n) return '';
  const sel = [...mw.bl.pick].map(k => mw.byKey[k]), movable = sel.filter(i => !i.subtask).length;
  const dests = sprints().filter(s => ['active', 'future'].includes(s.state));
  return `<div class="bl-bulk" role="toolbar" aria-label="Acciones sobre la selección">
    <b>${n} seleccionada${n > 1 ? 's' : ''}</b>
    <select onchange="blBulk('status', this.value)" aria-label="Cambiar estado"><option value="">Estado…</option>
      ${CATS.map(([c, l]) => `<option value="${c}">${l}</option>`).join('')}</select>
    <select onchange="blBulk('sprint', this.value)" ${movable ? '' : 'disabled title="Las subtareas siguen el sprint de su Historia"'} aria-label="Mover"><option value="">Mover a…</option>
      ${dests.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}<option value="backlog">Backlog</option></select>
    <label class="muted">Cierre <input type="date" onchange="blBulk('due_date', this.value)" aria-label="Fecha de cierre"></label>
    <button class="ghost" onclick="mw.bl.pick.clear(); renderP3()">Quitar selección</button>
  </div>`;
}
async function blBulk(field, value) {
  if (!value) return;
  let sel = [...mw.bl.pick].map(k => mw.byKey[k]).filter(Boolean);
  if (field === 'sprint') sel = sel.filter(i => !i.subtask && blSecOf(i) !== value);  // las subtareas van con su Historia
  if (!sel.length) { toast('Ya están todas ahí'); return renderP3(); }
  const label = field === 'status' ? `pasar a «${CATS.find(c => c[0] === value)[1]}»`
    : field === 'sprint' ? `mover ${value === 'backlog' ? 'al backlog' : `al ${sprints().find(s => String(s.id) === value)?.name}`}`
    : `poner cierre el ${fmtDate(value)}`;
  const hist = sel.filter(isStory).length;
  const ok = await ask('Cambiar varias a la vez', `<p style="margin:0">Vas a <b>${label}</b> ${sel.length} incidencia${sel.length > 1 ? 's' : ''}:</p>
    <ul style="margin:0;max-height:12rem;overflow:auto">${sel.map(i => `<li>${i.key} ${esc(cleanTitle(i.summary))}</li>`).join('')}</ul>
    ${hist ? `<p class="warn" style="margin:0">${hist} son Historias espejo del Planner: la sincronización llevará el cambio allá.</p>` : ''}
    ${field === 'status' && value === 'done' ? '<p class="muted" style="margin:0">Las subtareas de las Historias que cierres no se tocan.</p>' : ''}`,
    [{ label: 'Cancelar', value: false }, { label: 'Aplicar', value: true, primary: true }], 'warn');
  if (!ok) return renderP3();
  let done = 0; const errs = [];
  for (const it of sel) {
    toast(`Aplicando… ${done + 1} de ${sel.length}`);
    try {
      const body = field === 'status' ? { category: value, updated: it.updated }
        : { changes: { [field]: field === 'sprint' ? (value === 'backlog' ? null : Number(value)) : value }, updated: it.updated };
      mwPut(await api(`/api/issues/${it.key}${field === 'status' ? '/status' : ''}`, { method: field === 'status' ? 'POST' : 'PATCH', body: JSON.stringify(body) }));
      done++;
    } catch (e) { errs.push(`${it.key}: ${e.status === 409 ? 'cambió en Jira (pulsa ↻)' : e.message}`); }
  }
  mwLog(`${done} de ${sel.length}: ${label}`);
  if (errs.length) toast(`No se pudo con ${errs.length}: ${errs.join(' · ')}`, true);
  else mw.bl.pick.clear();
  mwRender();
}
// Arrastrar una fila a otra caja la pasa a ese sprint o al backlog (sus subtareas la siguen)
function blDragOver(e) {
  e.preventDefault();
  document.querySelectorAll('.bl-sec.over').forEach(x => x !== e.currentTarget && x.classList.remove('over'));
  e.currentTarget.classList.add('over');
}
// Si la fila arrastrada está seleccionada junto con otras, se arrastra toda la selección (las subtareas siguen a su Historia)
const blDragGroup = (key) => mw.bl.pick?.has(key) && mw.bl.pick.size > 1
  ? [...mw.bl.pick].map(k => mw.byKey[k]).filter(i => i && !i.subtask) : [mw.byKey[key]];
function blDragStart(e, key, row) {
  const group = blDragGroup(key);
  e.dataTransfer.setData('text/plain', key); e.dataTransfer.effectAllowed = 'move';
  group.forEach(i => $('row-' + i.key)?.classList.add('dragging'));
  if (group.length > 1) {  // imagen de arrastre: «N incidencias»
    const g = document.createElement('div');
    g.className = 'bl-ghost'; g.textContent = `${group.length} incidencias`;
    document.body.appendChild(g); e.dataTransfer.setDragImage(g, 12, 12); setTimeout(() => g.remove());
  }
}
function blDrop(e, secId) {
  e.preventDefault(); e.currentTarget.classList.remove('over');
  const key = e.dataTransfer.getData('text/plain'), group = blDragGroup(key);
  if (group.length > 1) return blBulk('sprint', secId);
  const it = mw.byKey[key];
  if (it && !it.subtask && blSecOf(it) !== secId) blMove(it.key, secId === 'backlog' ? null : Number(secId));
}
// Pie de cada caja: «+ Crear» abre una fila para crear una Historia o Tarea ahí mismo (como en Jira)
function blFoot(sec) {
  if (mw.bl.creating !== sec.id) return `<div class="bl-foot"><button class="ghost" onclick="mw.bl.creating = '${sec.id}'; renderP3(); $('blNewT')?.focus()">+ Crear</button></div>`;
  const last = mw.bl.lastEpic || '';
  return `<div class="bl-foot"><form class="bl-new" onsubmit="event.preventDefault(); blCreate('${sec.id}')">
    <select id="blNewK" aria-label="Tipo"><option>Historia</option><option>Tarea</option></select>
    <select id="blNewE" aria-label="Épica"><option value="">Sin épica</option>${jiraEpics().map(e => `<option value="${e.key}" ${e.key === last ? 'selected' : ''}>${esc(e.summary)}</option>`).join('')}</select>
    <input id="blNewT" placeholder="¿Qué hay que hacer?" maxlength="240" onkeydown="if (event.key === 'Escape') { mw.bl.creating = null; renderP3(); }">
    <button class="primary" id="blNewB">Crear</button><button type="button" class="ghost" onclick="mw.bl.creating = null; renderP3()">Cancelar</button>
  </form><p class="muted" style="margin:6px 0 0">Se crea en Jira ${sec.sp ? `en el ${esc(sec.sp.name)}` : 'en el backlog'}, asignada a ${esc(users().find(u => u.accountId === mw.account)?.displayName || 'esta persona')},
    con las fechas de Configuración. El título lleva delante el nombre de la épica.</p></div>`;
}
async function blCreate(secId) {
  const summary = $('blNewT').value.trim(), epic = $('blNewE').value;
  if (!summary) return $('blNewT').focus();
  const d = ws?.defaults || {};
  $('blNewB').disabled = true; $('blNewB').innerHTML = '<span class="spinner"></span> Creando…';
  try {
    const it = await api('/api/issues', { method: 'POST', body: JSON.stringify({ summary, kind: $('blNewK').value, epic_key: epic || null,
      sprint_id: secId === 'backlog' ? null : Number(secId), assignee_id: mw.account,
      start_date: d.start_date || autoStart(), due_date: d.due_date || autoDue() }) });
    it.assigned = it.assignee_id === mw.account;
    mw.data.items.push(it); mw.byKey[it.key] = it;
    if (epic && !mw.data.epics[epic]) mw.data.epics[epic] = jiraEpics().find(e => e.key === epic)?.summary || epic;
    mw.bl.lastEpic = epic; mw.bl.creating = secId;
    mwLog(`${it.key} creada`); mwRender(); $('blNewT')?.focus();
  } catch (e) { toast(e.message, true); $('blNewB').disabled = false; $('blNewB').textContent = 'Crear'; }
}
// Cambio en línea de la fecha de cierre o los puntos
async function blSet(key, field, value) {
  const it = mw.byKey[key];
  if (!(await mwConfirmHist(it))) return renderP3();
  try {
    mwPut(await api(`/api/issues/${key}`, { method: 'PATCH', body: JSON.stringify({ changes: { [field]: value }, updated: it.updated }) }));
    mwLog(field === 'points' ? `${key}: ${value || 'sin'} puntos` : `${key}: cierre ${value ? shortDate(value) : 'sin fecha'}`);
  } catch (e) { toast(`${key}: ${e.status === 409 ? 'cambió en Jira; pulsa ↻' : e.message}`, true); }
  mwRender();
}
// Menú ⋯: mover a un sprint activo/futuro o al backlog
function blMenu(e, key) {
  const it = mw.byKey[key], r = e.currentTarget.getBoundingClientRect(), m = $('stMenu'), cur = blSecOf(it);
  const opts = it.subtask ? [] : sprints().filter(s => ['active', 'future'].includes(s.state) && String(s.id) !== cur)
    .map(s => `<button onclick="$('stMenu').hidden = true; blMove('${key}', ${s.id})">Mover a ${esc(s.name)}</button>`);
  if (cur !== 'backlog' && !it.subtask) opts.push(`<button onclick="$('stMenu').hidden = true; blMove('${key}', null)">Mover al backlog</button>`);
  opts.push(`<button onclick="$('stMenu').hidden = true; mwOpen('${key}')">Ver detalle</button>`);
  if (!it.subtask) opts.push(`<button onclick="$('stMenu').hidden = true; mwOpen('${key}'); setTimeout(() => $('mdNewSub')?.focus(), 50)">+ Subtarea</button>`);
  m.innerHTML = opts.join(''); m.hidden = false;
  m.style.left = Math.max(10, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 10)) + 'px';
  m.style.top = (r.bottom + m.offsetHeight + 8 > innerHeight ? r.top - m.offsetHeight - 6 : r.bottom + 6) + 'px';
}
async function blMove(key, sprintId) {
  const it = mw.byKey[key];
  if (!(await mwConfirmHist(it))) return;
  try {
    mwPut(await api(`/api/issues/${key}`, { method: 'PATCH', body: JSON.stringify({ changes: { sprint: sprintId }, updated: it.updated }) }));
    mwLog(`${key} pasó ${sprintId ? `al ${sprints().find(s => s.id === sprintId)?.name || 'sprint'}` : 'al backlog'}`);  // sus subtareas la siguen
  } catch (e) { toast(`${key}: ${e.status === 409 ? 'cambió en Jira; pulsa ↻' : e.message}`, true); }
  mwRender();
}
function mwGlobalSearch(v) {
  mw.query = v;
  if (mw.view !== 'tabla') { mw.filt = 'all'; setView('tabla'); } else renderP3();
}

// ---------- Detalle (panel lateral) ----------
function mwOpen(key, keepScroll = false) {
  const it = mw.byKey[key];
  if (!it) return;
  const scroll = keepScroll ? $('mwDetail').querySelector('.dr-b')?.scrollTop : 0;
  mw.selected = key;
  const dis = canEdit(it) ? '' : 'disabled', subs = isHist(it) ? mwSubsOf(key).sort(byDue) : [], p = it.progress;
  const parent = it.subtask ? mw.byKey[it.parent] : null;
  $('mwDetail').innerHTML = `<div class="dr-h"><div>${etag(it)}<h3>${esc(cleanTitle(it.summary))}</h3>
      <span class="ikey" style="display:flex;gap:6px;align-items:center">${placeTag(it)}<a class="ikey" target="_blank" href="${browse(key)}" title="Abrir en Jira">${key} ↗</a> · ${esc(it.type)}</span>
      ${parent ? `<div class="muted" style="margin-top:4px">Subtarea de <button class="linkbtn" onclick="mwOpen('${parent.key}')">${parent.key} · ${esc(cleanTitle(parent.summary).slice(0, 48))}</button></div>` : ''}</div>
    <button class="x" onclick="mwClose()" aria-label="Cerrar">✕</button></div>
    <div class="dr-b">
      ${dis ? `<div class="dr-note">${ic('lock')} La creó ${esc(it.creator || 'otra persona')}: solo puedes verla.</div>`
        : isStory(it) ? '<div class="dr-note warn">' + ic('warn') + ' Es el espejo de una tarea del Planner: al guardar, el cambio también llega allí.</div>' : ''}
      <label class="dr-label">Título<textarea id="mdTitle" rows="2" ${dis}>${esc(it.summary)}</textarea></label>
      <dl class="fields">
        <dt>Estado</dt><dd><select id="mdStatus" ${dis}>${CATS.map(([c, l]) => `<option value="${c}" ${c === it.category ? 'selected' : ''}>${c === it.category ? esc(it.status) : l}</option>`).join('')}</select></dd>
        <dt>Asignado</dt><dd><select id="mdUser" ${dis}>${mwUserOptions(it)}</select></dd>
        <dt>Inicio</dt><dd><input type="date" id="mdStart" value="${it.start_date || ''}" ${dis}></dd>
        <dt>Cierre</dt><dd style="display:flex;gap:6px"><input type="date" id="mdDue" value="${it.due_date || ''}" ${dis}>${!dis && autoDue() > (it.due_date || '') && isOpen(it)
          ? `<button class="mini" type="button" onclick="$('mdDue').value = autoDue()" title="Poner el último día del mes (${fmtDate(autoDue())}); se guarda con «Guardar cambios»">Fin de mes</button>` : ''}</dd>
        <dt>${it.subtask ? 'Historia' : 'Épica'}</dt><dd><select id="mdParent" ${dis}>${it.subtask ? mwParentOptions(it) : mwEpicOptions(it)}</select></dd>
        <dt>Sprint</dt>${it.subtask || dis
          ? `<dd class="muted" style="font-size:14px">${it.sprint ? esc(it.sprint.name) + (it.sprint.state === 'future' ? ' (futuro)' : '') : 'Backlog'}${it.subtask ? ' · el de su Historia' : ''}</dd>`
          : `<dd><select id="mdSprint">${sprintOptions(it.sprint?.id, 'Backlog', it.sprint?.name)}</select></dd>`}
      </dl>
      <label class="dr-label">Descripción<textarea id="mdDesc" rows="6" ${dis} placeholder="Sin descripción">${esc(it.description)}</textarea></label>
      ${isHist(it) ? `<div class="subs"><h4><span>Subtareas</span><span class="ikey">${p.done} de ${p.total} finalizadas</span></h4>
        ${p.total ? `<div class="bar" style="margin-bottom:6px"><i style="width:${Math.round(100 * p.done / p.total)}%"></i></div>` : ''}
        ${subs.map(s => `<div class="sub-i ${isOpen(s) ? '' : 'd'}"><input type="checkbox" ${isOpen(s) ? '' : 'checked'} ${canEdit(s) ? '' : 'disabled title="La creó otra persona"'}
            onchange="mwToggleSub('${s.key}', this.checked)"><span onclick="mwOpen('${s.key}')">${esc(cleanTitle(s.summary))}
            <span class="ikey" style="display:block">${s.key} · ${shortDate(s.due_date) || 'sin fecha'}</span></span></div>`).join('')}
        ${p.total > subs.length ? `<p class="muted">${p.total - subs.length} subtarea(s) de otras personas no se muestran.</p>` : ''}
        <div class="sub-add"><input id="mdNewSub" placeholder="Nueva subtarea… (Enter para crear)" onkeydown="if (event.key === 'Enter') mwCreateSub('${key}')">
          <button onclick="mwCreateSub('${key}')">Agregar</button></div></div>` : ''}
      <div class="muted">Creada por ${esc(it.creator || '—')}${it.assigned ? '' : ` · asignada a ${esc(it.assignee || 'nadie')}`}</div>
    </div>
    <div class="dr-f"><span id="mdMsg" class="err" style="font-size:13px"></span><span class="spacer"></span>
      <button onclick="mwClose()">${dis ? 'Cerrar' : 'Cancelar'}</button>
      ${dis ? '' : '<button class="primary" id="mdSave" onclick="mwSaveDetail()">Guardar cambios</button>'}</div>`;
  $('mwDetail').classList.add('open'); $('scrim').classList.add('open'); $('mwDetail').setAttribute('aria-hidden', 'false');
  if (scroll) $('mwDetail').querySelector('.dr-b').scrollTop = scroll;
  document.querySelectorAll('.tr.item.sel').forEach(x => x.classList.remove('sel'));
  $('row-' + key)?.classList.add('sel');
}
function mwClose() {
  mw.selected = null;
  $('mwDetail').classList.remove('open'); if (!tkSel) $('scrim').classList.remove('open'); $('mwDetail').setAttribute('aria-hidden', 'true');
  document.querySelectorAll('.tr.item.sel').forEach(x => x.classList.remove('sel'));
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('askDlg').open) { if (!$('stMenu').hidden) $('stMenu').hidden = true; else if (mw.selected) mwClose(); else if (tkSel) tkClose(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('gsearch').focus(); $('gsearch').select(); }
});

function mwUserOptions(it) {
  const list = !it.assignee_id || users().some(u => u.accountId === it.assignee_id) ? users()
    : [{ accountId: it.assignee_id, displayName: it.assignee }, ...users()];
  return '<option value="">— Sin asignar —</option>' + list.map(u =>
    `<option value="${u.accountId}" ${u.accountId === it.assignee_id ? 'selected' : ''}>${esc(u.displayName)}</option>`).join('');
}
// Una subtarea se puede mover a cualquiera de las Historias cargadas (agrupadas por épica)
function mwParentOptions(it) {
  const groups = {};
  for (const p of mwParents()) (groups[p.parent || ''] ||= []).push(p);
  return Object.entries(groups).map(([ek, ps]) => `<optgroup label="${esc(epicName(ek))}">${ps.map(p =>
    `<option value="${p.key}" ${p.key === it.parent ? 'selected' : ''}>${p.key} · ${esc(cleanTitle(p.summary).slice(0, 60))}</option>`).join('')}</optgroup>`).join('');
}
function mwEpicOptions(it) {
  const list = !it.parent || jiraEpics().some(e => e.key === it.parent) ? jiraEpics()
    : [{ key: it.parent, summary: epicName(it.parent) }, ...jiraEpics()];
  return (it.parent ? '' : '<option value="">— Sin épica —</option>') + list.map(e =>
    `<option value="${e.key}" ${e.key === it.parent ? 'selected' : ''}>${esc(e.summary)} (${e.key})</option>`).join('');
}

// ---------- Escritura en Jira ----------
const initials = (name) => (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
let toastTimer;
function toast(text, isErr = false) {
  $('toast').querySelector('span').textContent = text; $('toast').classList.toggle('err', isErr);
  $('toast').querySelector('i').textContent = isErr ? '!' : '✓';
  $('toast').classList.add('show'); clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), isErr ? 5000 : 2600);
}
function mwLog(text) { mw.log.unshift({ text, at: new Date() }); toast(text); }

async function mwConfirmHist(it) {
  if (!isStory(it) || mw.warned) return true;
  const ok = await ask('Cambio en una Historia', `<p style="margin:0"><b>${it.key}</b> ${esc(cleanTitle(it.summary))}</p>
    <p style="margin:0">Es el espejo de una tarea del <b>Planner</b>${it.mine ? '' : ` y la creó ${esc(it.creator || 'otra persona')}`}.
      El cambio se guarda en Jira y la sincronización lo lleva al Planner.</p>
    <label style="display:flex;gap:6px;align-items:center;font-weight:400"><input type="checkbox" id="askNoMore" style="width:auto">
      No volver a avisar hasta recargar la página</label>`,
    [{ label: 'Cancelar', value: false }, { label: 'Guardar cambio', value: true, primary: true }], 'warn');
  if (ok && $('askNoMore')?.checked) mw.warned = true;
  return !!ok;
}
// Actualiza la incidencia en memoria y el avance de su Historia (y el de la anterior si se movió)
function mwPut(r) {
  const it = mw.byKey[r.key];
  if (!it) return;
  const wasDone = it.category === 'done', oldParent = it.parent;
  Object.assign(it, r, { assigned: r.assignee_id === mw.account });
  if (!it.subtask) return;
  const nowDone = it.category === 'done', op = mw.byKey[oldParent]?.progress, np = mw.byKey[it.parent]?.progress;
  if (oldParent !== it.parent) {
    if (op) { op.total--; op.done -= wasDone; }
    if (np) { np.total++; np.done += nowDone; }
  } else if (np && wasDone !== nowDone) np.done += nowDone ? 1 : -1;
}

// Menú de estado al pulsar la píldora
function mwStMenu(e, key) {
  e.stopPropagation();
  const it = mw.byKey[key], r = e.currentTarget.getBoundingClientRect(), m = $('stMenu');
  m.innerHTML = CATS.filter(([c]) => c !== it.category).map(([c, l]) =>
    `<button onclick="$('stMenu').hidden = true; mwSetStatus('${key}', '${c}')"><span class="pill s-${c}">${l}</span></button>`).join('');
  m.hidden = false;
  m.style.left = Math.min(r.left, innerWidth - m.offsetWidth - 10) + 'px';
  m.style.top = (r.bottom + m.offsetHeight + 8 > innerHeight ? r.top - m.offsetHeight - 6 : r.bottom + 6) + 'px';
}
document.addEventListener('click', (e) => { if (!$('stMenu').hidden && !e.target.closest('#stMenu')) $('stMenu').hidden = true; });

// Cambia el estado; al cerrar una Historia con subtareas abiertas pregunta si cerrar también las del usuario
async function mwSetStatus(key, cat, confirmed = false) {
  const it = mw.byKey[key];
  if (!confirmed && !(await mwConfirmHist(it))) return false;
  let subs = [];
  if (isHist(it) && cat === 'done') {
    const open = mwSubsOf(key).filter(isOpen), others = it.progress.total - it.progress.done - open.length;
    if (open.length || others > 0) {
      const v = await ask('Cerrar Historia', `<p style="margin:0"><b>${key}</b> ${esc(cleanTitle(it.summary))}</p>
        ${open.length ? `<p style="margin:0">Tiene ${open.length} subtarea(s) abierta(s) de esta persona:</p>
          <ul style="margin:0">${open.map(s => `<li>${s.key} ${esc(cleanTitle(s.summary))}${s.mine ? '' : ' ' + ic('lock')}</li>`).join('')}</ul>` : ''}
        ${others > 0 ? `<p class="warn" style="margin:0">Además hay ${others} subtarea(s) abierta(s) de otras personas; esas no se tocan.</p>` : ''}`,
        [{ label: 'Cancelar', value: null }, { label: 'Cerrar solo la Historia', value: 'one' },
         ...(open.some(s => s.mine) ? [{ label: 'Cerrar también mis subtareas', value: 'all', primary: true }] : [])]);
      if (!v) return false;
      if (v === 'all') subs = open.filter(s => s.mine);
    }
  }
  for (const k of [...subs.map(s => s.key), key]) {
    try {
      mwPut(await api(`/api/issues/${k}/status`, { method: 'POST',
        body: JSON.stringify({ category: k === key ? cat : 'done', updated: mw.byKey[k].updated }) }));
    } catch (e) {
      toast(`${k}: ${e.status === 409 ? 'cambió en Jira desde que la cargaste; pulsa ↻ y vuelve a intentarlo' : e.message}`, true);
      mwRender(); return false;
    }
  }
  mwLog(`${key} pasó a ${mw.byKey[key].status}${subs.length ? ` (y ${subs.length} subtarea${subs.length > 1 ? 's' : ''})` : ''}`);
  mwRender();
  return true;
}
// "Mover al…": al fin del sprint activo si aún no pasó; si no, 5 días hábiles desde hoy
function mwPostponeDate() {
  const sp = activeSprint(), t = autoStart();
  return sp && sp.endDate > t ? sp.endDate : addWorkdays(t, 5);
}
async function mwPostpone(key, to = mwPostponeDate()) {
  const it = mw.byKey[key];
  if (!(await mwConfirmHist(it))) return;
  try {
    mwPut(await api(`/api/issues/${key}`, { method: 'PATCH', body: JSON.stringify({ changes: { due_date: to }, updated: it.updated }) }));
    mwLog(`${key} movida al ${shortDate(to)}`);
  } catch (e) { toast(`${key}: ${e.status === 409 ? 'cambió en Jira; pulsa ↻' : e.message}`, true); }
  mwRender();
}
// Pasa una Historia (con sus subtareas) al sprint activo
async function mwToSprint(key) {
  const it = mw.byKey[key], sp = activeSprint();
  if (!sp || !(await mwConfirmHist(it))) return;
  try {
    mwPut(await api(`/api/issues/${key}`, { method: 'PATCH', body: JSON.stringify({ changes: { sprint: sp.id }, updated: it.updated }) }));
    mwLog(`${key} pasó al ${sp.name}`); mwRender();  // sus subtareas van en el sprint de la Historia
  } catch (e) { toast(`${key}: ${e.status === 409 ? 'cambió en Jira; pulsa ↻' : e.message}`, true); mwRender(); }
}
async function mwToggleSub(key, checked) {
  if (!(await mwSetStatus(key, checked ? 'done' : 'new', true))) mwRender();
}

async function mwSaveDetail(force = false) {
  const key = mw.selected, it = mw.byKey[key], val = (id) => $(id).value, or = (v) => v || null;
  const changes = {}, title = val('mdTitle').replace(/\s*\n\s*/g, ' ').trim();
  if (!title) return $('mdMsg').textContent = 'El título no puede quedar vacío';
  if (title !== it.summary) changes.summary = title;
  if (val('mdDesc') !== it.description) changes.description = val('mdDesc');
  if (or(val('mdUser')) !== it.assignee_id) changes.assignee_id = or(val('mdUser'));
  if (or(val('mdStart')) !== it.start_date) changes.start_date = or(val('mdStart'));
  if (or(val('mdDue')) !== it.due_date) changes.due_date = or(val('mdDue'));
  if (or(val('mdParent')) !== it.parent) changes.parent = or(val('mdParent'));
  if ($('mdSprint') && (Number(val('mdSprint')) || null) !== (it.sprint?.id ?? null)) changes.sprint = Number(val('mdSprint')) || null;
  const cat = val('mdStatus'), hasFields = Object.keys(changes).length > 0;
  if (!hasFields && cat === it.category) return mwClose();
  if (!force && !(await mwConfirmHist(it))) return;
  $('mdSave').disabled = true; $('mdSave').innerHTML = '<span class="spinner"></span> Guardando…'; $('mdMsg').textContent = '';
  try {
    if (hasFields) {
      mwPut(await api(`/api/issues/${key}`, { method: 'PATCH', body: JSON.stringify({ changes, updated: it.updated, force }) }));
      mwLog(`${key} actualizada`);
    }
    if (cat !== it.category && !(await mwSetStatus(key, cat, true))) return;
    mwClose(); mwRender();
  } catch (e) {
    if (e.status === 409) {
      const cur = e.data.current;
      const v = await ask('Cambió en Jira', `<p style="margin:0">Alguien modificó <b>${key}</b> en Jira desde que la cargaste.</p>
        <p class="muted" style="margin:0">En Jira ahora: «${esc(cur.summary)}» · ${esc(cur.status)} · cierre ${fmtDate(cur.due_date) || '—'}
          · ${esc(cur.assignee || 'sin asignar')}</p>`,
        [{ label: 'Guardar mis cambios igualmente', value: 'mine' }, { label: 'Ver la versión de Jira', value: 'jira', primary: true }]);
      if (v === 'mine') return mwSaveDetail(true);
      mwPut(cur); mwRender(); return mwOpen(key);
    }
    $('mdMsg').textContent = e.message;
  } finally {
    if ($('mdSave')) { $('mdSave').disabled = false; $('mdSave').textContent = 'Guardar cambios'; }
  }
}

async function mwCreateSub(pk) {
  const input = $('mdNewSub'), title = input.value.trim();
  if (!title) return;
  const p = mw.byKey[pk], t = autoStart();
  input.disabled = true;
  try {
    const r = await api(`/api/issues/${pk}/subtasks`, { method: 'POST', body: JSON.stringify({
      summary: title, assignee_id: mw.account, start_date: t, due_date: p.due_date && p.due_date >= t ? p.due_date : t }) });
    r.assigned = r.assignee_id === mw.account;
    mw.data.items.push(r); mw.byKey[r.key] = r; p.progress.total++;
    mwLog(`Subtarea ${r.key} creada en ${pk}`);
    mwRender(); $('mdNewSub')?.focus();
  } catch (e) { $('mdMsg').textContent = e.message; input.disabled = false; }
}

// El avatar vuelve a las tareas propias (por si se estaba mirando a otra persona)
function mwShowMine() {
  if (cfg?.jira && $('mwUser').value !== cfg.jira.me_id) { $('mwUser').value = cfg.jira.me_id; mwLoad(); }
  if (!MINE_VIEWS.includes(mw.view) || $('mineView').hidden) setView('bandeja');
}
function toggleTheme() {
  const r = document.documentElement;
  const dark = r.dataset.theme ? r.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  r.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('theme', r.dataset.theme); } catch {}
  toast(dark ? 'Modo claro activado' : 'Modo oscuro activado');
  if (!$('sprintView').hidden) renderSprintChart();
}
