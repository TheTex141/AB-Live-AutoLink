// Turns any source into tables: { name, headers: [..], rows: [[..], ..] }
// Spreadsheet tabs → one table each (first non-empty row = headers).
// JSON → arrays of objects become tables; loose values become a one-row "values" table.
'use strict';

function cellText(v) {
  if (v == null) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function uniqueHeaders(hs) {
  const seen = {};
  return hs.map((h, i) => {
    let name = String(h || '').trim() || `Column ${colLetter(i)}`;
    if (seen[name]) name = `${name} (${++seen[name]})`; else seen[name] = 1;
    return name;
  });
}
function colLetter(i) { let s = ''; i++; while (i) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; }

function sheetToTable(name, grid) {
  const rows = (grid || []).map(r => (r || []).map(cellText));
  let h = rows.findIndex(r => r.some(c => c.trim() !== ''));
  if (h < 0) return { name, headers: [], rows: [] };
  const width = Math.max(...rows.map(r => r.length));
  const headers = uniqueHeaders(Array.from({ length: width }, (_, i) => rows[h][i]));
  const body = rows.slice(h + 1).map(r => Array.from({ length: width }, (_, i) => (r[i] == null ? '' : r[i])));
  while (body.length && body[body.length - 1].every(c => c === '')) body.pop();
  return { name, headers, rows: body };
}

function workbookToTables(wb) {
  return wb.order.map(n => sheetToTable(n, wb.sheets[n]));
}

// --- JSON ---
function flatten(obj, prefix = '', out = {}) {
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else if (Array.isArray(obj) && obj.every(x => x == null || typeof x !== 'object')) {
    out[prefix] = obj.join(', ');
  } else if (Array.isArray(obj)) {
    obj.forEach((v, i) => flatten(v, `${prefix}[${i}]`, out));
  } else out[prefix] = cellText(obj);
  return out;
}

function arrayToTable(name, arr) {
  if (arr.every(x => x == null || typeof x !== 'object')) {
    return { name, headers: ['value'], rows: arr.map(x => [cellText(x)]) };
  }
  const flat = arr.map(x => (x && typeof x === 'object' && !Array.isArray(x) ? flatten(x) : { value: cellText(x) }));
  const headers = [];
  flat.forEach(o => Object.keys(o).forEach(k => { if (!headers.includes(k)) headers.push(k); }));
  return { name, headers, rows: flat.map(o => headers.map(h => (o[h] == null ? '' : o[h]))) };
}

function jsonToTables(data, rootName = 'data') {
  const tables = [];
  const loose = {};
  const walk = (node, path) => {
    if (Array.isArray(node)) {
      if (node.length && node.some(x => x && typeof x === 'object')) tables.push(arrayToTable(path || rootName, node));
      else loose[path || 'value'] = node.map(cellText).join(', ');
      return;
    }
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) walk(v, path ? `${path}.${k}` : k);
      return;
    }
    loose[path || 'value'] = cellText(node);
  };
  walk(data, '');
  if (Object.keys(loose).length) {
    const headers = Object.keys(loose);
    tables.unshift({ name: tables.length ? 'values' : rootName, headers, rows: [headers.map(h => loose[h])] });
  }
  return tables;
}

function parseJsonText(text, name) {
  let data;
  try { data = JSON.parse(String(text).replace(/^﻿/, '')); }
  catch (e) { throw new Error(`Not valid JSON: ${e.message}`); }
  return jsonToTables(data, name);
}

function gsheetId(url) {
  const m = String(url).match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/) || String(url).trim().match(/^([a-zA-Z0-9-_]{30,})$/);
  return m ? m[1] : null;
}

module.exports = { sheetToTable, workbookToTables, jsonToTables, parseJsonText, flatten, gsheetId, colLetter };
