'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, net } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { readWorkbook, readXlsx } = require('./src/xlsx');
const { workbookToTables, parseJsonText, gsheetId } = require('./src/sources');
const { readProject } = require('./src/project');
const { Vmix } = require('./src/vmix');
const matcher = require('./src/matcher');
const updater = require('./src/updater');

let win;
let vmix = null, vmixState = null, vmixTimer = null, vmixOk = false;
let source = null;            // { kind, ref, label, tables, at }
let project = null;           // offline titles from a .vmix / .vmixZip
let srcTimer = null, watched = null, pushing = false;

const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() { try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')); } catch { return {}; } }
function saveSettings(s) { try { fs.writeFileSync(settingsPath(), JSON.stringify(s, null, 2)); } catch {} }
function patchSettings(p) { const s = { ...loadSettings(), ...p }; saveSettings(s); return s; }
function send(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }
function log(level, msg) { send('log', { level, msg }); }

function createWindow() {
  win = new BrowserWindow({
    width: 1480, height: 900, minWidth: 1100, minHeight: 680,
    backgroundColor: '#06080C', title: 'AB LIVE AutoLink',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => { clearInterval(vmixTimer); clearInterval(srcTimer); app.quit(); });

// ================= titles & mappings =================
// A "title" is keyed by its name so a mapping made from a project file (offline) carries over to live vMix.
function titleList() {
  const out = [];
  const seen = new Set();
  for (const t of (vmixState && vmixState.titles) || []) {
    out.push({ name: t.title, key: t.key, number: t.number, type: t.type, live: true, fields: t.fields });
    seen.add(t.title);
  }
  for (const t of (project && project.titles) || []) {
    if (seen.has(t.title)) continue;
    out.push({ name: t.title, key: t.key, number: t.number, type: 'GT', live: false, fields: t.fields });
  }
  return out;
}
function getMaps() { return loadSettings().maps || {}; }
function setMap(name, cfg) { const maps = getMaps(); maps[name] = cfg; patchSettings({ maps }); return cfg; }

// Ensures every field has a mapping entry; new fields get auto-matched against the current source.
function mappingFor(t) {
  const maps = getMaps();
  let cfg = maps[t.name];
  const names = t.fields.map(f => f.name);
  if (!cfg) {
    cfg = { table: null, group: null, groupChoice: 'auto', offset: 0, live: false, map: {} };
    if (source) { const r = matcher.autoMatch(names, source.tables); cfg.table = r.table; cfg.group = r.group; cfg.map = r.map; }
    else cfg.map = Object.fromEntries(names.map(n => [n, { src: 'none', auto: true }]));
    return setMap(t.name, cfg);
  }
  // Re-match by itself when nothing useful is linked yet (opened before any data was loaded, or an earlier
  // match found nothing), or when the data no longer has the table it was linked to — unless links were set by hand.
  const manual = Object.values(cfg.map).some(m => m.auto === false);
  const empty = Object.values(cfg.map).every(m => m.src === 'none');
  const lost = cfg.table && !source?.tables.some(x => x.name === cfg.table);
  if (source && !manual && (empty || lost)) {
    const r = matcher.autoMatch(names, source.tables);
    if (r.hits || lost) { Object.assign(cfg, { table: r.table, group: r.group, groupChoice: 'auto', map: r.map }); return setMap(t.name, cfg); }
  }
  let changed = false;
  for (const n of names) {
    if (!cfg.map[n]) {
      const tb = source && (source.tables.find(x => x.name === cfg.table) || source.tables[0]);
      cfg.map[n] = tb ? matcher.matchTable([n], tb).map[n] : { src: 'none', auto: true };
      changed = true;
    }
  }
  return changed ? setMap(t.name, cfg) : cfg;
}

function preview(t, cfg) {
  const tables = source ? source.tables : [];
  return t.fields.map(f => {
    const m = cfg.map[f.name] || { src: 'none' };
    const v = matcher.resolve(m, tables, cfg.offset);
    return { field: f.name, kind: f.kind, current: f.value, value: v, where: matcher.describe(m, cfg.offset), map: m,
      status: v === null ? (m.src === 'none' ? 'skip' : 'nodata') : (v === f.value ? 'same' : 'change') };
  });
}

// ================= sending to vMix =================
async function pushTitle(name, { force = false, quiet = false } = {}) {
  if (!vmix || !vmixOk) throw new Error('Not connected to vMix');
  await refreshVmix();
  const t = titleList().find(x => x.name === name && x.live);
  if (!t) throw new Error(`"${name}" isn't in the open vMix project`);
  const cfg = mappingFor(t);
  const want = matcher.resolveAll(cfg.map, source ? source.tables : [], cfg.offset);
  const cur = Object.fromEntries(t.fields.map(f => [f.name, f.value]));
  const todo = Object.fromEntries(Object.entries(want).filter(([k, v]) => k in cur && (force || cur[k] !== v)));
  const n = await vmix.setFields(t.key, todo);
  if (n || !quiet) log(n ? 'ok' : 'info', `${name}: ${n ? `${n} field${n === 1 ? '' : 's'} updated` : 'already up to date'}`);
  await refreshVmix();
  return n;
}

let pushAgain = false;
async function pushLive() {
  if (!vmixOk || !source) return;
  if (pushing) { pushAgain = true; return; }          // data changed mid-send: go round again when this one finishes
  pushing = true;
  try {
    do {
      pushAgain = false;
      const maps = getMaps();
      for (const t of titleList().filter(x => x.live && maps[x.name] && maps[x.name].live)) {
        try { await pushTitle(t.name, { quiet: true }); } catch (e) { log('err', `${t.name}: ${e.message}`); }
      }
    } while (pushAgain);
  } finally { pushing = false; }
}

// ================= vMix connection =================
async function refreshVmix() {
  if (!vmix) return null;
  try {
    vmixState = await vmix.refresh();
    if (!vmixOk) { vmixOk = true; log('ok', `Connected to vMix ${vmixState.version} (${vmixState.edition}) at ${vmix.label}`); }
  } catch (e) {
    if (vmixOk) log('err', `Lost vMix at ${vmix.label}: ${e.message}`);
    vmixOk = false;
  }
  send('vmix:status', { connected: vmixOk, address: vmix.label, version: vmixState && vmixState.version });
  return vmixState;
}

ipcMain.handle('vmix:connect', async (e, address) => {
  clearInterval(vmixTimer);
  vmix = new Vmix(address); vmixOk = false; vmixState = null;
  patchSettings({ vmixAddress: address });
  try { vmixState = await vmix.refresh(); vmixOk = true; }
  catch (err) { send('vmix:status', { connected: false, address: vmix.label }); throw err; }
  log('ok', `Connected to vMix ${vmixState.version} (${vmixState.edition}) at ${vmix.label} — ${vmixState.titles.length} title input${vmixState.titles.length === 1 ? '' : 's'}`);
  vmixTimer = setInterval(async () => { await refreshVmix(); send('titles:changed'); }, 2000);
  send('vmix:status', { connected: true, address: vmix.label, version: vmixState.version });
  return { version: vmixState.version, edition: vmixState.edition };
});
ipcMain.handle('vmix:disconnect', () => {
  clearInterval(vmixTimer); vmix = null; vmixOk = false; vmixState = null;
  send('vmix:status', { connected: false });
  log('info', 'Disconnected from vMix');
});

// ================= sources =================
function setSource(s) {
  const changed = !source || JSON.stringify(source.tables) !== JSON.stringify(s.tables);
  source = { ...s, at: Date.now() };
  send('source:update', sourceSummary());
  if (changed) pushLive();
  return sourceSummary();
}
function sourceSummary() {
  return source && { kind: source.kind, ref: source.ref, label: source.label, at: source.at,
    tables: source.tables.map(t => ({ name: t.name, headers: t.headers, rows: t.rows.length })) };
}

async function fetchGsheet(url) {
  const id = gsheetId(url);
  if (!id) throw new Error('That doesn\'t look like a Google Sheets link');
  const res = await net.fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`, { redirect: 'follow', cache: 'no-store' });
  if (!res.ok) throw new Error(`Google returned ${res.status} — check the link and sharing settings`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (/text\/html/.test(res.headers.get('content-type') || '') || buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error('Google asked for a sign-in. Share the sheet as "Anyone with the link → Viewer".');
  }
  return workbookToTables(readXlsx(buf));
}
async function fetchJsonUrl(url) {
  if (!/^https?:\/\//i.test(url)) throw new Error('JSON link must start with http:// or https://');
  const res = await net.fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`);
  return parseJsonText(await res.text(), 'data');
}
function readLocal(file) {
  if (/\.json$/i.test(file)) return parseJsonText(fs.readFileSync(file, 'utf8'), path.basename(file, '.json'));
  return workbookToTables(readWorkbook(file));
}

async function loadSource(kind, ref) {
  let tables, label;
  if (kind === 'file') { tables = readLocal(ref); label = path.basename(ref); }
  else if (kind === 'gsheet') { tables = await fetchGsheet(ref); label = 'Google Sheet'; }
  else if (kind === 'json') { tables = await fetchJsonUrl(ref); label = new URL(ref).host; }
  else throw new Error('Unknown source');
  return { kind, ref, label, tables };
}

function startWatching(kind, ref) {
  clearInterval(srcTimer); srcTimer = null;
  if (watched) { fs.unwatchFile(watched); watched = null; }
  if (kind === 'file') {
    watched = ref;
    fs.watchFile(ref, { interval: 1000 }, async () => {
      try { setSource(await loadSource(kind, ref)); log('info', `${path.basename(ref)} changed — reloaded`); }
      catch (e) { log('warn', `Couldn't reload ${path.basename(ref)}: ${e.message}`); }
    });
  }
  const sec = +loadSettings().pollSec || 0;
  if (kind !== 'file' && sec > 0) {
    srcTimer = setInterval(async () => {
      try { setSource(await loadSource(kind, ref)); }
      catch (e) { log('warn', `Refresh failed: ${e.message}`); }
    }, sec * 1000);
  }
}

ipcMain.handle('source:load', async (e, { kind, ref }) => {
  const s = await loadSource(kind, ref);
  patchSettings({ lastSource: { kind, ref } });
  startWatching(kind, ref);
  log('ok', `Loaded ${s.label}: ${s.tables.map(t => `${t.name} (${t.rows.length} rows)`).join(', ') || 'no tables'}`);
  return setSource(s);
});
ipcMain.handle('source:openFile', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Open data file',
    filters: [{ name: 'Excel, CSV or JSON', extensions: ['xlsx', 'xlsm', 'csv', 'txt', 'json'] }, { name: 'All files', extensions: ['*'] }],
    properties: ['openFile']
  });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});
ipcMain.handle('source:refresh', async () => {
  if (!source) throw new Error('No source loaded');
  return setSource(await loadSource(source.kind, source.ref));
});
ipcMain.handle('source:poll', (e, sec) => { patchSettings({ pollSec: +sec || 0 }); if (source) startWatching(source.kind, source.ref); });
ipcMain.handle('source:table', (e, name) => {
  const t = source && source.tables.find(x => x.name === name);
  return t ? { name: t.name, headers: t.headers, rows: t.rows.slice(0, 200) } : null;
});

// ================= project file (offline) =================
ipcMain.handle('project:open', async (e, p) => {
  let file = p;
  if (!file) {
    const r = await dialog.showOpenDialog(win, {
      title: 'Open vMix project', filters: [{ name: 'vMix project', extensions: ['vmix', 'vmixZip'] }], properties: ['openFile']
    });
    if (r.canceled || !r.filePaths[0]) return null;
    file = r.filePaths[0];
  }
  project = readProject(file);
  patchSettings({ lastProject: file });
  log('ok', `Opened ${project.name}: ${project.titles.length} title input${project.titles.length === 1 ? '' : 's'}, ${project.titles.reduce((a, t) => a + t.fields.length, 0)} fields`);
  send('titles:changed');
  return { name: project.name, titles: project.titles.length };
});

// ================= titles UI =================
ipcMain.handle('titles:list', () => {
  return titleList().map(t => {
    const cfg = mappingFor(t);
    const pv = preview(t, cfg);
    return { name: t.name, number: t.number, type: t.type, live: t.live, fields: t.fields.length,
      matched: pv ? pv.filter(x => x.map.src !== 'none').length : 0,
      changes: pv ? pv.filter(x => x.status === 'change').length : 0,
      autoLive: !!(cfg && cfg.live), table: cfg && cfg.table };
  });
});
ipcMain.handle('title:get', (e, name) => {
  const t = titleList().find(x => x.name === name);
  if (!t) return null;
  const cfg = mappingFor(t);
  const tb = source && source.tables.find(x => x.name === cfg.table);
  return { name: t.name, key: t.key, live: t.live, number: t.number, cfg, groups: tb ? matcher.groupsOf(tb) : [], rows: preview(t, cfg) };
});
// group: 'auto' (pick the best column group), '*' (any column), or a prefix like 'lb'
ipcMain.handle('title:automatch', (e, { name, table, group = 'auto' }) => {
  const t = titleList().find(x => x.name === name);
  if (!t || !source) throw new Error(source ? 'Title not found' : 'Load a data source first');
  const g = group === 'auto' ? undefined : group === '*' ? '' : group;
  const r = matcher.autoMatch(t.fields.map(f => f.name), source.tables, table || null, g);
  const cfg = mappingFor(t);
  Object.assign(cfg, { table: r.table, group: r.group, groupChoice: group, map: r.map });
  setMap(name, cfg);
  const gtxt = r.group ? ` (${r.group.toUpperCase()}_ columns)` : '';
  log(r.hits ? 'ok' : 'warn', `${name}: auto-matched ${r.hits}/${r.total} fields to "${r.table}"${gtxt}`);
  if (cfg.live) pushLive();
  return r;
});
ipcMain.handle('title:setField', (e, { name, field, map }) => {
  const t = titleList().find(x => x.name === name);
  if (!t) throw new Error('Title not found');
  const cfg = mappingFor(t);
  cfg.map[field] = { ...map, auto: false };
  setMap(name, cfg);
  if (cfg.live) pushLive();
});
ipcMain.handle('title:setCfg', (e, { name, patch }) => {
  const t = titleList().find(x => x.name === name);
  if (!t) throw new Error('Title not found');
  const cfg = { ...mappingFor(t), ...patch };
  setMap(name, cfg);
  if (cfg.live) pushLive();
  return cfg;
});
ipcMain.handle('title:push', (e, { name, force }) => pushTitle(name, { force }));
ipcMain.handle('title:pushAll', async () => {
  let n = 0;
  for (const t of titleList().filter(x => x.live)) {
    const cfg = getMaps()[t.name];
    if (cfg && Object.values(cfg.map).some(m => m.src !== 'none')) n += await pushTitle(t.name);
  }
  return n;
});
ipcMain.handle('maps:export', async () => {
  const r = await dialog.showSaveDialog(win, { defaultPath: 'autolink-mappings.json' });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, JSON.stringify({ app: 'AB LIVE AutoLink', version: app.getVersion(), maps: getMaps() }, null, 2));
  shell.showItemInFolder(r.filePath);
  return r.filePath;
});
ipcMain.handle('maps:import', async () => {
  const r = await dialog.showOpenDialog(win, { filters: [{ name: 'AutoLink mappings', extensions: ['json'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const data = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
  if (!data || typeof data.maps !== 'object') throw new Error('Not an AutoLink mappings file');
  patchSettings({ maps: { ...getMaps(), ...data.maps } });
  log('ok', `Imported mappings for ${Object.keys(data.maps).length} title(s)`);
  return Object.keys(data.maps).length;
});

// ================= app / updates =================
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('settings:get', () => loadSettings());
ipcMain.handle('settings:set', (e, patch) => patchSettings(patch));
ipcMain.handle('open:url', (e, url) => {
  if (/^https:\/\/(github\.com|docs\.google\.com)\//.test(String(url))) shell.openExternal(url);
});

let lastCheck = null, updating = false;
ipcMain.handle('upd:check', async () => {
  lastCheck = await updater.checkLatest((u, o) => net.fetch(u, o), app.getVersion());
  return lastCheck;
});
ipcMain.handle('upd:install', async () => {
  if (updating) throw new Error('Update already in progress');
  const info = lastCheck || await updater.checkLatest((u, o) => net.fetch(u, o), app.getVersion());
  if (!info.newer) throw new Error('Already on the latest version');
  if (!info.asset) { shell.openExternal(info.url); throw new Error('No download for this platform in the release — opened the release page instead'); }
  updating = true;
  try {
    const dest = path.join(os.tmpdir(), info.asset.name.replace(/[^\w.\-]+/g, '_'));
    await updater.download((u, o) => net.fetch(u, o), info.asset.url, dest, p => send('upd:progress', p));
    const r = updater.install(dest, app, info.flavour);
    if (r.mode === 'restart') setTimeout(() => app.quit(), 400); else shell.openPath(dest);
    return r;
  } finally { updating = false; }
});
