// Vista Avance del sprint: informes de trabajo completado y desempeño histórico individual.
// ---------- Avance del sprint ----------
let spData = null, spBurn = null, spMine = {}, spPrev = false;
const parseDay = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd); };
const isWeekend = (dt) => dt.getDay() === 0 || dt.getDay() === 6;
const WD = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

const VIEW_TITLES = { bandeja: 'Bandeja', tablero: 'Tablero', tabla: 'Tabla', tasks: 'Desglose con IA', sprint: 'Avance del sprint', bugs: 'Reporte de errores' };
const VIEW_HASH = { bandeja: '#bandeja', tablero: '#tablero', tabla: '#tabla', tasks: '#tareas', sprint: '#sprint', bugs: '#errores' };
function setView(v) {
  if (!VIEW_TITLES[v]) v = 'bandeja';
  const mine = MINE_VIEWS.includes(v);
  $('tasksView').hidden = v !== 'tasks'; $('sprintView').hidden = v !== 'sprint'; $('bugsView').hidden = v !== 'bugs'; $('mineView').hidden = !mine;
  for (const k of MINE_VIEWS) $('v-' + k).hidden = k !== v;
  for (const k of Object.keys(VIEW_TITLES)) $('nav-' + k).classList.toggle('on', k === v);
  $('tbMine').hidden = !mine; $('kbar').hidden = !mine; $('tbTasks').hidden = v !== 'tasks'; $('tbAI').hidden = v !== 'tasks' && v !== 'bugs';
  if (v === 'bugs') bgShow();
  $('crumbs').innerHTML = `Tareas <span>/</span> ${VIEW_TITLES[v]}`;
  try { localStorage.setItem('view', v); } catch {}
  window.scrollTo(0, 0);
  if (location.hash !== VIEW_HASH[v]) history.replaceState(null, '', VIEW_HASH[v]);
  if (!mine) { mwClose(); $('mwDrawer').classList.remove('open'); }
  if (v !== 'tasks') tkClose();
  if (mine) { mw.view = v; mwInitUsers(); if (!mw.data && !mw.loading) mwLoad(); else mwRender(); }
  if (v === 'sprint') {
    const cur = Number($('spSprint').value);
    $('spSprint').innerHTML = sprints().map(s => `<option value="${s.id}">${esc(s.name)}${s.state === 'active' ? ' (activo)' : ''}</option>`).join('');
    if (sprints().some(s => s.id === cur)) $('spSprint').value = cur;
    else if (ws.defaults.sprint_id && sprints().some(s => s.id === ws.defaults.sprint_id)) $('spSprint').value = ws.defaults.sprint_id;
    if (!spData || spData.sprint.id !== Number($('spSprint').value)) loadSprintChart(); else renderSprintChart();
  }
}

async function loadSprintChart() {
  if (!cfg?.jira) return $('spBody').innerHTML = '<div class="empty">Conecta Jira para ver el avance del sprint.</div>';
  const id = Number($('spSprint').value);
  if (!id) return $('spBody').innerHTML = '<div class="empty">El proyecto no tiene sprints activos o futuros.</div>';
  $('spBody').innerHTML = '<div class="empty"><span class="spinner"></span> Leyendo el sprint de Jira…</div>';
  try { [spData, spBurn] = await Promise.all([api(`/api/sprint/${id}/issues`), api(`/api/sprint/${id}/burnup`).catch(e => ({ error: e.message }))]); }
  catch (e) { spData = null; return $('spBody').innerHTML = `<div class="note err">${esc(e.message)}</div>`; }
  spMine = {};
  const me = cfg.jira?.me, names = [...new Set(spData.issues.map(i => i.assignee).concat(me ? [me] : []).filter(Boolean))].sort();
  const v = $('spUser').dataset.init ? $('spUser').value : (me || ''); $('spUser').dataset.init = 1;
  $('spUser').innerHTML = '<option value="">Todo el equipo</option><option value="__none">Sin responsable</option>' + names.map(n => `<option value="${esc(n)}">${esc(n)}${n === me ? ' (yo)' : ''}</option>`).join('');
  $('spUser').value = [...$('spUser').options].some(o => o.value === v) ? v : '';
  renderSprintChart();
}

// Días hábiles del sprint; lo creado en fin de semana cuenta el lunes siguiente
function sprintDays(sprint, issues, includePrev) {
  const today = parseDay(autoStart()), last = sprint.completeDate ? parseDay(sprint.completeDate) : today;
  // Hasta el fin previsto; si el sprint sigue abierto (o se cerró) después, hasta hoy / el cierre
  const start = parseDay(sprint.startDate), planned = parseDay(sprint.endDate || sprint.startDate), end = last > planned ? last : planned;
  const days = [];
  for (let d = new Date(start); d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    if (!isWeekend(d)) days.push({ date: iso(d), dt: new Date(d), items: [], future: d > last, weekBreak: days.length > 0 && d.getDay() === 1 });
  }
  const prev = [];
  for (const i of issues) {
    if (!i.created) continue;
    if (i.created < sprint.startDate) { prev.push(i); continue; }
    const target = days.find(d => d.date >= i.created) || days[days.length - 1];
    target?.items.push(i);
  }
  let total = includePrev ? prev.length : 0;
  for (const d of days) { total += d.items.length; d.total = d.future ? null : total; }
  return { days, prev };
}

const num = (v) => (Math.round(v * 10) / 10).toString().replace('.', ',');

// Bloque del informe de trabajo completado (grupal o personal): título, fecha, leyenda, gráfica y tabla
function burnSection(id, title, sub, whose, top = false) {
  return `<h3 class="chart-title" style="font-size:14px;margin-top:${top ? 26 : 0}px">${title} <span class="muted" style="font-weight:400">· ${sub}, sin fines de semana</span></h3>
    <p id="${id}Info" style="margin:4px 0 12px"></p>
    <div class="burn-legend">
      <div><i style="background:var(--done-line)"></i><p><strong>Trabajo completado</strong><span>Puntos de ${whose} ya cerradas en este sprint</span></p></div>
      <div><i style="background:var(--guide-line)"></i><p><strong>Directriz</strong><span>Tasa de evolución ideal</span></p></div>
      <div><i style="background:var(--scope-line)"></i><p><strong>Alcance del trabajo</strong><span>Puntos de ${whose} creadas en este sprint</span></p></div>
    </div>
    <div class="chart" id="${id}"></div>
    <details style="margin-top:6px"><summary class="muted" style="cursor:pointer" id="${id}Sum">Tabla de actividad</summary><div id="${id}Table" class="table-wrap"></div></details>`;
}

// Informe personal: se pide a Jira por persona y se guarda mientras no se cambie de sprint
async function drawMine(fu) {
  const box = $('spMine');
  if (!fu) { $('spMineInfo').innerHTML = ''; box.innerHTML = '<div class="empty">Elige una persona arriba para ver su informe.</div>'; return; }
  const sid = spData.sprint.id;
  if (!(fu in spMine)) {
    box.innerHTML = '<div class="empty"><span class="spinner"></span> Leyendo tus tareas de Jira…</div>';
    spMine[fu] = await api(`/api/sprint/${sid}/burnup?assignee=${encodeURIComponent(fu)}`).catch(e => ({ error: e.message }));
    if (spData.sprint.id !== sid || $('spUser').value !== fu) return;
  }
  drawBurnup(spMine[fu], 'spMine');
}

function renderSprintChart() {
  if (!spData) return;
  const { sprint } = spData, fu = $('spUser').value;
  $('spRange').textContent = sprint.startDate ? `${fmtDate(sprint.startDate)} → ${fmtDate(sprint.endDate)} · sin fines de semana` : '';
  $('spHeroName').textContent = sprint.name;
  $('spHeroDates').textContent = sprint.startDate ? `${fmtLargo(parseDay(sprint.startDate))} → ${fmtLargo(parseDay(sprint.endDate))}` : 'Sin fechas';
  $('spK-days').textContent = sprint.endDate ? workdaysBetween(autoStart(), sprint.endDate) : '—';
  $('spK-tasks').textContent = spData.issues.filter(i => !fu || (fu === '__none' ? !i.assignee : i.assignee === fu)).length;
  if (!sprint.startDate) return $('spBody').innerHTML = '<div class="empty">Este sprint aún no ha empezado.</div>';
  const issues = spData.issues.filter(i => !fu || (fu === '__none' ? !i.assignee : i.assignee === fu));
  const { days, prev } = sprintDays(sprint, issues, spPrev);
  const past = days.filter(d => !d.future), inSprint = past.reduce((a, d) => a + d.items.length, 0);
  const total = past.length ? past[past.length - 1].total : 0;
  const best = past.reduce((b, d) => d.items.length > (b?.items.length ?? -1) ? d : b, null);
  $('spBody').innerHTML = `
    <section class="box sp-box">${burnSection('spBurn', 'Informe de trabajo completado', 'todo el sprint', 'las tareas')}</section>
    <section class="box sp-box">${fu === cfg.jira?.me ? burnSection('spMine', 'Mi trabajo completado', 'solo mis tareas asignadas', 'mis tareas')
      : burnSection('spMine', 'Trabajo completado personal', fu ? (fu === '__none' ? 'tareas sin responsable' : `solo las tareas de ${esc(fu)}`) : 'elige una persona', 'sus tareas')}</section>
    <section class="box sp-box">

    <h3 class="chart-title" style="font-size:15px;margin-top:0;display:flex;gap:12px;align-items:center;flex-wrap:wrap">Tareas subidas${fu ? ` <span class="muted" style="font-weight:400">· ${fu === '__none' ? 'sin responsable' : esc(fu)}</span>` : ''}
      <label class="muted" style="font-weight:400" title="Tareas creadas antes del inicio del sprint y movidas a él"><input type="checkbox" style="width:auto" ${spPrev ? 'checked' : ''} onchange="spPrev = this.checked; renderSprintChart()"> Incluir las creadas antes del sprint</label></h3>
    <div class="tiles">
      <div class="tile"><div class="v">${total}</div><div class="l">tareas ${spPrev ? 'en el sprint' : 'subidas durante el sprint'}</div></div>
      <div class="tile"><div class="v">${past.length} / ${days.length}</div><div class="l">días hábiles transcurridos</div></div>
      <div class="tile"><div class="v">${past.length ? num(inSprint / past.length) : '0'}</div><div class="l">tareas por día hábil</div></div>
      <div class="tile"><div class="v">${prev.length}</div><div class="l">creadas antes del sprint ${spPrev ? '(incluidas)' : '(no incluidas)'}</div></div>
    </div>
    <div class="sp-two"><div><div class="chart-title">Acumulado de tareas</div>
    <div class="chart" id="spLine"></div></div>
    <div><div class="chart-title">Tareas subidas por día${best?.items.length ? ` <span class="muted">· máximo ${best.items.length} el ${WD[best.dt.getDay()]} ${fmtDate(best.date)}</span>` : ''}</div>
    <div class="chart" id="spBars"></div></div></div>
    <p class="muted" style="margin:10px 0 0">Solo días de lunes a viernes; la línea discontinua vertical marca el corte del fin de semana. Lo que pasa en sábado o domingo cuenta el lunes siguiente.
      El informe de trabajo completado usa los mismos datos que Jira; solo se quitan del eje los sábados y domingos.</p>
    <details style="margin-top:10px"><summary class="muted" style="cursor:pointer">Ver tabla por día</summary>
      <table class="day-table"><tr><th>Día</th><th>Tareas subidas</th><th>Acumulado</th></tr>
      ${past.map(d => `<tr><td>${WD[d.dt.getDay()]} ${fmtDate(d.date)}</td><td>${d.items.length}</td><td>${d.total}</td></tr>`).join('')}</table>
    </details></section>`;
  drawBurnup(spBurn, 'spBurn');
  drawMine(fu);
  drawSprintChart('spLine', days, 'line', spPrev ? prev.length : 0);
  drawSprintChart('spBars', days, 'bars');
}

// Marco común: columnas por día hábil (hueco en cada fin de semana), cuadrícula, ejes y zona "por venir"
function chartFrame(box, days, H, max) {
  const W = Math.max(box.clientWidth, 300), m = { t: 12, r: 16, b: 34, l: 36 }, gap = 14;
  const breaks = days.filter(d => d.weekBreak).length;
  const colW = (W - m.l - m.r - breaks * gap) / days.length;
  let off = 0; const xs = days.map((d, i) => { if (d.weekBreak) off += gap; return m.l + off + i * colW + colW / 2; });
  max = Math.max(1, max);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find(s => max / s <= 5) || Math.ceil(max / 5);
  const top = Math.ceil(max / step) * step, y = (v) => m.t + (H - m.t - m.b) * (1 - v / top), y0 = y(0);
  let g = '';
  const firstFuture = days.findIndex(d => d.future);
  if (firstFuture >= 0) {
    const fx = xs[firstFuture] - colW / 2;
    g += `<rect x="${fx}" y="${m.t}" width="${W - m.r - fx}" height="${y0 - m.t}" fill="var(--row)"/><text x="${(fx + W - m.r) / 2}" y="${m.t + 14}" text-anchor="middle">por venir</text>`;
  }
  for (let v = 0; v <= top; v += step)
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)" stroke-width="1"/><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  const every = Math.ceil(days.length / Math.max(1, Math.floor((W - m.l - m.r) / 46)));
  days.forEach((d, i) => {
    if (d.weekBreak) { const bx = xs[i] - colW / 2 - gap / 2; g += `<line x1="${bx}" x2="${bx}" y1="${m.t}" y2="${y0}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="3 3" opacity=".6"><title>Fin de semana</title></line>`; }
    if (i % every === 0 || i === days.length - 1)
      g += `<text x="${xs[i]}" y="${H - m.b + 15}" text-anchor="middle">${WD[d.dt.getDay()]}</text><text x="${xs[i]}" y="${H - m.b + 28}" text-anchor="middle">${d.date.slice(8)}/${d.date.slice(5, 7)}</text>`;
  });
  g += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${y0}" stroke="var(--muted)" stroke-width="1" visibility="hidden"/>`;
  return { W, H, m, gap, colW, xs, y, y0, top, g };
}

// Capa de hover: una franja por día, cruz vertical y tooltip con tipHtml(i)
function chartHover(box, days, f, label, tipHtml) {
  const { xs, colW, gap, m, y0, W, H } = f;
  let hit = '';
  days.forEach((d, i) => { hit += `<rect x="${xs[i] - colW / 2 - (d.weekBreak ? gap / 2 : 0)}" y="${m.t}" width="${colW + (d.weekBreak ? gap / 2 : 0) + (days[i + 1]?.weekBreak ? gap / 2 : 0)}" height="${y0 - m.t}" fill="transparent" data-i="${i}"/>`; });
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${label}">${f.g}${hit}</svg><div class="tip" hidden></div>`;
  const tip = box.querySelector('.tip'), cross = box.querySelector('.cross');
  box.querySelectorAll('rect[data-i]').forEach(r => {
    const i = +r.dataset.i, d = days[i];
    r.onmouseenter = () => {
      tip.innerHTML = `<div style="font-weight:600">${WD[d.dt.getDay()]} ${fmtDate(d.date)}</div>` + (d.future ? '<div class="muted">Aún no ha llegado</div>' : tipHtml(i));
      tip.hidden = false; cross.setAttribute('x1', xs[i]); cross.setAttribute('x2', xs[i]); cross.setAttribute('visibility', 'visible');
      const left = xs[i] / W * box.clientWidth;
      tip.style.top = '8px'; tip.style.left = (left > box.clientWidth / 2 ? left - tip.offsetWidth - 12 : left + 12) + 'px';
    };
    r.onmouseleave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
  });
}

const issueList = (items) => items.slice(0, 8).map(i => `<div>${esc(i.key)}${i.points != null ? ` (${num(i.points)})` : ''} · ${esc(i.summary.length > 44 ? i.summary.slice(0, 44) + '…' : i.summary)}</div>`).join('') + (items.length > 8 ? `<div class="muted">y ${items.length - 8} más…</div>` : '');

function drawSprintChart(boxId, days, kind, base = 0) {
  const box = $(boxId);
  const vals = days.map(d => kind === 'line' ? d.total : (d.future ? null : d.items.length));
  const f = chartFrame(box, days, kind === 'line' ? 240 : 150, Math.max(...vals.filter(v => v != null)));
  const { xs, y, y0, colW } = f;
  const past = days.map((d, i) => ({ d, i })).filter(({ d }) => !d.future);
  if (kind === 'line' && past.length) {
    const x0 = xs[past[0].i] - colW / 2;
    const path = `M${x0},${y(base)} L${past.map(({ i }) => `${xs[i]},${y(vals[i])}`).join(' L')}`;
    f.g += `<path d="${path} L${xs[past[past.length - 1].i]},${y0} L${x0},${y0} Z" fill="var(--accent)" opacity=".12"/>`;
    f.g += `<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>`;
    past.forEach(({ i }) => { f.g += `<circle cx="${xs[i]}" cy="${y(vals[i])}" r="4" fill="var(--accent)" stroke="var(--panel)" stroke-width="2"/>`; });
    const li = past[past.length - 1].i;
    f.g += `<text x="${xs[li]}" y="${y(vals[li]) - 10}" text-anchor="middle" style="fill:var(--text);font-weight:600">${vals[li]}</text>`;
  }
  if (kind === 'bars') {
    const bw = Math.min(36, colW - 4);
    past.forEach(({ i }) => {
      const v = vals[i]; if (!v) return;
      const h = y0 - y(v), r = Math.min(4, bw / 2, h);
      f.g += `<path d="M${xs[i] - bw / 2},${y0} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} Z" fill="var(--accent)"/>`;
      if (bw >= 18) f.g += `<text x="${xs[i]}" y="${y(v) - 4}" text-anchor="middle" style="fill:var(--text)">${v}</text>`;
    });
  }
  chartHover(box, days, f, kind === 'line' ? 'Acumulado de tareas por día hábil' : 'Tareas subidas por día hábil', (i) => {
    const d = days[i], keys = issueList(d.items);
    return `<div>Subidas ese día: <b>${d.items.length}</b></div><div>Acumulado: <b>${d.total}</b></div>${keys ? `<div class="muted" style="margin-top:4px">${keys}</div>` : ''}`;
  });
}

// Informe de trabajo completado (como Jira): alcance (rojo) y cerrados (verde) en escalón, directriz de 0 al
// alcance actual. El eje es tiempo laborable: los sábados y domingos (hora local) se quitan.
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
const MESL = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fmtLargo = (d) => `${d.getDate()} de ${MESL[d.getMonth()]} de ${d.getFullYear()}`;
const fmtHora = (t) => { const d = new Date(t); return `${WD[d.getDay()]} ${d.getDate()} ${MES[d.getMonth()]} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

function drawBurnup(b, id) {
  const box = $(id);
  if (!b || b.error) { box.innerHTML = `<div class="note err">No se pudo leer el informe de Jira${b?.error ? ': ' + esc(b.error) : ''}</div>`; return; }
  // Tramos laborables (lunes a viernes, hora local) y funciones tiempo real ↔ tiempo laborable
  const work = [], off = [];
  for (let d = new Date(new Date(b.start).setHours(0, 0, 0, 0)); d.getTime() < b.end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const a = Math.max(d.getTime(), b.start), z = Math.min(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(), b.end);
    if (!isWeekend(d)) work.push({ start: a, end: z, day: new Date(d) });
    else if (off.length && off[off.length - 1].end === a) off[off.length - 1].end = z; else off.push({ start: a, end: z });
  }
  const wt = (t) => work.reduce((s, r) => s + Math.max(0, Math.min(t, r.end) - r.start), 0);
  const total = Math.max(1, wt(b.end));
  const unwt = (w) => { for (const r of work) { if (w <= r.end - r.start) return r.start + w; w -= r.end - r.start; } return b.end; };

  const evs = b.events, started = b.now > b.start, hoy = Math.min(b.now, b.end);
  const planned = b.planned_end ?? b.end, late = b.end > planned, plannedTotal = Math.max(1, wt(planned));
  const scopeNow = evs.length ? evs[evs.length - 1].scope : b.start_scope, closedNow = evs.length ? evs[evs.length - 1].closed : 0;
  const valAt = (t, k, ini) => { let v = ini; for (const e of evs) { if (e.t <= t) v = e[k]; else break; } return v; };
  const guideAt = (t) => scopeNow * Math.min(1, wt(t) / plannedTotal);
  if (id === 'spBurn') {  // el encabezado resume el informe del equipo
    $('spK-pct').textContent = scopeNow ? Math.round(100 * closedNow / scopeNow) + '%' : '0%';
    $('spK-pts').textContent = `${num(closedNow)}/${num(scopeNow)}`;
    $('spHeroSub').textContent = closedNow >= guideAt(hoy) ? 'Vais por delante de la directriz.' : `Vais ${num(guideAt(hoy) - closedNow)} puntos por detrás de la directriz.`;
  }
  $(id + 'Info').innerHTML = `<b>Fecha</b> - ${fmtLargo(new Date(b.start))} - ${fmtLargo(new Date(planned))}${late ? ` <span class="warn">(fin previsto superado: ${b.finished ? `cerrado el ${fmtLargo(new Date(b.now))}` : 'el sprint sigue abierto'})</span>` : ''} · <span class="muted">${esc(b.field)}</span> ·
    cerrados <b>${num(closedNow)}</b> de <b>${num(scopeNow)}</b> · directriz ahora <b>${num(guideAt(hoy))}</b>
    <span class="muted">(${closedNow >= guideAt(hoy) ? (id === 'spMine' ? 'vas adelantado' : 'vais adelantados') : (id === 'spMine' ? 'vas atrasado' : 'vais atrasados')})</span>`;

  const W = Math.max(box.clientWidth, 320), H = 380, m = { l: 56, r: 16, t: 22, b: 48 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const x = (t) => m.l + pw * wt(t) / total;
  const vmax = Math.max(1, scopeNow, ...evs.map(e => e.scope));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find(s => vmax / s <= 6) || Math.ceil(vmax / 6);
  const top = Math.ceil((vmax * 1.05) / step) * step, y = (v) => m.t + ph - v / top * ph;
  let g = '';
  for (let v = 0; v <= top; v += step)
    g += `<line x1="${m.l}" x2="${m.l + pw}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  g += `<text transform="translate(14 ${m.t + ph / 2}) rotate(-90)" text-anchor="middle">${esc(b.field)}</text>`;
  // Eje X: una marca al inicio de cada día laborable (espaciadas si no caben)
  const every = Math.ceil(work.length / Math.max(1, Math.floor(pw / 56)));
  let lastX = -Infinity;
  work.forEach((r, n) => {
    const tx = x(r.start);
    if (n % every || tx - lastX < 64) return;
    lastX = tx;
    g += `<line x1="${tx}" x2="${tx}" y1="${m.t + ph}" y2="${m.t + ph + 5}" stroke="var(--muted)"/><text x="${tx}" y="${m.t + ph + 18}" text-anchor="${n ? 'middle' : 'start'}">${WD[r.day.getDay()]} ${r.day.getDate()} ${MES[r.day.getMonth()]}</text>`;
  });
  off.filter(r => r.start > b.start && r.end < b.end).forEach(r => {
    g += `<line x1="${x(r.start)}" x2="${x(r.start)}" y1="${m.t}" y2="${m.t + ph}" stroke="var(--muted)" stroke-dasharray="2 4" opacity=".5"><title>Fin de semana (no se muestra)</title></line>`;
  });
  g += `<text x="${m.l + pw / 2}" y="${H - 8}" text-anchor="middle">Fecha</text>`;
  g += `<rect x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--muted)" stroke-opacity=".5"/>`;
  // Directriz: de 0 al inicio al alcance actual al final
  g += `<path d="M${x(b.start)},${y(0)} L${x(planned)},${y(scopeNow)} H${x(b.end)}" fill="none" stroke="var(--guide-line)" stroke-width="2"/>`;
  if (late) g += `<line x1="${x(planned)}" x2="${x(planned)}" y1="${m.t}" y2="${m.t + ph}" stroke="var(--warn)" stroke-dasharray="4 3"/><text x="${x(planned) - 4}" y="${m.t + 12}" text-anchor="end" style="fill:var(--warn)">Fin previsto</text>`;
  // Escalones hasta hoy (eventos simultáneos en un solo salto)
  const stepPath = (k, ini) => {
    let d = `M${x(b.start)},${y(ini)}`;
    for (let i = 0; i < evs.length; i++) if (!evs[i + 1] || evs[i + 1].t !== evs[i].t) d += `H${x(evs[i].t)}V${y(evs[i][k])}`;
    return d + `H${x(hoy)}`;
  };
  if (started) {
    g += `<path d="${stepPath('scope', b.start_scope)}" fill="none" stroke="var(--scope-line)" stroke-width="2"/>`;
    g += `<path d="${stepPath('closed', 0)}" fill="none" stroke="var(--done-line)" stroke-width="2"/>`;
  }
  if (!b.finished) {
    g += `<line x1="${x(started ? hoy : b.start)}" x2="${x(b.end)}" y1="${y(scopeNow)}" y2="${y(scopeNow)}" stroke="var(--scope-line)" stroke-width="3" stroke-dasharray="2 4"/>`;
    if (started) g += `<line x1="${x(hoy)}" x2="${x(hoy)}" y1="${m.t}" y2="${m.t + ph}" stroke="var(--text)" stroke-opacity=".6" stroke-dasharray="4 3"/><text x="${x(hoy)}" y="${m.t - 7}" text-anchor="middle" style="fill:var(--text)">Hoy</text>`;
  }
  g += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--text)" stroke-opacity=".35" visibility="hidden"/>`;
  g += `<rect class="zone" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent"/>`;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Informe de trabajo completado del sprint">${g}</svg><div class="tip" hidden></div>`;

  const svg = box.querySelector('svg'), tip = box.querySelector('.tip'), cross = box.querySelector('.cross'), zone = box.querySelector('.zone');
  zone.onmousemove = (ev) => {
    const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) * W / r.width;
    const t = unwt(Math.max(0, Math.min(1, (px - m.l) / pw)) * total), fut = !started || t > hoy;
    cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
    tip.innerHTML = `<div style="font-weight:600">${fmtHora(t)}</div>` +
      (fut ? '' : `<div><em style="background:var(--done-line)"></em>Cerradas: <b>${num(valAt(t, 'closed', 0))}</b></div>`) +
      `<div><em style="background:var(--guide-line)"></em>Directriz: <b>${num(guideAt(t))}</b></div>` +
      `<div><em style="background:var(--scope-line)"></em>Creadas: <b>${num(fut ? scopeNow : valAt(t, 'scope', b.start_scope))}</b></div>`;
    tip.hidden = false;
    const cx = ev.clientX - box.getBoundingClientRect().left, cy = ev.clientY - box.getBoundingClientRect().top;
    tip.style.left = (cx + tip.offsetWidth + 20 > box.clientWidth ? cx - tip.offsetWidth - 14 : cx + 14) + 'px';
    tip.style.top = Math.max(0, cy - 20) + 'px';
  };
  zone.onmouseleave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };

  // Tabla de actividad
  let pc = 0, ps = b.start_scope;
  const rows = evs.map(e => {
    const dc = e.closed - pc, ds = e.scope - ps; pc = e.closed; ps = e.scope;
    const sg = (v, cls) => v ? `<span class="${cls}">${v > 0 ? '+' : ''}${num(v)}</span> ` : '';
    return `<tr><td>${fmtHora(e.t)}</td><td>${esc(e.event)}</td><td><a href="${browse(e.key)}" target="_blank">${esc(e.key)}</a> ${esc(e.summary)}</td><td>${sg(dc, 'up')}${num(e.closed)}</td><td>${sg(ds, 'add')}${num(e.scope)}</td></tr>`;
  });
  $(id + 'Sum').textContent = `Tabla de actividad (${evs.length} eventos)`;
  $(id + 'Table').innerHTML = `<table class="day-table"><tr><th>Fecha</th><th>Evento</th><th>Actividad</th><th>Puntos cerrados</th><th>Puntos creados</th></tr>
    <tr><td>${fmtHora(b.start)}</td><td>Inicio del sprint</td><td></td><td>0</td><td>${num(b.start_scope)}</td></tr>${rows.join('')}</table>`;
}

// ---------- Desempeño histórico individual ----------
// Solo se pide a Jira al abrir el apartado (recorre todo el proyecto); el servidor lo guarda 10 minutos.
let pfData = null, pfBusy = false;
const NOBODY = 'Sin responsable';

async function loadPerformance(refresh = false) {
  if (!cfg?.jira) return $('pfBody').innerHTML = '<div class="empty">Conecta Jira para ver el desempeño.</div>';
  if (pfBusy) return;
  if (pfData && !refresh) return renderPerformance();
  pfBusy = true;
  $('pfBody').innerHTML = '<div class="empty"><span class="spinner"></span> Leyendo todo el histórico de Jira (todos los sprints)…</div>';
  try { pfData = await api('/api/performance' + (refresh ? '?refresh=true' : '')); }
  catch (e) { pfData = null; return $('pfBody').innerHTML = `<div class="note err">${esc(e.message)}</div>`; }
  finally { pfBusy = false; }
  const me = cfg.jira?.me, names = pfData.people.map(p => p.name).filter(n => n !== NOBODY);
  const v = $('pfUser').value || me;
  $('pfUser').innerHTML = names.map(n => `<option value="${esc(n)}">${esc(n)}${n === me ? ' (yo)' : ''}</option>`).join('');
  $('pfUser').value = names.includes(v) ? v : names[0] || '';
  renderPerformance();
}

// Cada persona está en el equipo desde su primer hasta su último sprint con algo cerrado (los sprints a 0 en medio
// sí cuentan). Para que la comparación sea justa, todos se miden solo en los sprints cerrados en que estaba la persona
// elegida: mismo periodo y mismo ritmo de equipo, sin ventaja para quien lleva más sprints.
function perfStats(d, metric, lastN, who) {
  const pos = new Map(d.sprints.map((s, i) => [s.id, i]));
  const closed = d.sprints.filter(s => s.state === 'closed');
  let period = lastN ? closed.slice(-lastN) : closed;
  const people = d.people.filter(p => p.name !== NOBODY).map(p => {
    const act = d.sprints.map((s, i) => p.by_sprint[s.id] ? i : -1).filter(i => i >= 0);
    const first = act.length ? Math.min(...act) : Infinity, last = act.length ? Math.max(...act) : -1;
    const v = (s) => p.by_sprint[s.id]?.[metric] || 0;
    const inTeam = (s) => pos.get(s.id) >= first && (pos.get(s.id) <= last || s.state === 'active');
    return { name: p.name, p, v, inTeam };
  });
  const sel = people.find(x => x.name === who);
  if (sel) period = period.filter(sel.inTeam);
  for (const x of people) {
    const { p, v } = x, sp = period.filter(x.inTeam), vals = sp.map(v);
    const total = vals.reduce((a, b) => a + b, 0), pts = sp.reduce((a, s) => a + (p.by_sprint[s.id]?.points || 0), 0);
    const tasks = sp.reduce((a, s) => a + (p.by_sprint[s.id]?.tasks || 0), 0);
    const bi = vals.indexOf(Math.max(...vals));
    Object.assign(x, { sprints: sp, total, avg: sp.length ? total / sp.length : null,
                       best: sp.length ? { s: sp[bi], v: vals[bi] } : null, perTask: tasks ? pts / tasks : null, open: p.open[metric] });
  }
  // Por sprint: valor de cada persona que estaba en el equipo
  const perSprint = (s) => people.filter(x => x.inTeam(s)).map(x => ({ name: x.name, v: x.v(s) }));
  // Cada uno frente al resto del equipo en sus mismos sprints (media por persona y sprint de los demás)
  for (const x of people) {
    let sum = 0, n = 0, team = 0;
    for (const s of x.sprints) for (const o of perSprint(s)) { team += o.v; if (o.name !== x.name) { sum += o.v; n++; } }
    x.rest = n ? sum / n : null; x.diff = x.rest ? (x.avg - x.rest) / x.rest * 100 : null; x.share = team ? x.total / team * 100 : 0;
    // Tendencia: media de los últimos sprints frente a la de los anteriores (mismo número, hasta 3)
    x.trend = trendOf(x.sprints.map(x.v));
    x.restTrend = trendOf(x.sprints.map(s => { const o = perSprint(s).filter(o => o.name !== x.name); return o.length ? o.reduce((a, b) => a + b.v, 0) / o.length : 0; }));
    // Reparto por proyecto (épica) en esos sprints
    x.epics = {};
    for (const s of x.sprints) for (const [e, v] of Object.entries(x.p.by_sprint[s.id]?.epics || {})) x.epics[e] = (x.epics[e] || 0) + v[metric];
  }
  // Total del equipo por proyecto en el periodo (lo que cerraron todos en esos sprints)
  const teamEpics = {};
  for (const x of people) for (const s of period) for (const [e, v] of Object.entries(x.p.by_sprint[s.id]?.epics || {})) teamEpics[e] = (teamEpics[e] || 0) + v[metric];
  const ranked = people.filter(x => x.sprints.length).sort((a, b) => b.avg - a.avg);
  return { people, ranked, period, perSprint, teamEpics, active: d.sprints.find(s => s.state === 'active') };
}

function trendOf(vals) {
  const k = Math.min(3, Math.floor(vals.length / 2));
  if (k < 2) return null;
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const last = avg(vals.slice(-k)), prev = avg(vals.slice(-2 * k, -k));
  return { k, last, prev, pct: prev ? (last - prev) / prev * 100 : null };
}

function renderPerformance() {
  if (!pfData) return;
  const who = $('pfUser').value, metric = $('pfMetric').value, lastN = Number($('pfRange').value);
  const unit = metric === 'points' ? 'puntos' : 'tareas';
  const st = perfStats(pfData, metric, lastN, who), me = st.people.find(x => x.name === who);
  $('pfInfo').textContent = `${pfData.issues} incidencias · ${pfData.sprints.length} sprints · leído ${new Date(pfData.generated).toLocaleTimeString().slice(0, 5)}`;
  if (!me || !me.sprints.length) return $('pfBody').innerHTML = `<div class="empty">${esc(who || 'Esta persona')} no tiene sprints cerrados en este periodo.</div>`;

  const { rest, diff } = me, isMe = who === cfg.jira?.me, N = st.period.length;
  const rank = st.ranked.findIndex(x => x.name === who) + 1;
  const nowV = st.active && me.inTeam(st.active) ? me.v(st.active) : null;
  const sg = (v) => `${v >= 0 ? '+' : '−'}${num(Math.abs(v))}`;

  $('pfBody').innerHTML = `
    <div class="tiles">
      <div class="tile"><div class="v">${num(me.avg)}</div><div class="l">${unit} por sprint de media</div>
        ${rest != null ? `<div class="d ${diff >= 0 ? 'ok' : 'warn'}">${diff >= 0 ? '▲' : '▼'} ${sg(diff)} % vs resto del equipo (${num(rest)})</div>` : ''}</div>
      <div class="tile"><div class="v">${rank}º <span class="muted" style="font-size:14px">de ${st.ranked.length}</span></div><div class="l">posición por media de ${unit} por sprint en ${isMe ? 'tus' : 'sus'} mismos sprints</div></div>
      <div class="tile"><div class="v">${num(me.total)}</div><div class="l">${unit} cerrados en ${me.sprints.length} sprints${lastN ? '' : ` (desde ${esc(st.period[0].name)})`}</div></div>
      <div class="tile"><div class="v">${num(me.share)} %</div><div class="l">del total del equipo en esos sprints</div></div>
      <div class="tile">${me.trend ? `<div class="v ${me.trend.pct == null ? '' : me.trend.pct >= 0 ? 'ok' : 'warn'}">${trendTxt(me.trend)}</div>
        <div class="l">tendencia: últimos ${me.trend.k} sprints (${num(me.trend.last)}) vs ${me.trend.k} anteriores (${num(me.trend.prev)})</div>
        ${me.restTrend ? `<div class="d muted">resto del equipo: ${trendTxt(me.restTrend)}</div>` : ''}`
        : `<div class="v">–</div><div class="l">tendencia (hacen falta 4 sprints o más)</div>`}</div>
      <div class="tile"><div class="v">${me.best ? num(me.best.v) : '–'}</div><div class="l">mejor sprint${me.best ? ` (${esc(me.best.s.name)})` : ''}</div></div>
      ${nowV != null ? `<div class="tile"><div class="v">${num(nowV)}</div><div class="l">en el sprint en curso (${esc(st.active.name)})</div></div>` : ''}
      <div class="tile"><div class="v">${num(me.open)}</div><div class="l">${unit} abiertos asignados</div></div>
    </div>
    <h3 class="chart-title" style="font-size:14px">${isMe ? 'Mis' : 'Sus'} ${unit} cerrados por sprint frente al equipo</h3>
    <div class="legend" style="flex-wrap:wrap">
      <span class="muted"><i style="background:var(--accent);height:9px;width:12px;border-radius:2px"></i>${esc(who)}</span>
      <span class="muted"><i style="background:var(--guide-line)"></i>Media del resto del equipo por persona</span>
      <span class="muted"><i style="background:var(--guide-line);opacity:.25;height:9px"></i>Mínimo–máximo del resto</span>
    </div>
    <div class="chart" id="pfSprints"></div>
    <h3 class="chart-title" style="font-size:14px;margin-top:22px">Comparación: media de ${unit} por sprint <span class="muted" style="font-weight:400">· solo en los ${N} sprints cerrados en que estaba ${esc(who)} (${esc(st.period[0].name)} → ${esc(st.period[N - 1].name)})</span></h3>
    <div class="chart" id="pfRank"></div>
    <h3 class="chart-title" style="font-size:14px;margin-top:22px">Reparto por proyecto (épica) <span class="muted" style="font-weight:400">· en los mismos ${N} sprints</span></h3>
    <div class="legend" style="flex-wrap:wrap">
      <span class="muted"><i style="background:var(--accent);height:9px;width:12px;border-radius:2px"></i>% del trabajo de ${esc(who)}</span>
      <span class="muted"><i style="background:var(--guide-line);opacity:.55;height:9px;width:12px;border-radius:2px"></i>% del trabajo de todo el equipo</span>
    </div>
    <div class="chart" id="pfEpics"></div>
    <details style="margin-top:10px" open><summary class="muted" style="cursor:pointer">Tabla del equipo</summary><div class="table-wrap">
      <table class="perf-table"><tr><th>#</th><th>Persona</th><th class="n" title="Sprints en común con ${esc(who)} en los que esta persona estaba en el equipo">Sprints en común</th><th class="n">${unit[0].toUpperCase() + unit.slice(1)} cerrados</th><th class="n">Media / sprint</th><th class="n" title="Frente a la media del resto del equipo en los mismos sprints">vs resto</th><th class="n">% del equipo</th><th class="n" title="Últimos sprints frente a los anteriores (hasta 3 y 3)">Tendencia</th><th class="n">Mejor sprint</th><th class="n">Puntos / tarea</th><th class="n">Abiertos</th></tr>
      ${st.ranked.map((x, i) => `<tr class="${x.name === who ? 'me' : ''}"><td>${i + 1}</td><td>${esc(x.name)}${x.sprints.length < Math.min(3, N) ? ' <span class="muted" title="Menos de 3 sprints en común: comparación poco fiable">⚠ pocos datos</span>' : ''}</td>
        <td class="n">${x.sprints.length} / ${N}</td><td class="n">${num(x.total)}</td><td class="n">${num(x.avg)}</td>
        <td class="n ${x.diff == null ? '' : x.diff >= 0 ? 'ok' : 'warn'}">${x.diff == null ? '–' : sg(x.diff) + ' %'}</td><td class="n">${num(x.share)} %</td><td class="n ${x.trend?.pct == null ? '' : x.trend.pct >= 0 ? 'ok' : 'warn'}">${x.trend ? trendTxt(x.trend) : '–'}</td>
        <td class="n">${x.best ? `${num(x.best.v)} <span class="muted">${esc(x.best.s.name)}</span>` : '–'}</td><td class="n">${x.perTask != null ? num(x.perTask) : '–'}</td><td class="n">${num(x.open)}</td></tr>`).join('')}
      </table></div></details>
    <p class="muted" style="margin:10px 0 0">Cómo se calcula: cada tarea cerrada (sin épicas) cuenta en el último sprint en el que estuvo y para quien la tiene asignada hoy.
      Para que llevar más o menos sprints no dé ventaja, todas las cifras de la comparación (indicadores, ranking y tabla) usan solo los sprints cerrados en que estaba ${esc(who)}
      y, de cada persona, los de esos sprints en que estaba en el equipo (de su primer a su último sprint con algo cerrado; los sprints a 0 en medio sí cuentan). Se compara la media por sprint, nunca el total acumulado. El sprint en curso se muestra pero no entra en las medias. «vs resto» compara a cada persona con la media de los demás en sus mismos sprints, y «% del equipo» es su parte de lo cerrado en esos sprints.
      La tendencia compara la media de los últimos sprints con la de los anteriores (3 y 3, o menos si hay pocos). El proyecto es la épica de la tarea.</p>`;
  drawPerfSprints(st, who, metric, lastN);
  drawPerfRank(st, who, unit);
  drawPerfEpics(st, who, unit);
}

const trendTxt = (t) => t.pct == null ? (t.last ? '▲ nuevo' : '=') : `${t.pct >= 0 ? '▲ +' : '▼ −'}${num(Math.abs(t.pct))} %`;

// Proyectos de la persona: qué % de su trabajo va a cada uno frente al % del equipo, y su parte del proyecto
function drawPerfEpics(st, who, unit) {
  const box = $('pfEpics'), me = st.people.find(x => x.name === who), TOP = 8;
  const mine = Object.values(me.epics).reduce((a, b) => a + b, 0), team = Object.values(st.teamEpics).reduce((a, b) => a + b, 0);
  if (!mine) return box.innerHTML = '<div class="empty">Sin trabajo cerrado en estos sprints.</div>';
  let rows = Object.entries(me.epics).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([e, v]) => ({ e, v, t: st.teamEpics[e] || 0 }));
  if (rows.length > TOP) {
    const rest = rows.slice(TOP - 1);
    rows = rows.slice(0, TOP - 1).concat([{ e: `Otros ${rest.length} proyectos`, v: rest.reduce((a, r) => a + r.v, 0), t: rest.reduce((a, r) => a + r.t, 0), other: true }]);
  }
  const W = Math.max(box.clientWidth, 300), narrow = W < 600, rh = narrow ? 50 : 38;
  const lw = narrow ? 0 : Math.min(240, W * 0.3), m = { t: 4, r: narrow ? 56 : 230, b: 4 }, pw = W - lw - m.r;
  const H = m.t + rows.length * rh + m.b;
  const vmax = Math.max(...rows.map(r => Math.max(r.v / mine, r.t / team))) * 100, x = (pct) => lw + pw * pct / vmax;
  const bar = (y0, pct, h, fill, op) => { const w = Math.max(0, x(pct) - lw), r = Math.min(3, w / 2, h / 2); return w ? `<path d="M${lw},${y0} h${w - r} q${r},0 ${r},${r} v${h - 2 * r} q0,${r} ${-r},${r} h${-(w - r)} Z" fill="${fill}" opacity="${op}"/>` : ''; };
  let g = '';
  rows.forEach((r, i) => {
    const top = m.t + i * rh + (narrow ? 16 : 6), pm = r.v / mine * 100, pt = r.t / team * 100, part = r.t ? r.v / r.t * 100 : 0;
    const name = esc(r.e.length > 34 ? r.e.slice(0, 34) + '…' : r.e), info = `${num(r.v)} ${unit}${r.other ? '' : ` · ${num(part)} % del proyecto`}`;
    g += narrow ? `<text x="0" y="${top - 4}" style="fill:var(--text)">${name} <tspan style="fill:var(--muted)">· ${info}</tspan></text>`
      : `<text x="${lw - 10}" y="${top + 13}" text-anchor="end" style="fill:var(--text)">${name}</text>`;
    g += `<g><title>${esc(r.e)}: ${num(pm)} % del trabajo de ${esc(who)} (${num(r.v)} ${unit}) · ${num(pt)} % del equipo (${num(r.t)} ${unit})${r.other ? '' : ` · ${esc(who)} hizo el ${num(part)} % de este proyecto`}</title>
      ${bar(top, pm, 12, 'var(--accent)', 1)}${bar(top + 14, pt, 10, 'var(--guide-line)', .55)}
      <rect x="0" y="${top - 6}" width="${W}" height="${rh}" fill="transparent"/></g>`;
    g += `<text x="${x(pm) + 6}" y="${top + 10}" style="fill:var(--text);font-weight:600">${num(pm)} %</text><text x="${x(pt) + 6}" y="${top + 23}">${num(pt)} %</text>`;
    if (!narrow) g += `<text x="${W - m.r + 60}" y="${top + 16}" style="fill:var(--muted)">${info}</text>`;
  });
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Reparto del trabajo por proyecto">${g}</svg>`;
}

function drawPerfSprints(st, who, metric, lastN) {
  const box = $('pfSprints'), me = st.people.find(x => x.name === who);
  const list = st.period.concat(st.active && me.inTeam(st.active) ? [st.active] : []);
  const cols = list.map(s => {
    const all = st.perSprint(s), others = all.filter(x => x.name !== who).map(x => x.v);
    return { s, v: me.inTeam(s) ? me.v(s) : null, avg: others.length ? others.reduce((a, b) => a + b, 0) / others.length : null,
             lo: others.length ? Math.min(...others) : null, hi: others.length ? Math.max(...others) : null,
             all: all.sort((a, b) => b.v - a.v) };
  });
  const W = Math.max(box.clientWidth, 320), H = 280, m = { t: 14, r: 12, b: 42, l: 40 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b, cw = pw / cols.length, xs = cols.map((_, i) => m.l + cw * i + cw / 2);
  const vmax = Math.max(1, ...cols.flatMap(c => [c.v, c.hi].filter(v => v != null)));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find(s => vmax / s <= 5) || Math.ceil(vmax / 5);
  const top = Math.ceil(vmax / step) * step, y = (v) => m.t + ph * (1 - v / top), y0 = y(0);
  let g = '';
  for (let v = 0; v <= top; v += step)
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)"/><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  // Banda mínimo–máximo del resto del equipo
  const band = cols.map((c, i) => ({ c, i })).filter(({ c }) => c.lo != null);
  if (band.length > 1)
    g += `<path d="M${band.map(({ c, i }) => `${xs[i]},${y(c.hi)}`).join(' L')} L${band.slice().reverse().map(({ c, i }) => `${xs[i]},${y(c.lo)}`).join(' L')} Z" fill="var(--guide-line)" opacity=".18"/>`;
  const bw = Math.max(3, Math.min(28, cw - 6));
  cols.forEach((c, i) => {
    if (!c.v) return;
    const h = y0 - y(c.v), r = Math.min(4, bw / 2, h);
    g += `<path d="M${xs[i] - bw / 2},${y0} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} Z" fill="var(--accent)" ${c.s.state === 'active' ? 'opacity=".45"' : ''}/>`;
  });
  const line = cols.map((c, i) => ({ c, i })).filter(({ c }) => c.avg != null);
  if (line.length) {
    g += `<path d="M${line.map(({ c, i }) => `${xs[i]},${y(c.avg)}`).join(' L')}" fill="none" stroke="var(--guide-line)" stroke-width="2" stroke-linejoin="round"/>`;
    line.forEach(({ c, i }) => { g += `<circle cx="${xs[i]}" cy="${y(c.avg)}" r="3.5" fill="var(--guide-line)" stroke="var(--panel)" stroke-width="2"/>`; });
  }
  const every = Math.ceil(cols.length / Math.max(1, Math.floor(pw / 52)));
  cols.forEach((c, i) => {
    if (i % every && i !== cols.length - 1) return;
    g += `<text x="${xs[i]}" y="${H - m.b + 15}" text-anchor="middle">${esc(c.s.name.replace(/^Sprint\s*/i, 'S'))}</text>`;
    g += `<text x="${xs[i]}" y="${H - m.b + 28}" text-anchor="middle">${c.s.state === 'active' ? 'en curso' : c.s.start.slice(5).split('-').reverse().join('/')}</text>`;
  });
  g += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${y0}" stroke="var(--muted)" visibility="hidden"/>`;
  const hit = cols.map((_, i) => `<rect x="${m.l + cw * i}" y="${m.t}" width="${cw}" height="${ph}" fill="transparent" data-i="${i}"/>`).join('');
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Desempeño por sprint frente al equipo">${g}${hit}</svg><div class="tip" hidden></div>`;
  const tip = box.querySelector('.tip'), cross = box.querySelector('.cross');
  box.querySelectorAll('rect[data-i]').forEach(r => {
    const i = +r.dataset.i, c = cols[i];
    r.onmouseenter = () => {
      tip.innerHTML = `<div style="font-weight:600">${esc(c.s.name)}${c.s.state === 'active' ? ' (en curso)' : ''}</div><div class="muted">${fmtDate(c.s.start)} → ${fmtDate(c.s.end)}</div>` +
        (c.v != null ? `<div><em style="background:var(--accent)"></em>${esc(who)}: <b>${num(c.v)}</b>${c.v ? ` · ${c.all.findIndex(x => x.name === who) + 1}º de ${c.all.length}` : ''}</div>` : `<div class="muted">${esc(who)} aún no estaba / ya no estaba</div>`) +
        (c.avg != null ? `<div><em style="background:var(--guide-line)"></em>Media del resto: <b>${num(c.avg)}</b></div>` : '') +
        `<div class="muted" style="margin-top:4px">${c.all.map(x => `<div>${x.name === who ? '<b>' : ''}${esc(x.name)}: ${num(x.v)}${x.name === who ? '</b>' : ''}</div>`).join('')}</div>`;
      tip.hidden = false; cross.setAttribute('x1', xs[i]); cross.setAttribute('x2', xs[i]); cross.setAttribute('visibility', 'visible');
      const left = xs[i] / W * box.clientWidth;
      tip.style.top = '8px'; tip.style.left = (left > box.clientWidth / 2 ? left - tip.offsetWidth - 12 : left + 12) + 'px';
    };
    r.onmouseleave = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
  });
}

function drawPerfRank(st, who, unit) {
  // En pantallas estrechas el nombre va encima de la barra
  const box = $('pfRank'), rows = st.ranked, sg = (v) => `${v >= 0 ? '+' : '−'}${num(Math.abs(v))}`;
  const W = Math.max(box.clientWidth, 300), narrow = W < 600, rh = narrow ? 42 : 30;
  const lw = narrow ? 0 : Math.min(220, W * 0.34), m = { t: 4, r: narrow ? 70 : 280, b: 6 };
  const H = m.t + rows.length * rh + m.b, pw = W - lw - m.r;
  const x = (v) => lw + pw * v / Math.max(1, ...rows.map(x => x.avg));
  let g = '';
  rows.forEach((p, i) => {
    const cy = m.t + i * rh + rh / 2 + (narrow ? 8 : 0), w = Math.max(0, x(p.avg) - lw), mine = p.name === who, r = Math.min(4, w / 2);
    const vs = p.diff != null ? ` · ${sg(p.diff)} % vs resto` : '', bold = mine ? 'font-weight:600' : '';
    g += narrow ? `<text x="0" y="${cy - 13}" style="fill:var(--text);${bold}">${esc(p.name)} <tspan style="fill:var(--muted);font-weight:400">· ${p.sprints.length}/${st.period.length} sprints en común${vs}</tspan></text>`
      : `<text x="${lw - 10}" y="${cy + 4}" text-anchor="end" style="fill:var(--text);${bold}">${esc(p.name.length > 30 ? p.name.slice(0, 30) + '…' : p.name)}</text>`;
    if (w > 0) g += `<path d="M${lw},${cy - (narrow ? 7 : 9)} h${w - r} q${r},0 ${r},${r} v${(narrow ? 14 : 18) - 2 * r} q0,${r} ${-r},${r} h${-(w - r)} Z" fill="${mine ? 'var(--accent)' : 'var(--guide-line)'}" ${mine ? '' : 'opacity=".55"'}><title>${esc(p.name)}: ${num(p.avg)} ${unit} por sprint en ${p.sprints.length} sprints${vs}</title></path>`;
    g += `<text x="${x(p.avg) + 8}" y="${cy + 4}" style="fill:var(--text);${bold}">${num(p.avg)}${narrow ? '' : ` <tspan style="fill:var(--muted);font-weight:400">· ${p.sprints.length}/${st.period.length} sprints en común${vs}</tspan>`}</text>`;
  });
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Media por sprint de cada persona">${g}</svg>`;
}
let spResize; window.addEventListener('resize', () => { clearTimeout(spResize); spResize = setTimeout(() => { if (!$('sprintView').hidden) { renderSprintChart(); if ($('perfBox').open) renderPerformance(); } }, 150); });
