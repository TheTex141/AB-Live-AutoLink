'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = (e) => String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

const S = {
  settings: {}, source: null, titles: [], sel: null, detail: null,
  view: 'fields', dataTable: null, vmix: false
};

/* ---------- helpers ---------- */
function log(msg, level = 'info') {
  const el = document.createElement('div');
  el.className = level;
  el.innerHTML = `<time>${new Date().toLocaleTimeString()}</time>${esc(msg)}`;
  $('log').appendChild(el); $('log').scrollTop = 1e9;
}
function confirmBox(title, html, yes = 'OK') {
  return new Promise(res => {
    $('mTitle').textContent = title; $('mBody').innerHTML = html; $('mYes').textContent = yes; $('modal').hidden = false;
    const done = v => { $('modal').hidden = true; $('mYes').onclick = $('mNo').onclick = null; res(v); };
    $('mYes').onclick = () => done(true); $('mNo').onclick = () => done(false);
  });
}
const saveSettings = (patch) => window.al.setSettings(patch).then(s => (S.settings = s));
const tableOf = (name) => S.source && S.source.tables.find(t => t.name === name);
const editing = () => { const a = document.activeElement; return a && $('view').contains(a) && /^(INPUT|SELECT)$/.test(a.tagName); };

/* ---------- titles (left) ---------- */
async function loadTitles() {
  S.titles = await window.al.titles();
  if (S.sel && !S.titles.some(t => t.name === S.sel)) S.sel = null;
  if (!S.sel && S.titles.length) S.sel = S.titles[0].name;
  renderTitles();
  $('sendAll').disabled = !S.vmix || !S.titles.some(t => t.live && t.matched);
}
function renderTitles() {
  if (!S.titles.length) {
    $('titleList').innerHTML = `<p class="hint">${S.vmix ? 'No title inputs in this vMix project. Add a GT title and it appears here.' : 'Connect to vMix, or open a vMix project to set up links offline (works on Mac too). Every GT / title input shows up here.'}</p>`;
    return;
  }
  $('titleList').innerHTML = S.titles.map(t => `
    <div class="tcard ${t.name === S.sel ? 'sel' : ''}" data-name="${esc(t.name)}">
      <div class="th"><span class="dot ${t.live ? 'on' : ''}"></span><span class="tn" title="${esc(t.name)}">${esc(t.name)}</span>${t.number ? `<span class="num">#${t.number}</span>` : ''}</div>
      <div class="ts">
        <span class="pill ${t.matched ? 'link' : 'nc'}">${t.matched}/${t.fields} linked</span>
        ${t.live ? (t.changes ? `<span class="pill chg">${t.changes} to send</span>` : (t.matched ? '<span class="pill same">in sync</span>' : '')) : '<span class="pill off">offline</span>'}
        ${t.autoLive ? '<span class="pill live">Live</span>' : ''}
      </div>
    </div>`).join('');
}

/* ---------- data (left) ---------- */
function renderTables() {
  const s = S.source;
  $('srcRefresh').disabled = !s;
  if (!s) return;
  $('srcName').textContent = s.label; $('srcName').title = s.ref;
  $('srcAt').textContent = new Date(s.at).toLocaleTimeString();
  $('dataN').textContent = s.tables.length;
  const used = S.detail && S.detail.cfg.table;
  $('tableList').innerHTML = s.tables.length ? s.tables.map(t => `
    <div class="tbl ${t.name === used ? 'used' : ''}" data-table="${esc(t.name)}" title="${esc(t.headers.join(' · '))}">
      <b>${esc(t.name)}</b><span>${t.headers.length} cols · ${t.rows} rows</span>
    </div>`).join('') : '<p class="hint">No data found in this source.</p>';
}

/* ---------- main view ---------- */
async function loadDetail() {
  S.detail = S.sel ? await window.al.title(S.sel) : null;
}
function render() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === S.view));
  renderTables();
  if (S.view === 'data') return renderData();
  const d = S.detail;
  if (!d) return;
  const cfg = d.cfg, tables = S.source ? S.source.tables : [];
  const linked = d.rows.filter(r => r.map.src !== 'none').length;
  const changes = d.rows.filter(r => r.status === 'change').length;
  const tableOpts = tables.map(t => `<option ${t.name === cfg.table ? 'selected' : ''}>${esc(t.name)}</option>`).join('');
  $('view').innerHTML = `
    <div class="blockhead">
      <div class="lower-third"><div class="bar"></div><div class="name">${esc(d.name)}</div>
        <div class="role"><span class="dot ${d.live ? 'on' : ''}"></span>${d.live ? `Input ${d.number} · in vMix` : 'From project file · offline'}</div></div>
      <div class="ctrls">
        <label class="ctrl"><span class="lbl">Table</span><select id="cTable" ${tables.length ? '' : 'disabled'}>${tableOpts || '<option>—</option>'}</select></label>
        ${d.groups.length ? `<label class="ctrl"><span class="lbl" title="Which set of columns the numbered fields use, e.g. LB_ (leaderboard) or C_ (current player)">Columns</span><select id="cGroup">
          <option value="auto" ${(cfg.groupChoice || 'auto') === 'auto' ? 'selected' : ''}>Auto${cfg.group ? ` (${esc(cfg.group.toUpperCase())}_)` : ''}</option>
          ${d.groups.map(g => `<option value="${esc(g)}" ${cfg.groupChoice === g ? 'selected' : ''}>${esc(g.toUpperCase())}_…</option>`).join('')}
          <option value="*" ${cfg.groupChoice === '*' ? 'selected' : ''}>Any column</option></select></label>` : ''}
        <label class="ctrl"><span class="lbl" title="Shift every row-based link down. 0 = row 1 goes to field 1; 10 = rows 11–20.">Row offset</span>
          <div class="stepper"><button class="btn sm" id="offDn">−</button><input id="cOffset" value="${+cfg.offset || 0}"><button class="btn sm" id="offUp">+</button></div></label>
        <div class="ctrl"><span class="lbl">&nbsp;</span><button class="btn sm" id="cAuto" ${S.source ? '' : 'disabled'} title="Match every field again from scratch">Auto-match</button></div>
        <div class="ctrl"><span class="lbl">&nbsp;</span><button class="btn sm livebtn ${cfg.live ? 'on' : ''}" id="cLive" title="Send automatically whenever the data changes">● Live</button></div>
        <div class="ctrl"><span class="lbl">&nbsp;</span><button class="btn take" id="cSend" ${d.live && S.vmix ? '' : 'disabled'} title="Send changed fields (Shift-click to resend everything)">Send ${changes ? `(${changes})` : ''}</button></div>
      </div>
    </div>
    <div class="summary">
      <span class="pill link">${linked}/${d.rows.length} fields linked</span>
      ${d.live ? `<span class="pill ${changes ? 'chg' : 'same'}">${changes ? `${changes} differ from vMix` : 'vMix matches the data'}</span>` : ''}
      ${!S.source ? '<span class="pill unres">No data loaded</span>' : ''}
      ${S.source && !linked && tableOf(cfg.table) ? `<span class="pill unres" title="${esc(tableOf(cfg.table).headers.join(', '))}">Nothing matched — columns here: ${esc(tableOf(cfg.table).headers.slice(0, 6).join(', '))}${tableOf(cfg.table).headers.length > 6 ? '…' : ''}</span>` : ''}
    </div>
    <table class="map">
      <thead><tr><th>Field</th><th>Linked to</th><th>Value from data</th><th>${d.live ? 'Now in vMix' : 'In project'}</th><th></th></tr></thead>
      <tbody>${d.rows.map(r => rowHtml(r, cfg)).join('')}</tbody>
    </table>`;
}

const STATUS = { change: ['chg', 'Send'], same: ['same', 'Same'], skip: ['nc', 'Skip'], nodata: ['unres', 'No data'] };
function rowHtml(r, cfg) {
  const m = r.map, base = r.field.replace(/\.(Text|Source|Fill\.Bitmap|Bitmap)$/i, ''), ext = r.field.slice(base.length);
  const t = tableOf(m.table || cfg.table);
  const cols = (sel) => (t ? t.headers : []).map(h => `<option ${h === sel ? 'selected' : ''}>${esc(h)}</option>`).join('');
  const mode = m.src;
  let editor = '';
  if (mode === 'cell') editor = `<select class="col" data-k="col">${cols(m.col)}</select><span class="of">row</span><input class="rown" data-k="row" value="${+m.row || 1}">`;
  else if (mode === 'key') editor = `<input class="fixed" data-k="key" value="${esc(m.key)}" title="Row whose first column is this"><select class="col" data-k="col">${cols(m.col)}</select>`;
  else if (mode === 'fixed') editor = `<input class="fixed" data-k="value" value="${esc(m.value)}" placeholder="Text to send">`;
  const [cls, label] = STATUS[r.status] || STATUS.skip;
  const v = r.value;
  return `<tr class="st-${r.status}" data-field="${esc(r.field)}">
    <td><div class="fname" title="${esc(r.field)}">${esc(base)}<small>${esc(ext)}</small></div></td>
    <td><div class="src ${m.auto === false ? 'manual' : ''}">
      <select class="mode" data-k="src">
        <option value="cell" ${mode === 'cell' ? 'selected' : ''}>Cell</option>
        <option value="key" ${mode === 'key' ? 'selected' : ''}>Lookup</option>
        <option value="fixed" ${mode === 'fixed' ? 'selected' : ''}>Text</option>
        <option value="none" ${mode === 'none' ? 'selected' : ''}>Skip</option>
      </select>${editor}</div></td>
    <td><div class="val2 ${v === '' ? 'emptyv' : ''}" title="${esc(v)}">${v === null ? '<span class="arrow">—</span>' : v === '' ? '(empty)' : esc(v)}</div></td>
    <td><div class="val2 cur" title="${esc(r.current)}">${esc(r.current) || '&nbsp;'}</div></td>
    <td><span class="pill ${cls}">${label}</span></td>
  </tr>`;
}

async function renderData() {
  const s = S.source;
  if (!s || !s.tables.length) {
    $('view').innerHTML = `<div class="empty"><div class="eyebrow">Data</div><h2>No data yet</h2><p>Load a Google Sheet, Excel / CSV / JSON file or a JSON link from the top bar.</p></div>`;
    return;
  }
  if (!tableOf(S.dataTable)) S.dataTable = (S.detail && tableOf(S.detail.cfg.table)) ? S.detail.cfg.table : s.tables[0].name;
  const t = await window.al.table(S.dataTable);
  const usedCols = new Set(S.detail ? S.detail.rows.filter(r => r.map.table === S.dataTable).map(r => r.map.col) : []);
  $('view').innerHTML = `
    <div class="dtabs">${s.tables.map(x => `<button data-dt="${esc(x.name)}" class="${x.name === S.dataTable ? 'on' : ''}">${esc(x.name)}</button>`).join('')}</div>
    <table class="data"><thead><tr><th>Row</th>${t.headers.map(h => `<th class="${usedCols.has(h) ? 'hit' : ''}">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${t.rows.map((r, i) => `<tr><td class="rn">${i + 1}</td>${r.map(c => `<td title="${esc(c)}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>
    ${t.rows.length >= 200 ? '<p class="hint">Showing the first 200 rows.</p>' : ''}`;
}

let lastSig = '';
async function refreshAll(force) {
  await loadTitles();
  await loadDetail();
  const sig = JSON.stringify([S.view, S.sel, S.detail, S.source && S.source.at, S.vmix]);
  if (!force && sig === lastSig) return;          // vMix polls every 2s — only redraw when something changed
  if (force || !editing()) { lastSig = sig; render(); }
  else renderTables();
}

/* ---------- actions ---------- */
async function connect() {
  const addr = $('vmAddr').value.trim() || '127.0.0.1';
  $('vmConn').disabled = true;
  try {
    if (S.vmix) { await window.al.disconnect(); }
    else { await window.al.connect(addr); }
  } catch (e) { log('vMix: ' + clean(e), 'err'); }
  $('vmConn').disabled = false;
  refreshAll(true);
}
async function loadUrl() {
  const url = $('srcUrl').value.trim(); if (!url) return;
  const kind = /docs\.google\.com\/spreadsheets|^[a-zA-Z0-9-_]{30,}$/.test(url) ? 'gsheet' : 'json';
  $('srcLoad').disabled = true; log(kind === 'gsheet' ? 'Downloading Google Sheet…' : 'Fetching JSON…');
  try { S.source = await window.al.loadSource({ kind, ref: url }); await refreshAll(true); }
  catch (e) { log(clean(e), 'err'); }
  $('srcLoad').disabled = false;
}
async function loadFile(p) {
  try { S.source = await window.al.loadSource({ kind: 'file', ref: p }); await refreshAll(true); }
  catch (e) { log('Could not open file: ' + clean(e), 'err'); }
}
async function setCfg(patch) {
  try { await window.al.setCfg({ name: S.sel, patch }); } catch (e) { log(clean(e), 'err'); }
  refreshAll(true);
}
async function sendTitle(name, force) {
  try { await window.al.push({ name, force }); } catch (e) { log(`${name}: ${clean(e)}`, 'err'); }
  refreshAll(true);
}

/* ---------- updates ---------- */
const U = { info: null };
function mb(n) { return (n / 1048576).toFixed(1) + ' MB'; }
function shortNotes(md) {
  return String(md || '').replace(/\r/g, '').split('\n').map(l => l.replace(/^[#>*\-\s|]+/, '').trim())
    .filter(l => l && !/^(download|platform|---|mac|windows|if this build|\*\*)/i.test(l)).slice(0, 3).join(' · ');
}
async function checkUpdates(manual) {
  $('updStatus').textContent = 'Checking…'; $('updCheck').disabled = true;
  try {
    const i = U.info = await window.al.checkUpdate();
    $('updLatest').textContent = 'v' + i.latest;
    $('updGo').hidden = !i.newer;
    $('updStatus').textContent = i.newer ? `v${i.latest} is available${i.asset ? ' (' + mb(i.asset.size) + ')' : ''}.` : `You're on the latest version. Checked ${new Date().toLocaleTimeString()}.`;
    if (i.newer) {
      $('tVer').textContent = 'v' + i.latest; $('tNotes').textContent = shortNotes(i.notes) || 'A new version is ready to install.';
      $('updToast').hidden = false;
      log(`Update available: v${i.latest} (you have v${i.current})`, 'warn');
    } else if (manual) log('AutoLink is up to date', 'ok');
  } catch (e) { $('updStatus').textContent = 'Could not check: ' + clean(e); }
  $('updCheck').disabled = false;
}
async function installUpdate() {
  const i = U.info; if (!i?.newer) return;
  if (!(await confirmBox('Update AutoLink', `<p>Download <b>v${esc(i.latest)}</b>${i.asset ? ' (' + mb(i.asset.size) + ')' : ''}, install it and restart the app.</p>
    <p class="hint">Nothing in vMix changes. Your links are kept.</p>`, 'Update & restart'))) return;
  $('updToast').hidden = false; $('tGo').disabled = $('updGo').disabled = true;
  $('tBarWrap').hidden = $('tProg').hidden = false; $('tProg').textContent = 'Starting download…';
  try {
    const r = await window.al.installUpdate();
    if (r.mode === 'restart') { $('tProg').textContent = 'Installing — AutoLink will reopen in a moment…'; log('Installing update — restarting…', 'ok'); }
    else { $('tProg').textContent = r.reason || 'Downloaded — finish installing from the window that opened.'; log('Update downloaded — opened it for you to install', 'warn'); }
  } catch (e) {
    $('tProg').textContent = 'Update failed: ' + clean(e); log('Update failed: ' + clean(e), 'err');
    $('tGo').disabled = $('updGo').disabled = false;
  }
}
window.al.on('upd:progress', ({ got, total }) => {
  const pct = total ? Math.round(got / total * 100) : 0;
  $('tBar').style.width = pct + '%';
  $('tProg').textContent = total ? `${mb(got)} of ${mb(total)} · ${pct}%` : mb(got);
});
$('updCheck').onclick = () => checkUpdates(true);
$('updGo').onclick = installUpdate;
$('tGo').onclick = installUpdate;
$('tLater').onclick = () => { $('updToast').hidden = true; };
$('tNotesBtn').onclick = () => U.info && window.al.openUrl(U.info.url);
$('updAuto').onchange = () => saveSettings({ autoUpdateCheck: $('updAuto').checked });

/* ---------- events ---------- */
window.al.on('log', l => log(l.msg, l.level));
window.al.on('vmix:status', st => {
  const was = S.vmix; S.vmix = !!st.connected;
  $('vmDot').className = 'dot ' + (st.connected ? 'on' : st.address ? 'err' : '');
  $('vmVer').textContent = st.connected && st.version ? '· ' + st.version.split('.').slice(0, 2).join('.') : '';
  $('vmConn').textContent = st.connected ? 'Disconnect' : 'Connect';
  $('vmConn').classList.toggle('primary', !st.connected);
  if (was !== S.vmix) refreshAll(true);
});
let tTimer;
window.al.on('titles:changed', () => { clearTimeout(tTimer); tTimer = setTimeout(() => refreshAll(false), 100); });
window.al.on('source:update', s => { S.source = s; refreshAll(false); });

$('vmConn').onclick = connect;
$('vmAddr').addEventListener('keydown', e => { if (e.key === 'Enter') connect(); });
$('srcLoad').onclick = loadUrl;
$('srcUrl').addEventListener('keydown', e => { if (e.key === 'Enter') loadUrl(); });
$('srcFile').onclick = async () => { const p = await window.al.pickFile(); if (p) loadFile(p); };
$('srcRefresh').onclick = async () => { try { S.source = await window.al.refreshSource(); log('Data refreshed', 'info'); refreshAll(false); } catch (e) { log(clean(e), 'err'); } };
$('pollSec').onchange = () => window.al.setPoll(+$('pollSec').value);
$('projOpen').onclick = async () => { try { await window.al.openProject(); await refreshAll(true); } catch (e) { log('Project: ' + clean(e), 'err'); } };
$('sendAll').onclick = async () => {
  try { const n = await window.al.pushAll(); log(n ? `Sent ${n} field${n === 1 ? '' : 's'} across all titles` : 'Everything already matches', n ? 'ok' : 'info'); }
  catch (e) { log(clean(e), 'err'); }
  refreshAll(true);
};
$('mapExport').onclick = async () => { try { const p = await window.al.exportMaps(); if (p) log('Saved ' + p, 'ok'); } catch (e) { log(clean(e), 'err'); } };
$('mapImport').onclick = async () => { try { await window.al.importMaps(); refreshAll(true); } catch (e) { log(clean(e), 'err'); } };
$('logClear').onclick = () => { $('log').innerHTML = ''; };

$('titleList').onclick = async e => {
  const c = e.target.closest('.tcard'); if (!c) return;
  S.sel = c.dataset.name; S.view = 'fields'; await refreshAll(true);
};
$('tableList').onclick = e => {
  const t = e.target.closest('.tbl'); if (!t) return;
  S.dataTable = t.dataset.table; S.view = 'data'; render();
};
$('tabs').onclick = e => { const b = e.target.closest('button'); if (b) { S.view = b.dataset.view; render(); } };

$('view').addEventListener('click', async e => {
  const id = e.target.id;
  if (e.target.dataset.dt) { S.dataTable = e.target.dataset.dt; return renderData(); }
  if (id === 'cAuto') {
    if (S.detail.rows.some(r => r.map.auto === false) &&
      !(await confirmBox('Auto-match again?', '<p>This replaces the links you set by hand on this title.</p>', 'Auto-match'))) return;
    try { await window.al.autoMatch({ name: S.sel, table: $('cTable').value, group: $('cGroup') ? $('cGroup').value : 'auto' }); }
    catch (err) { log(clean(err), 'err'); }
    return refreshAll(true);
  }
  if (id === 'cLive') {
    const on = !S.detail.cfg.live;
    log(on ? `${S.sel}: LIVE — changes in the data go straight to vMix` : `${S.sel}: live off`, on ? 'ok' : 'info');
    return setCfg({ live: on });
  }
  if (id === 'cSend') return sendTitle(S.sel, e.shiftKey);
  if (id === 'offUp' || id === 'offDn') return setCfg({ offset: Math.max(0, (+S.detail.cfg.offset || 0) + (id === 'offUp' ? 1 : -1)) });
});
$('view').addEventListener('change', async e => {
  const el = e.target;
  if (el.id === 'cTable' || el.id === 'cGroup') {
    if (S.detail.rows.some(r => r.map.auto === false) &&
      !(await confirmBox('Re-link this title?', '<p>This replaces the links you set by hand on this title.</p>', 'Re-link'))) return refreshAll(true);
    try { await window.al.autoMatch({ name: S.sel, table: $('cTable').value, group: el.id === 'cGroup' ? el.value : 'auto' }); }
    catch (err) { log(clean(err), 'err'); }
    return refreshAll(true);
  }
  if (el.id === 'cOffset') return setCfg({ offset: Math.max(0, parseInt(el.value, 10) || 0) });
  const tr = el.closest('tr[data-field]'); if (!tr || !el.dataset.k) return;
  const field = tr.dataset.field, row = S.detail.rows.find(r => r.field === field);
  let m = { ...row.map };
  const k = el.dataset.k;
  if (k === 'src') {
    const table = m.table || S.detail.cfg.table, t = tableOf(table);
    const firstCol = t ? (t.headers.find(h => h === m.col) || t.headers[0]) : '';
    if (el.value === 'cell') m = { src: 'cell', table, col: firstCol, row: +m.row || 1 };
    else if (el.value === 'key') m = { src: 'key', table, keyCol: t ? t.headers[0] : '', key: field.replace(/\.(Text|Source|Fill\.Bitmap|Bitmap)$/i, ''), col: t ? (t.headers[1] || t.headers[0]) : '' };
    else if (el.value === 'fixed') m = { src: 'fixed', value: row.value ?? row.current ?? '' };
    else m = { src: 'none' };
  } else if (k === 'row') m.row = Math.max(1, parseInt(el.value, 10) || 1);
  else m[k] = el.value;
  try { await window.al.setField({ name: S.sel, field, map: m }); } catch (err) { log(clean(err), 'err'); }
  refreshAll(true);
});

document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'r') { e.preventDefault(); $('srcRefresh').click(); }
  if (e.key === 'Escape' && !$('modal').hidden) $('mNo').click();
});

(async function init() {
  S.settings = await window.al.getSettings();
  try { const v = 'v' + await window.al.version(); $('appVer').textContent = v; $('updCur').textContent = v; } catch {}
  $('updAuto').checked = S.settings.autoUpdateCheck !== false;
  if ($('updAuto').checked) setTimeout(() => checkUpdates(false), 3000);
  const st = S.settings;
  $('vmAddr').value = st.vmixAddress || '127.0.0.1';
  $('pollSec').value = String(st.pollSec ?? 10);
  if (st.pollSec == null) window.al.setPoll(10);
  log('AutoLink ready.');
  if (st.lastSource) {
    if (st.lastSource.kind !== 'file') $('srcUrl').value = st.lastSource.ref;
    try { S.source = await window.al.loadSource(st.lastSource); }
    catch (e) { log('Could not reload last data: ' + clean(e), 'warn'); }
  }
  if (st.lastProject) { try { await window.al.openProject(st.lastProject); } catch { /* moved or deleted */ } }
  if (st.vmixAddress) { try { await window.al.connect(st.vmixAddress); } catch (e) { log('vMix not reachable yet: ' + clean(e), 'warn'); } }
  refreshAll(true);
})();
