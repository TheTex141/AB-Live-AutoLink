// Plain-node tests (no Electron): npm test
'use strict';
const assert = require('assert');
const http = require('http');
const path = require('path');
const { format } = require('../src/numfmt');
const { readProject } = require('../src/project');
const { autoMatch, resolveAll, splitNumbered, columnFor, fieldBase } = require('../src/matcher');
const { workbookToTables, jsonToTables, parseJsonText, gsheetId } = require('../src/sources');
const { Vmix, parseState, parseAddress } = require('../src/vmix');

let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ✓', name); }
  catch (e) { fail++; console.log('  ✗', name, '\n    ', e.message); }
}

(async () => {
  console.log('number formats');
  await t('times', () => {
    assert.strictEqual(format(83.45 / 86400, 'mm:ss.00'), '01:23.45');
    assert.strictEqual(format(3723 / 86400, '[h]:mm:ss'), '1:02:03');
    assert.strictEqual(format(65.432 / 86400, 'm:ss.000'), '1:05.432');
    assert.strictEqual(format(0.5, 'h:mm AM/PM'), '12:00 PM');
  });
  await t('numbers & dates', () => {
    assert.strictEqual(format(1234.5, '#,##0.00'), '1,234.50');
    assert.strictEqual(format(0.125, '0.0%'), '12.5%');
    assert.strictEqual(format(46000, 'dd/mm/yyyy'), '09/12/2025');
    assert.strictEqual(format(3.14159, 'General'), '3.14159');
  });

  console.log('vMix project');
  const proj = readProject(path.join(__dirname, 'fixtures', 'leaderboard.vmix'));
  await t('finds the GT title and its 31 fields', () => {
    assert.strictEqual(proj.titles.length, 1);
    assert.strictEqual(proj.titles[0].title, '10x.gtzip');
    assert.strictEqual(proj.titles[0].fields.length, 31);
    assert.strictEqual(proj.titles[0].fields.find(f => f.name === 'PLAYER 1.Text').value, 'PLAYER');
    assert.strictEqual(proj.hasDataSources, false);
  });

  console.log('matching');
  await t('picture-filled shapes (.Fill.Bitmap) match like image layers', () => {
    assert.strictEqual(fieldBase('Score L.Fill.Bitmap'), 'Score L');
    const r = autoMatch(['Score L.Fill.Bitmap', 'Logo 2.Fill.Bitmap'], [{ name: 'data', headers: ['Score L', 'Logo'], rows: [['a.png', 'x.png'], ['', 'y.png']] }]);
    assert.strictEqual(r.map['Score L.Fill.Bitmap'].col, 'Score L');
    assert.strictEqual(r.map['Logo 2.Fill.Bitmap'].row, 2);
  });

  await t('name/number splitting', () => {
    assert.deepStrictEqual(splitNumbered('PLAYER 10'), { name: 'PLAYER', n: 10 });
    assert.deepStrictEqual(splitNumbered('Player_3'), { name: 'Player', n: 3 });
    assert.deepStrictEqual(splitNumbered('2 Name'), { name: 'Name', n: 2 });
    assert.deepStrictEqual(splitNumbered('Team1Score'), { name: 'Team Score', n: 1 });
    assert.strictEqual(splitNumbered('screwball scram'), null);
  });
  await t('loose column names', () => {
    assert.strictEqual(columnFor('Pos', ['Position', 'Name', 'Best Time']), 'Position');
    assert.strictEqual(columnFor('PLAYER', ['Position', 'Name', 'Best Time']), 'Name');
    assert.strictEqual(columnFor('TIME', ['Position', 'Name', 'Best Time']), 'Best Time');
    assert.strictEqual(columnFor('Score', ['Pos', 'Name']), null);
  });
  const fields = proj.titles[0].fields.map(f => f.name);
  const sheet = { order: ['Setup', 'Leaderboard'], sheets: {
    Setup: [['Event', 'Screwball'], ['Venue', 'Bristol']],
    Leaderboard: [['', '', ''], ['Pos', 'Player', 'Time'],
      ...Array.from({ length: 7 }, (_, i) => [String(i + 1), `Runner ${i + 1}`, `0${i}:1${i}.00`])]
  } };
  const tables = workbookToTables(sheet);
  await t('spreadsheet: picks the right tab and matches 30/31', () => {
    const r = autoMatch(fields, tables);
    assert.strictEqual(r.table, 'Leaderboard');
    assert.strictEqual(r.hits, 30);
    const v = resolveAll(r.map, tables, 0);
    assert.strictEqual(v['PLAYER 1.Text'], 'Runner 1');
    assert.strictEqual(v['TIME 7.Text'], '06:16.00');
    assert.strictEqual(v['PLAYER 9.Text'], '');            // past the end → cleared
    assert.ok(!('screwball scram.Text' in v));             // unmatched → left alone
  });
  await t('row offset pages the leaderboard', () => {
    const r = autoMatch(fields, tables);
    assert.strictEqual(resolveAll(r.map, tables, 2)['PLAYER 1.Text'], 'Runner 3');
  });
  await t('key/value table', () => {
    const kv = workbookToTables({ order: ['KV'], sheets: { KV: [['Field', 'Value'], ['PLAYER 1', 'Alex'], ['screwball scram', 'GRAND FINAL']] } });
    const r = autoMatch(fields, kv);
    const v = resolveAll(r.map, kv, 0);
    assert.strictEqual(v['PLAYER 1.Text'], 'Alex');
    assert.strictEqual(v['screwball scram.Text'], 'GRAND FINAL');
  });
  await t('JSON array of objects (nested)', () => {
    const tb = parseJsonText(JSON.stringify({ event: 'Scramble', leaderboard: [
      { pos: 1, player: { name: 'Ann' }, time: '00:41.20' }, { pos: 2, player: { name: 'Bob' }, time: '00:44.02' }] }), 'feed');
    assert.deepStrictEqual(tb.map(x => x.name), ['values', 'leaderboard']);
    const r = autoMatch(fields, tb);
    assert.strictEqual(r.table, 'leaderboard');
    const v = resolveAll(r.map, tb, 0);
    assert.strictEqual(v['PLAYER 2.Text'], 'Bob');
    assert.strictEqual(v['Pos 1.Text'], '1');
  });
  const fx = (f) => require('fs').readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
  await t('Screwball output.json mid-show: leaderboard columns, not current-player ones', () => {
    const tb = parseJsonText(fx('scramble-output.json'), 'data');
    const r = autoMatch(fields, tb);
    assert.strictEqual(r.group, 'lb');
    assert.strictEqual(r.map['PLAYER 1.Text'].col, 'LB_Name');
    assert.strictEqual(r.map['TIME 4.Text'].col, 'LB_BestTime');
    assert.strictEqual(r.map['Pos 10.Text'].col, 'LB_Position');
    assert.strictEqual(r.map['screwball scram.Text'].src, 'none');
    const v = resolveAll(r.map, tb, 0);
    assert.strictEqual(v['PLAYER 1.Text'], 'Player 1');
    assert.strictEqual(v['TIME 1.Text'], '0:11.20');
    assert.strictEqual(v['Pos 2.Text'], '2nd');
    assert.strictEqual(v['Pos 3.Text'], '-');            // DNF
    assert.strictEqual(v['PLAYER 5.Text'], '');
    assert.deepStrictEqual(r.groups.sort(), ['c', 'lb']);
  });
  await t('Screwball output.json before anything is played', () => {
    const tb = parseJsonText(fx('scramble-output-empty.json'), 'data');
    const r = autoMatch(fields, tb);
    assert.strictEqual(r.hits, 30);
    assert.strictEqual(r.map['PLAYER 2.Text'].col, 'LB_Name');
  });
  await t('Screwball: choosing the C_ group links the current player instead', () => {
    const tb = parseJsonText(fx('scramble-output.json'), 'data');
    const r = autoMatch(fields, tb, 'data', 'c');
    assert.strictEqual(r.map['PLAYER 1.Text'].col, 'C_NAME');
    assert.strictEqual(r.map['TIME 2.Text'].col, 'C_TIME');
    assert.strictEqual(r.map['Pos 1.Text'].col, 'C_POS');
  });
  await t('Screwball data.json picks the leaderboard array', () => {
    const tb = parseJsonText(fx('scramble-data.json'), 'data');
    const r = autoMatch(fields, tb);
    assert.strictEqual(r.table, 'leaderboard');
    assert.strictEqual(r.hits, 30);
    const v = resolveAll(r.map, tb, 0);
    assert.strictEqual(v['PLAYER 2.Text'], 'Player 3');
    assert.strictEqual(v['Pos 1.Text'], '1st');
  });
  await t('prefixed / camelCase headers', () => {
    assert.strictEqual(columnFor('PLAYER', ['LB_Position', 'LB_BestTime', 'LB_Name']), 'LB_Name');
    assert.strictEqual(columnFor('Score', ['homeTeam', 'homeScore']), 'homeScore');
    assert.strictEqual(columnFor('Name', ['player_name', 'team_name'], 'team'), 'team_name');
  });
  await t('JSON top-level array of primitives', () => {
    assert.deepStrictEqual(jsonToTables(['a', 'b'])[0].headers, ['value']);
  });
  await t('google sheet ids', () => {
    assert.strictEqual(gsheetId('https://docs.google.com/spreadsheets/d/1AbC-dEf_ghIJKlmnOPqrSTuvWXyz0123456789/edit#gid=0'), '1AbC-dEf_ghIJKlmnOPqrSTuvWXyz0123456789');
    assert.strictEqual(gsheetId('https://example.com'), null);
  });

  console.log('vMix API');
  const apiXml = `<vmix><version>29.0.0.11</version><edition>4K</edition><inputs>
    <input key="64d4ec83-0c71-431d-86e6-9060c1ba8853" number="1" type="GT" title="10x.gtzip" shortTitle="10x.gtzip" state="Paused">10x.gtzip
      <text index="0" name="PLAYER 1.Text">PLAYER</text><text index="1" name="TIME 1.Text">A &amp; B</text><image index="0" name="Logo.Source"></image></input>
    <input key="k2" number="2" type="Blank" title="Blank" shortTitle="Blank" state="Paused">Blank</input></inputs></vmix>`;
  await t('parses /api XML', () => {
    const s = parseState(apiXml);
    assert.strictEqual(s.version, '29.0.0.11');
    assert.strictEqual(s.inputs.length, 2);
    assert.strictEqual(s.titles.length, 1);
    assert.strictEqual(s.titles[0].fields[1].value, 'A & B');
    assert.strictEqual(s.titles[0].fields[2].kind, 'image');
  });
  await t('address parsing', () => {
    assert.deepStrictEqual(parseAddress('192.168.1.20'), { host: '192.168.1.20', port: 8088 });
    assert.deepStrictEqual(parseAddress('http://vmix-pc:9000/api'), { host: 'vmix-pc', port: 9000 });
  });
  await t('sends SetText / SetImage to a mock vMix', async () => {
    const calls = [];
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      if (u.searchParams.get('Function')) calls.push(Object.fromEntries(u.searchParams));
      res.end(u.searchParams.get('Function') ? 'Function completed successfully.' : apiXml);
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    try {
      const vm = new Vmix(`127.0.0.1:${srv.address().port}`);
      const st = await vm.refresh();
      assert.strictEqual(st.titles[0].title, '10x.gtzip');
      await vm.setFields(st.titles[0].key, { 'PLAYER 1.Text': 'Zoë & Co', 'Logo.Source': 'C:\\logos\\a.png' });
      assert.deepStrictEqual(calls[0], { Function: 'SetText', Input: '64d4ec83-0c71-431d-86e6-9060c1ba8853', SelectedName: 'PLAYER 1.Text', Value: 'Zoë & Co' });
      assert.strictEqual(calls[1].Function, 'SetImage');
      // shapes filled with a picture are images too
      await vm.setField(st.titles[0].key, 'Score L.Fill.Bitmap', 'C:\\cards\\Boba0.png');
      assert.strictEqual(calls[2].Function, 'SetImage');
      assert.strictEqual(calls[2].SelectedName, 'Score L.Fill.Bitmap');
    } finally { srv.close(); }
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
