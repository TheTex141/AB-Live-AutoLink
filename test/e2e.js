// End-to-end: real main.js with a stubbed electron module, a fake vMix and a fake feed server.
const Module = require('module'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const handlers = {}, sent = [];
const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'al-'));
const electron = {
  app: { whenReady: () => new Promise(() => {}), on() {}, getPath: () => ud, getVersion: () => '1.0.1', quit() {} },
  BrowserWindow: function () {}, ipcMain: { handle: (ch, fn) => (handlers[ch] = fn) },
  dialog: {}, shell: {}, net: { fetch: (u, o) => fetch(u, o) }
};
const orig = Module._load;
Module._load = function (req, ...a) { return req === 'electron' ? electron : orig.call(this, req, ...a); };
require(path.join(ROOT, 'main.js'));
const call = (ch, arg) => handlers[ch]({}, arg);
const fx = f => fs.readFileSync(path.join(ROOT, 'test/fixtures', f), 'utf8');

// fake vMix serving the project's GT title, recording SetText calls
const fields = ['PLAYER', 'TIME', 'Pos'].flatMap(n => Array.from({ length: 10 }, (_, i) => `${n} ${i + 1}.Text`)).concat('screwball scram.Text');
const vals = Object.fromEntries(fields.map(f => [f, f.split(' ')[0]]));
const vmix = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), fn = u.searchParams.get('Function');
  if (fn) { sent.push(fn); vals[u.searchParams.get('SelectedName')] = u.searchParams.get('Value'); return res.end('Function completed successfully.'); }
  res.end(`<vmix><version>29.0.0.11</version><edition>4K</edition><inputs><input key="64d4ec83-0c71-431d-86e6-9060c1ba8853" number="1" type="GT" title="10x.gtzip" shortTitle="10x.gtzip">10x.gtzip${
    fields.map((f, i) => `<text index="${i}" name="${f}">${vals[f]}</text>`).join('')}</input></inputs></vmix>`);
});
let feed = fx('scramble-output.json');
const feedSrv = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(feed); });

(async () => {
  await new Promise(r => vmix.listen(0, '127.0.0.1', r)); await new Promise(r => feedSrv.listen(0, '127.0.0.1', r));
  // simulate the user's earlier failed attempt: a saved mapping with nothing linked
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ maps: { '10x.gtzip': { table: 'data', offset: 0, live: false,
    map: Object.fromEntries(fields.map(f => [f, { src: 'none', auto: true }])) } } }));
  await call('vmix:connect', `127.0.0.1:${vmix.address().port}`);
  await call('source:load', { kind: 'json', ref: `http://127.0.0.1:${feedSrv.address().port}/output.json` });
  const list = await call('titles:list');
  assert.strictEqual(list[0].matched, 30, 'saved empty mapping is re-matched');
  const d = await call('title:get', '10x.gtzip');
  assert.strictEqual(d.cfg.group, 'lb');
  assert.strictEqual(d.rows.find(r => r.field === 'PLAYER 1.Text').map.col, 'LB_Name');
  const n = await call('title:push', { name: '10x.gtzip' });
  assert.strictEqual(n, 30);
  assert.deepStrictEqual([vals['PLAYER 1.Text'], vals['TIME 1.Text'], vals['Pos 2.Text'], vals['PLAYER 9.Text']], ['Player 1', '0:11.20', '2nd', '']);
  assert.strictEqual(await call('title:push', { name: '10x.gtzip' }), 0, 'only changes are sent');
  // switch to the current-player columns
  await call('title:automatch', { name: '10x.gtzip', table: 'data', group: 'c' });
  const d2 = await call('title:get', '10x.gtzip');
  assert.strictEqual(d2.rows.find(r => r.field === 'PLAYER 1.Text').map.col, 'C_NAME');
  // back to auto, turn on live, change the feed → should push by itself
  await call('title:automatch', { name: '10x.gtzip', table: 'data', group: 'auto' });
  await call('title:setCfg', { name: '10x.gtzip', patch: { live: true } });
  const j = JSON.parse(feed); j[0].LB_Name = 'Tex'; feed = JSON.stringify(j);
  sent.length = 0;
  await call('source:refresh'); await new Promise(r => setTimeout(r, 500));
  assert.strictEqual(vals['PLAYER 1.Text'], 'Tex', 'live mode pushes feed changes');
  assert.strictEqual(sent.length, 1);
  console.log('  ✓ end-to-end: project → JSON feed → auto-link → send → live');
  process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
