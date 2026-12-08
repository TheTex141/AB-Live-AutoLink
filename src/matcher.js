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
  return String(field).replace(/\.(Text|Source|Fill\.Bitmap|Bitmap|Fill\.Color|Color|Visible)$/i, '').trim();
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

// "LB_BestTime" → ['lb','best','time'];  "players[0].name" → ['players','0','name']
function tokens(h) {
  return String(h || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}
// Every way to read a header as <group prefix> + <column name>:
// LB_BestTime → { prefix:'',  name:'lbbesttime' }, { prefix:'lb', name:'besttime' }, { prefix:'lb_best', name:'time' }
function readings(h) {
  const t = tokens(h), out = [];
  for (let k = 0; k < t.length; k++) out.push({ prefix: t.slice(0, k).join('_'), name: t.slice(k).join(''), k });
  return out;
}
// 3 = same name, 2 = synonym, 1 = one is the start of the other, 0 = no match
function quality(colName, n) {
  if (!colName || !n) return 0;
  if (colName === n) return 3;
  if (aliasOf[colName] != null && aliasOf[colName] === aliasOf[n]) return 2;
  if (colName.length >= 3 && n.length >= 3 && (colName.startsWith(n) || n.startsWith(colName))) return 1;
  return 0;
}
// All the ways a field name could map onto the headers, best first.
function candidates(name, headers) {
  const n = norm(name), out = [];
  headers.forEach((h, i) => {
    for (const r of readings(h)) {
      const q = quality(r.name, n);
      if (q) out.push({ h, i, prefix: r.prefix, q, k: r.k });
    }
  });
  return out.sort((a, b) => b.q - a.q || a.k - b.k || a.i - b.i);
}

// Finds the column for a field name (any group). Returns the header string or null.
function columnFor(name, headers, prefix) {
  let c = candidates(name, headers);
  if (prefix) c = c.filter(x => inGroup(x.prefix, prefix));
  if (!c.length) return null;
  // a bare "starts with" match only counts if it's the only one
  if (c[0].q === 1 && new Set(c.filter(x => x.q === 1).map(x => x.h)).size > 1) return null;
  return c[0].h;
}

// '' = any column; 'lb' = LB_Name, LB_BestTime (prefix 'lb' or 'lb_best')
const inGroup = (prefix, g) => !g || prefix === g || prefix.startsWith(g + '_');

const LIST_PREFIX = /^(lb|leaderboard|board|standings?|results?|rankings?|table|list|top)$/;

// Column groups in a table, e.g. LB_Name/LB_BestTime/LB_Position → 'lb', C_NAME/C_TIME → 'c'.
function groupsOf(table) {
  const seen = new Map();
  for (const h of table.headers) for (const r of readings(h)) if (r.prefix && !r.prefix.includes('_')) seen.set(r.prefix, (seen.get(r.prefix) || 0) + 1);
  return [...seen].filter(([, n]) => n >= 2).map(([g]) => g);
}

// Pick the column group that suits a set of numbered names (PLAYER, TIME, Pos …) best:
// most names matched → most rows where all of them have data (a list, not a single current value)
// → a leaderboard-style prefix → best name matches.
function pickGroup(names, table, maxN) {
  const options = ['', ...groupsOf(table)];
  let best = null;
  for (const g of options) {
    const cols = {};
    let qsum = 0;
    for (const n of names) {
      const c = candidates(n, table.headers).filter(x => inGroup(x.prefix, g))[0];
      if (c) { cols[n] = c.h; qsum += c.q; }
    }
    const matched = Object.keys(cols).length;
    if (!matched) continue;
    const idx = Object.values(cols).map(h => table.headers.indexOf(h));
    let depth = 0;
    for (let r = 0; r < Math.min(table.rows.length, maxN || table.rows.length); r++) if (idx.every(i => String(table.rows[r][i] ?? '').trim())) depth++;
    const score = [matched, depth >= 2 ? depth : 0, LIST_PREFIX.test(g) ? 1 : 0, qsum, g === '' ? 1 : 0];
    if (!best || cmp(score, best.score) > 0) best = { group: g, cols, score };
  }
  return best;
}
function cmp(a, b) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; }

function keyIndex(table) {
  if (!table || table.headers.length < 2) return null;
  const idx = new Map();
  table.rows.forEach((r, i) => { const k = norm(r[0]); if (k && !idx.has(k)) idx.set(k, i); });
  return idx.size ? idx : null;
}
function valueColumn(table) {
  return columnFor('value', table.headers.slice(1)) || columnFor('text', table.headers.slice(1)) || table.headers[1];
}

function keyMatch(base, table, ki) {
  if (ki && ki.has(norm(base))) return { src: 'key', table: table.name, keyCol: table.headers[0], key: base, col: valueColumn(table), auto: true };
  return null;
}

// Match every field of a title against one table.
//   group: undefined = choose automatically, '' = ignore column prefixes, 'lb' = only LB_… columns for numbered fields
function matchTable(fields, table, group) {
  const parsed = fields.map(f => ({ f, base: fieldBase(f), sp: splitNumbered(fieldBase(f)) }));
  const nums = parsed.filter(p => p.sp).map(p => p.sp.n);
  const zeroBased = nums.length > 0 && Math.min(...nums) === 0;
  const maxN = nums.length ? Math.max(...nums) + (zeroBased ? 1 : 0) : 0;
  const ki = keyIndex(table);

  // numbered names (PLAYER, TIME, Pos) are placed as one set so they come from the same column group
  const names = [...new Set(parsed.filter(p => p.sp && !(ki && ki.has(norm(p.base)))).map(p => p.sp.name))];
  let chosen = null;
  if (names.length) {
    if (group == null) chosen = pickGroup(names, table, maxN);
    else {
      const cols = {};
      for (const n of names) { const h = columnFor(n, table.headers, group) || columnFor(n, table.headers); if (h) cols[n] = h; }
      chosen = { group, cols };
    }
  }
  const map = {};
  let hits = 0;
  for (const p of parsed) {
    let m = keyMatch(p.base, table, ki);
    if (!m && p.sp) {
      const col = (chosen && chosen.cols[p.sp.name]) || columnFor(p.sp.name, table.headers);
      if (col) m = { src: 'cell', table: table.name, col, row: zeroBased ? p.sp.n + 1 : p.sp.n, auto: true };
    }
    if (!m) {
      const col = columnFor(p.base, table.headers);
      if (col) m = { src: 'cell', table: table.name, col, row: 1, auto: true };
    }
    map[p.f] = m || { src: 'none', auto: true };
    if (m) hits++;
  }
  return { table: table.name, group: chosen ? chosen.group : null, groups: groupsOf(table), map, hits, total: fields.length };
}

// Pick the table that matches the most fields (or the one asked for).
function autoMatch(fields, tables, preferTable, group) {
  const pool = preferTable ? tables.filter(t => t.name === preferTable) : tables;
  let best = null;
  for (const t of pool) {
    const r = matchTable(fields, t, preferTable ? group : undefined);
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

module.exports = { norm, tokens, fieldBase, splitNumbered, columnFor, groupsOf, matchTable, autoMatch, resolve, resolveAll, describe };
