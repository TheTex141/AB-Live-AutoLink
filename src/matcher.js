// Auto-matching vMix title fields to table data.
//
// A field's base name (without ".Text"/".Source") is matched like this, first hit wins:
//   1. Key/value table  – a row whose first column equals the field name  ("PLAYER 1" | "Alex")
//   2. Column + number  – "PLAYER 3", "Player_3", "3 PLAYER", "Team3Name" → column "Player", data row 3
//   3. Column only      – "Headline" → column "Headline", data row 1
// Column names are compared loosely: case, spaces and punctuation are ignored, common synonyms
// (pos/position/place/rank, player/name, ...) count as equal, and a unique prefix is accepted.
//
// Mapping shapes (per field):
//   { src:'cell',  table, col, row }          row is 1-based within the data rows (row offset is added on top)
//   { src:'key',   table, keyCol, key, col }  looks the key up every refresh, so row order doesn't matter
//   { src:'fixed', value }                    always this text
//   { src:'none' }                            leave the field alone
'use strict';

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const ALIASES = [
  ['pos', 'position', 'place', 'placing', 'rank', 'ranking', 'no', 'num', 'number'],
  ['player', 'name', 'playername', 'runner', 'competitor', 'contestant', 'person', 'fullname'],
  ['team', 'teamname', 'club', 'side'],
  ['time', 'besttime', 'laptime', 'result'],
  ['score', 'points', 'pts'],
  ['title', 'headline', 'heading'],
  ['subtitle', 'description', 'desc', 'strap', 'role', 'job', 'jobtitle'],
  ['image', 'photo', 'picture', 'logo', 'pic', 'img', 'headshot']
];
const aliasOf = {};
ALIASES.forEach((g, i) => g.forEach(w => { aliasOf[w] = i; }));

function fieldBase(field) {
  return String(field).replace(/\.(Text|Source|Fill\.Color|Color|Visible)$/i, '').trim();
}

// "PLAYER 3" → { name:'PLAYER', n:3 }
function splitNumbered(base) {
  let m = base.match(/^(.*?\D)[\s_#.\-]*(\d+)$/);
  if (m && m[1].trim()) return { name: m[1].replace(/[\s_#.\-]+$/, ''), n: +m[2] };
  m = base.match(/^(\d+)[\s_#.\-]*(\D.*)$/);
  if (m) return { name: m[2], n: +m[1] };
  m = base.match(/^(\D+?)[\s_#.\-]*(\d+)[\s_#.\-]*(\D.*)$/);
  if (m) return { name: `${m[1]} ${m[3]}`, n: +m[2] };
  return null;
}

function headerKeys(h) {
  const full = norm(h);
  const last = norm(String(h).split(/[.\]]/).filter(Boolean).pop());   // "players[0].name" → "name"
  return full === last ? [full] : [full, last];
}

// Finds the column for a field name. Returns the header string or null.
function columnFor(name, headers) {
  const n = norm(name);
  if (!n) return null;
  const keyed = headers.map(h => ({ h, keys: headerKeys(h) }));
  let hit = keyed.find(x => x.keys.includes(n));
  if (hit) return hit.h;
  if (aliasOf[n] != null) {
    hit = keyed.find(x => x.keys.some(k => aliasOf[k] === aliasOf[n]));
    if (hit) return hit.h;
  }
  if (n.length >= 3) {
    const pre = keyed.filter(x => x.keys.some(k => k.length >= 3 && (k.startsWith(n) || n.startsWith(k))));
    if (pre.length === 1) return pre[0].h;
  }
  return null;
}

function keyIndex(table) {
  if (!table || table.headers.length < 2) return null;
  const idx = new Map();
  table.rows.forEach((r, i) => { const k = norm(r[0]); if (k && !idx.has(k)) idx.set(k, i); });
  return idx.size ? idx : null;
}
function valueColumn(table) {
  return columnFor('value', table.headers.slice(1)) || columnFor('text', table.headers.slice(1)) || table.headers[1];
}

function matchField(field, table, zeroBased) {
  const base = fieldBase(field);
  const ki = keyIndex(table);
  if (ki && ki.has(norm(base))) {
    return { src: 'key', table: table.name, keyCol: table.headers[0], key: base, col: valueColumn(table), auto: true };
  }
  const sp = splitNumbered(base);
  if (sp) {
    const col = columnFor(sp.name, table.headers);
    if (col) return { src: 'cell', table: table.name, col, row: zeroBased ? sp.n + 1 : sp.n, auto: true };
  }
  const col = columnFor(base, table.headers);
  if (col) return { src: 'cell', table: table.name, col, row: 1, auto: true };
  return { src: 'none', auto: true };
}

// Match every field of a title against one table. Field numbering that starts at 0 is detected.
function matchTable(fields, table) {
  const nums = fields.map(f => splitNumbered(fieldBase(f))).filter(Boolean).map(x => x.n);
  const zeroBased = nums.length > 0 && Math.min(...nums) === 0;
  const map = {};
  let hits = 0;
  for (const f of fields) {
    map[f] = matchField(f, table, zeroBased);
    if (map[f].src !== 'none') hits++;
  }
  return { table: table.name, map, hits, total: fields.length };
}

// Pick the table that matches the most fields (or the one asked for).
function autoMatch(fields, tables, preferTable) {
  const pool = preferTable ? tables.filter(t => t.name === preferTable) : tables;
  let best = null;
  for (const t of pool) {
    const r = matchTable(fields, t);
    if (!best || r.hits > best.hits) best = r;
  }
  return best || { table: null, map: Object.fromEntries(fields.map(f => [f, { src: 'none', auto: true }])), hits: 0, total: fields.length };
}

// Value for one mapping. Returns null when the field should be left alone,
// '' when the mapped cell is empty or past the end of the data (clears the field).
function resolve(m, tables, offset = 0) {
  if (!m || m.src === 'none') return null;
  if (m.src === 'fixed') return String(m.value ?? '');
  const t = tables.find(x => x.name === m.table);
  if (!t) return null;
  const ci = t.headers.indexOf(m.col);
  if (ci < 0) return null;
  if (m.src === 'key') {
    const ki = t.headers.indexOf(m.keyCol);
    const r = t.rows.find(row => norm(row[ki < 0 ? 0 : ki]) === norm(m.key));
    return r ? String(r[ci] ?? '') : '';
  }
  const r = t.rows[(+m.row || 1) - 1 + (+offset || 0)];
  return r ? String(r[ci] ?? '') : '';
}

function resolveAll(map, tables, offset) {
  const out = {};
  for (const [f, m] of Object.entries(map || {})) {
    const v = resolve(m, tables, offset);
    if (v !== null) out[f] = v;
  }
  return out;
}

// Short human description of where a field's value comes from.
function describe(m, offset = 0) {
  if (!m || m.src === 'none') return '—';
  if (m.src === 'fixed') return `"${m.value}"`;
  if (m.src === 'key') return `${m.table} › ${m.key} › ${m.col}`;
  const r = (+m.row || 1) + (+offset || 0);
  return `${m.table} › ${m.col} › row ${r}`;
}

module.exports = { norm, fieldBase, splitNumbered, columnFor, matchField, matchTable, autoMatch, resolve, resolveAll, describe };
