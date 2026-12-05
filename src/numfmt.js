// Excel number-format renderer: turns a raw cell number + its format code into the text the sheet shows.
// Covers what leaderboards/rundowns use: times (incl. elapsed [h]:mm:ss and .00 fractions), dates,
// decimals, thousands separators, percentages, literal text. Unknown formats fall back to the plain number.
'use strict';

const BUILTIN = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00',
  12: '# ?/?', 13: '# ??/??', 14: 'dd/mm/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy',
  18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'dd/mm/yyyy h:mm',
  37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@'
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function general(n) { return String(Math.round(n * 1e6) / 1e6); }

function splitSections(code) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === '"') q = !q;
    if (c === '\\' && !q) { cur += c + (code[i + 1] || ''); i++; continue; }
    if (c === ';' && !q) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

function tokenize(code) {
  const t = [];
  for (let i = 0; i < code.length;) {
    const c = code[i], rest = code.slice(i), low = rest.toLowerCase();
    let m;
    if (c === '"') { const j = code.indexOf('"', i + 1); t.push({ lit: code.slice(i + 1, j < 0 ? undefined : j) }); i = j < 0 ? code.length : j + 1; continue; }
    if (c === '\\') { t.push({ lit: code[i + 1] || '' }); i += 2; continue; }
    if (c === '_') { t.push({ lit: ' ' }); i += 2; continue; }
    if (c === '*') { i += 2; continue; }
    if ((m = low.match(/^\[(h+|m+|s+)\]/))) { t.push({ el: m[1][0], w: m[1].length }); i += m[0].length; continue; }
    if (c === '[') { const j = code.indexOf(']', i); i = j < 0 ? code.length : j + 1; continue; }   // [Red], [$-409]
    if ((m = low.match(/^(am\/pm|a\/p)/))) { t.push({ ampm: m[1] }); i += m[0].length; continue; }
    if ((m = low.match(/^(y+|m+|d+|h+|s+)/))) { t.push({ dt: m[1][0], w: m[1].length }); i += m[0].length; continue; }
    if ((m = rest.match(/^\.(0+)/)) && t.some(x => x.dt === 's' || x.el === 's')) { t.push({ frac: m[1].length }); i += m[0].length; continue; }
    if ((m = rest.match(/^[#0?,.%Ee+\-]+/)) && /[#0?]/.test(m[0])) { t.push({ num: m[0] }); i += m[0].length; continue; }
    t.push({ lit: c }); i++;
  }
  // m after h, or m before s → minutes
  const parts = t.filter(x => x.dt || x.el);
  for (let k = 0; k < parts.length; k++) {
    const x = parts[k];
    if (x.dt !== 'm') continue;
    const prev = parts[k - 1], next = parts[k + 1];
    if ((prev && (prev.dt === 'h' || prev.el === 'h')) || (next && (next.dt === 's' || next.el === 's'))) x.dt = 'M';
  }
  return t;
}

const pad = (n, w) => String(n).padStart(w, '0');

function fmtDate(n, toks) {
  const fracTok = toks.find(x => x.frac);
  const fracDigits = fracTok ? fracTok.frac : 0;
  const unit = fracDigits ? 1000 / 10 ** fracDigits : 1000;     // round to the shown precision
  let ms = Math.round((n * 86400000) / unit) * unit;
  const hasAmPm = toks.some(x => x.ampm);
  const negative = ms < 0; ms = Math.abs(ms);
  const totalSec = Math.floor(ms / 1000), sub = ms - totalSec * 1000;
  const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(ms / 86400000) * 86400000);
  const sod = totalSec % 86400;
  const H = Math.floor(sod / 3600), Mi = Math.floor((sod % 3600) / 60), S = sod % 60;
  let out = negative ? '-' : '';
  for (const x of toks) {
    if (x.lit != null) out += x.lit;
    else if (x.num) out += x.num;
    else if (x.el) {
      const v = x.el === 'h' ? Math.floor(totalSec / 3600) : x.el === 'm' ? Math.floor(totalSec / 60) : totalSec;
      out += pad(v, x.w);
    } else if (x.frac) out += '.' + pad(Math.round(sub / unit), x.frac);
    else if (x.ampm) out += x.ampm === 'a/p' ? (H < 12 ? 'a' : 'p') : (H < 12 ? 'AM' : 'PM');
    else if (x.dt === 'y') out += x.w <= 2 ? pad(date.getUTCFullYear() % 100, 2) : date.getUTCFullYear();
    else if (x.dt === 'm') out += x.w >= 4 ? MONTHS[date.getUTCMonth()] : x.w === 3 ? MONTHS[date.getUTCMonth()].slice(0, 3) : pad(date.getUTCMonth() + 1, x.w);
    else if (x.dt === 'd') out += x.w >= 4 ? DAYS[date.getUTCDay()] : x.w === 3 ? DAYS[date.getUTCDay()].slice(0, 3) : pad(date.getUTCDate(), x.w);
    else if (x.dt === 'h') { const h = hasAmPm ? (H % 12 || 12) : H; out += pad(h, Math.min(x.w, 2)); }
    else if (x.dt === 'M') out += pad(Mi, Math.min(x.w, 2));
    else if (x.dt === 's') out += pad(S, Math.min(x.w, 2));
  }
  return out;
}

function fmtNumber(n, pattern) {
  if (/E[+-]/i.test(pattern)) {
    const d = ((pattern.split(/E/i)[0].split('.')[1]) || '').replace(/[^0?#]/g, '').length;
    return n.toExponential(d).toUpperCase().replace(/E\+?(-?)(\d)$/, 'E+$1$2'.replace('+-', '-'));
  }
  let v = n;
  if (pattern.includes('%')) v *= 100;
  let p = pattern.replace(/%/g, '');
  while (/,$/.test(p)) { v /= 1000; p = p.slice(0, -1); }               // trailing comma scales by 1000
  const [ip, dp = ''] = p.split('.');
  const minDec = (dp.match(/0/g) || []).length, maxDec = dp.replace(/[^0#?]/g, '').length;
  let s = Math.abs(v).toFixed(maxDec);
  if (maxDec > minDec) s = s.replace(new RegExp(`0{0,${maxDec - minDec}}$`), '').replace(/\.$/, '');
  let [i, d] = s.split('.');
  const minInt = (ip.match(/0/g) || []).length;
  if (i === '0' && minInt === 0) i = '';
  i = i.padStart(minInt, '0');
  if (ip.includes(',')) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (v < 0 ? '-' : '') + i + (d ? '.' + d : '') + (pattern.includes('%') ? '%' : '');
}

function format(num, code) {
  if (typeof num !== 'number' || !isFinite(num)) return String(num);
  if (!code || /^general$/i.test(code) || code === '@') return general(num);
  const secs = splitSections(code);
  let sec = secs[0], n = num;
  if (num < 0 && secs.length > 1) { sec = secs[1]; n = -num; }
  else if (num === 0 && secs.length > 2) sec = secs[2];
  if (/^general$/i.test(sec.trim())) return general(n);
  try {
    const toks = tokenize(sec);
    if (toks.some(x => x.dt || x.el)) return fmtDate(n, toks);
    let out = '', did = false;
    for (const x of toks) {
      if (x.lit != null) out += x.lit;
      else if (x.num) { out += did ? x.num : fmtNumber(n, x.num); did = true; }
      else if (x.frac) out += '.' + '0'.repeat(x.frac);
    }
    return did ? out : out || general(n);
  } catch { return general(num); }
}

// styles.xml → array (cellXfs index) of format codes
function readStyles(xml) {
  if (!xml) return [];
  const custom = {};
  (xml.match(/<numFmt\b[^>]*>/g) || []).forEach(t => {
    const id = +(t.match(/numFmtId="(\d+)"/) || [])[1];
    const code = (t.match(/formatCode="([^"]*)"/) || [])[1];
    if (code != null) custom[id] = require('./util').decodeXml(code);
  });
  const xfs = (xml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || '';
  return (xfs.match(/<xf\b[^>]*>/g) || []).map(t => {
    const id = +((t.match(/numFmtId="(\d+)"/) || [])[1] || 0);
    return custom[id] != null ? custom[id] : BUILTIN[id] || 'General';
  });
}

module.exports = { format, readStyles, BUILTIN };
