// Reads a vMix project (.vmix XML, or .vmixZip bundle) without vMix running.
// Every title input stores its bindable fields in a DataSourcesXML attribute, e.g.
//   <dataSource name="PLAYER 1.Text" />
// and its current text in an XML attribute: <items><item name="PLAYER 1.Text"><value>…</value></item></items>
'use strict';
const fs = require('fs');
const path = require('path');
const { readZip } = require('./xlsx');
const { decodeXml } = require('./util');

function attrs(tag) {
  const out = {};
  const re = /\s([\w:-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(tag))) out[m[1]] = m[2];
  return out;
}

function parsePreset(xml) {
  const titles = [];
  const re = /<Input\b([^>]*)>([^<]*)<\/Input>|<Input\b([^>]*)\/>/g;
  let m;
  let number = 0;
  while ((m = re.exec(xml))) {
    number++;
    const a = attrs(m[1] || m[3]);
    const fileRef = decodeXml(m[2] || '');
    if (!a.DataSourcesXML) continue;
    const ds = decodeXml(a.DataSourcesXML);
    const fields = [];
    const fre = /<dataSource\b([^>]*?)\/?>/g;
    let f;
    while ((f = fre.exec(ds))) {
      const fa = attrs(f[1]);
      if (fa.name) fields.push({ name: decodeXml(fa.name), linked: Object.keys(fa).length > 1, raw: decodeXml(f[1]).trim() });
    }
    if (!fields.length) continue;
    const values = {};
    const items = a.XML ? decodeXml(a.XML) : '';
    const ire = /<item\b[^>]*name="([^"]*)"[^>]*>[\s\S]*?<value>([\s\S]*?)<\/value>/g;
    let it;
    while ((it = ire.exec(items))) values[decodeXml(it[1])] = decodeXml(it[2]);
    const title = decodeXml(a.Title || a.OriginalTitle || path.basename(fileRef.replace(/\\/g, '/')));
    titles.push({
      key: a.Key, number, type: a.Type, title, file: fileRef,
      fields: fields.map(x => ({ name: x.name, kind: /\.(Source|Fill\.Bitmap|Bitmap)$/i.test(x.name) ? 'image' : 'text', value: values[x.name] ?? '', linked: x.linked }))
    });
  }
  const globalSources = ((xml.match(/<DataSources>([\s\S]*?)<\/DataSources>/) || [])[1] || '').trim();
  return { titles, hasDataSources: !!globalSources && !/^<datasources\s*\/>$/i.test(globalSources) };
}

function readProject(file) {
  const buf = fs.readFileSync(file);
  let xml;
  if (buf.readUInt32LE(0) === 0x04034b50) {               // .vmixZip
    const zip = readZip(buf);
    const name = zip.names.find(n => /(^|\/)preset\.xml$/i.test(n)) || zip.names.find(n => /\.vmix$/i.test(n));
    if (!name) throw new Error('No preset.xml inside this .vmixZip');
    xml = zip.read(name);
  } else xml = buf.toString('utf8');
  xml = xml.replace(/^﻿/, '');
  if (!/<XML\b|<Input\b/.test(xml)) throw new Error('This does not look like a vMix project');
  return { path: file, name: path.basename(file), ...parsePreset(xml) };
}

module.exports = { readProject, parsePreset };
