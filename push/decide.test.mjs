import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, pragueDay, ruleSigOf } from './decide.mjs';

const rule = { id: 'r1', type: 'text', q: 'nike air force' };
const sig = ruleSigOf(rule);
const offer = (id, p) => ({ id, p, shop: 'Footshop', name: 'Nike Air Force 1', url: 'https://x/' + id });
const NOON = new Date('2026-12-02T11:00:00Z'); // 12:00 Praha
const sub = (last, over = {}) => ({ rules: [rule], last: last === null ? {} : { r1: { id: 'a', p: last, sig } }, sentDay: null, sentN: 0, ...over });
const run = (last, o, now = NOON, over = {}) => decide(sub(last, over), { r1: o }, now);

test('2000 → 1890 Kč (−5,5 %, −110 Kč) pošle', () => {
  const r = run(2000, offer('a', 1890));
  assert.equal(r.send.length, 1);
  assert.equal(r.send[0].ruleId, 'r1');
  assert.equal(r.send[0].from.p, 2000);
  assert.equal(r.sentN, 1);
  assert.equal(r.sentDay, '2026-12-02');
  assert.equal(r.last.r1.p, 1890);
});
test('2000 → 1960 (−2 %) nepošle', () => assert.equal(run(2000, offer('a', 1960)).send.length, 0));
test('800 → 760 (−5 %, −40 Kč) nepošle', () => assert.equal(run(800, offer('a', 760)).send.length, 0));
test('jiné id, cena 0,5× (mimo 0,55–1,8) nepošle', () => {
  const r = run(2000, offer('b', 1000));
  assert.equal(r.send.length, 0);
  assert.equal(r.last.r1.id, 'b');
});
test('jiné id v rozsahu a o 10 % levnější pošle', () => assert.equal(run(2000, offer('b', 1800)).send.length, 1));
test('první výskyt pravidla nic neposílá a uloží last', () => {
  const r = run(null, offer('a', 1500));
  assert.equal(r.send.length, 0);
  assert.deepEqual(r.last.r1, { id: 'a', p: 1500, sig });
});
test('změněný ruleSig nic neposílá, jen přepíše last', () => {
  const r = decide({ rules: [rule], last: { r1: { id: 'a', p: 3000, sig: 'jiny' } }, sentDay: null, sentN: 0 }, { r1: offer('a', 1000) }, NOON);
  assert.equal(r.send.length, 0);
  assert.equal(r.last.r1.p, 1000);
  assert.equal(r.last.r1.sig, sig);
});
test('třetí zpráva za den nepošle a last zůstane', () => {
  const r = run(2000, offer('a', 1500), NOON, { sentDay: '2026-12-02', sentN: 2 });
  assert.equal(r.send.length, 0);
  assert.equal(r.sentN, 2);
  assert.equal(r.last.r1.p, 2000);
});
test('další den se počítadlo nuluje', () => {
  const r = run(2000, offer('a', 1500), NOON, { sentDay: '2026-12-01', sentN: 2 });
  assert.equal(r.send.length, 1);
  assert.equal(r.sentN, 1);
});
test('21:30 Praha nepošle a nic nemění (pošle se ráno)', () => {
  const s = sub(2000);
  const r = decide(s, { r1: offer('a', 1500) }, new Date('2026-12-02T20:30:00Z'));
  assert.equal(r.send.length, 0);
  assert.deepEqual(r.last, s.last);
});
test('7:55 Praha ještě klid, 8:05 pošle', () => {
  assert.equal(run(2000, offer('a', 1500), new Date('2026-12-02T06:55:00Z')).send.length, 0);
  assert.equal(run(2000, offer('a', 1500), new Date('2026-12-02T07:05:00Z')).send.length, 1);
});
test('letní čas: 8:05 Praha = 6:05 UTC pošle, den podle Prahy', () => {
  const r = run(2000, offer('a', 1500), new Date('2027-03-31T06:05:00Z'), { sentDay: '2027-03-30', sentN: 2 });
  assert.equal(r.send.length, 1);
  assert.equal(r.sentDay, '2027-03-31');
});
test('pragueDay: 23:30 UTC 31. 3. je v Praze už 1. 4.', () => assert.equal(pragueDay(new Date('2027-03-31T23:30:00Z')), '2027-04-01'));
test('žádná nabídka: last pravidla zůstane', () => {
  const r = run(2000, null);
  assert.equal(r.send.length, 0);
  assert.equal(r.last.r1.p, 2000);
});
test('smazané pravidlo zmizí z last', () => {
  const r = decide({ rules: [rule], last: { r1: { id: 'a', p: 2000, sig }, old: { id: 'z', p: 1, sig: 'x' } }, sentDay: null, sentN: 0 }, { r1: null }, NOON);
  assert.ok(!('old' in r.last));
});
test('dvě pravidla naráz, limit 2 denně se hlídá', () => {
  const r2 = { id: 'r2', type: 'model', model: 'af1' }, r3 = { id: 'r3', type: 'text', q: 'dunk' };
  const last = {}; for (const x of [rule, r2, r3]) last[x.id] = { id: 'a', p: 2000, sig: ruleSigOf(x) };
  const r = decide({ rules: [rule, r2, r3], last, sentDay: '2026-12-02', sentN: 1 }, { r1: offer('a', 1500), r2: offer('a', 1500), r3: offer('a', 1500) }, NOON);
  assert.equal(r.send.length, 1);
  assert.equal(r.sentN, 2);
  assert.equal(r.last.r1.p, 1500);
  assert.equal(r.last.r2.p, 2000);
});

import fs from 'node:fs';
import vm from 'node:vm';
const evalPath = (process.env.SUPDROP_DIR || '/home/claude/supdrop') + '/deploy/app/eval.js';
test('ruleSigOf se shoduje s ruleSig z appky', { skip: fs.existsSync(evalPath) ? false : 'chybí eval.js' }, () => {
  const ctx = {}; ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext('var S={rules:[],offset:0,seen:{}},UI={},REAL=null,REALD=[],W=null;function persist(){}function render(){}function softRefresh(){}', ctx);
  vm.runInContext(fs.readFileSync(evalPath, 'utf8'), ctx);
  for (const r of [rule, { id: 'x', type: 'model', model: 'af1', opt: '43', max: 2500 }, { id: 'y', type: 'brand', cat: 'tenisky', brands: ['Nike'], gender: 'z' }])
    assert.equal(ruleSigOf(r), vm.runInContext('ruleSig', ctx)(r));
});
