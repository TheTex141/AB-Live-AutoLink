// vMix Web API client (HTTP, default port 8088).
// Reads the title inputs and their fields from /api, and sets values with SetText / SetImage.
'use strict';
const http = require('http');
const { decodeXml } = require('./util');

// Image layers (.Source) and shapes filled with a picture (.Fill.Bitmap) both take a file path or URL via SetImage
const IMAGE_SUFFIX = /\.(Source|Fill\.Bitmap|Bitmap)$/i;

function attrs(tag) {
  const out = {};
  const re = /([\w:-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(tag))) out[m[1]] = decodeXml(m[2]);
  return out;
}

// Parse the XML returned by http://<ip>:8088/api
function parseState(xml) {
  const version = (xml.match(/<version>([^<]*)<\/version>/) || [])[1] || '';
  const edition = (xml.match(/<edition>([^<]*)<\/edition>/) || [])[1] || '';
  const inputs = [];
  const inputsXml = (xml.match(/<inputs>([\s\S]*?)<\/inputs>/) || [])[1] || '';
  const re = /<input\b([^>]*?)(?:\/>|>([\s\S]*?)<\/input>)/g;
  let m;
  while ((m = re.exec(inputsXml))) {
    const a = attrs(m[1]);
    const body = m[2] || '';
    const fields = [];
    const fre = /<(text|image)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g;
    let f;
    while ((f = fre.exec(body))) {
      const fa = attrs(f[2]);
      if (!fa.name) continue;
      fields.push({ name: fa.name, kind: f[1], index: +fa.index || 0, value: decodeXml(f[3] || '') });
    }
    inputs.push({
      key: a.key, number: +a.number, type: a.type || '', title: a.title || a.shortTitle || '',
      shortTitle: a.shortTitle || a.title || '', fields
    });
  }
  return { version, edition, inputs, titles: inputs.filter(i => i.fields.length) };
}

function request(host, port, query, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host, port, path: '/api/' + (query ? '?' + query : ''), timeout }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', c => (data += c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`vMix returned HTTP ${res.statusCode}${data ? ': ' + data.slice(0, 120) : ''}`));
        resolve(data);
      });
    });
    req.on('timeout', () => req.destroy(new Error(`No answer from vMix at ${host}:${port} — is Web Controller enabled (Settings → Web Controller)?`)));
    req.on('error', e => reject(e.code === 'ECONNREFUSED'
      ? new Error(`Connection refused at ${host}:${port} — turn on vMix Settings → Web Controller`) : e));
  });
}

function parseAddress(addr) {
  const s = String(addr || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const m = s.match(/^(.+?)(?::(\d+))?$/);
  if (!m || !m[1]) throw new Error('Enter the vMix PC address, e.g. 192.168.1.20 or 127.0.0.1');
  return { host: m[1], port: m[2] ? +m[2] : 8088 };
}

class Vmix {
  constructor(address) { Object.assign(this, parseAddress(address)); this.state = null; }
  get label() { return `${this.host}:${this.port}`; }
  async refresh() { this.state = parseState(await request(this.host, this.port, '')); return this.state; }
  fn(name, params) {
    const q = 'Function=' + encodeURIComponent(name) + Object.entries(params)
      .map(([k, v]) => '&' + k + '=' + encodeURIComponent(v == null ? '' : String(v))).join('');
    return request(this.host, this.port, q);
  }
  // One field. Image fields (.Source, .Fill.Bitmap) take a file path or URL.
  setField(inputKey, field, value) {
    const fn = IMAGE_SUFFIX.test(field) ? 'SetImage' : 'SetText';
    return this.fn(fn, { Input: inputKey, SelectedName: field, Value: value });
  }
  // Many fields, sent one after another (vMix handles these quickly; parallel bursts can reorder).
  async setFields(inputKey, values, onEach) {
    let n = 0;
    for (const [field, value] of Object.entries(values)) {
      await this.setField(inputKey, field, value);
      n++;
      if (onEach) onEach(field, value);
    }
    return n;
  }
}

module.exports = { Vmix, parseState, parseAddress, IMAGE_SUFFIX };
