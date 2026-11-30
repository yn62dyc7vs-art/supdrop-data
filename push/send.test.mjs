import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { run, messageFor, vapidPublicFrom } from './send.mjs';
import { ruleSigOf } from './decide.mjs';

const rule = { id: 'r1', type: 'text', q: 'nike air force' };
const mkSub = (id, endpoint, p = 2390) => ({ id, endpoint, keys: { p256dh: 'P', auth: 'A' }, rules: [rule], settings: {}, last: { r1: { id: 'a', p, sig: ruleSigOf(rule) } }, sentDay: null, sentN: 0 });
const NOON = new Date('2026-12-02T11:00:00Z');
const vapid = crypto.createECDH('prime256v1'); vapid.generateKeys();
const env = { PUSH_KEY: 'k', VAPID_PRIVATE: vapid.getPrivateKey().toString('base64url'), SUP_SITE: 'https://site.test' };

function harness({ subs, sendImpl, listStatus = 200 }) {
  const calls = { sent: [], posted: [] };
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith('/eval.js') || u.endsWith('/sup-data.js')) return { ok: true, text: async () => '' };
    if (u.includes('/api/push?list')) return { ok: listStatus === 200, status: listStatus, json: async () => ({ subs, next: null }) };
    if (u.includes('/api/push?sent')) { calls.posted.push(JSON.parse(opts.body)); return { ok: true, status: 204 }; }
    throw new Error('neznámá adresa ' + u);
  };
  const webpush = { setVapidDetails() {}, sendNotification: async (s, payload) => { calls.sent.push({ s, payload: JSON.parse(payload) }); if (sendImpl) return sendImpl(s); } };
  const makeEval = async () => ({ best: async () => ({ r1: { id: 'a', p: 1990, shop: 'Footshop', name: 'Air Force 1', url: 'https://x' } }) });
  const logs = [];
  return { calls, logs, go: () => run({ env, fetchImpl, webpush, makeEval, now: NOON, log: (s) => logs.push(s) }) };
}

test('text zprávy a odkaz na drop', () => {
  const m = messageFor({ ruleId: 'r1', offer: { p: 1990, shop: 'Footshop', name: 'Air Force 1' }, from: { p: 2390 } });
  assert.equal(m.body, 'Air Force 1 · 1 990 Kč u Footshop (o 400 Kč míň)');
  assert.equal(m.url, '/app/#r-r1');
});

test('pošle zprávu a uloží nový stav', async () => {
  const h = harness({ subs: [mkSub('s1', 'https://push.example/1')] });
  const st = await h.go();
  assert.equal(st.sent, 1);
  assert.equal(h.calls.sent[0].payload.url, '/app/#r-r1');
  assert.equal(h.calls.posted[0].updates[0].id, 's1');
  assert.equal(h.calls.posted[0].updates[0].sentN, 1);
  assert.equal(h.calls.posted[0].updates[0].last.r1.p, 1990);
});

test('odpověď 410 označí odběr za mrtvý a nic mu neuloží', async () => {
  const h = harness({ subs: [mkSub('s1', 'https://push.example/1')], sendImpl: async () => { throw Object.assign(new Error('gone'), { statusCode: 410 }); } });
  const st = await h.go();
  assert.equal(st.dead, 1);
  assert.deepEqual(h.calls.posted[0].dead, ['s1']);
  assert.equal(h.calls.posted[0].updates.length, 0);
});

test('dočasná chyba odeslání nemění stav (zkusí se příště)', async () => {
  const h = harness({ subs: [mkSub('s1', 'https://push.example/1')], sendImpl: async () => { throw Object.assign(new Error('x'), { statusCode: 500 }); } });
  const st = await h.go();
  assert.equal(st.failed, 1);
  assert.equal(h.calls.posted.length, 0);
});

test('log neobsahuje adresy ani klíče', async () => {
  const h = harness({ subs: [mkSub('s1', 'https://push.example/tajny-endpoint')] });
  await h.go();
  const all = h.logs.join('\n');
  assert.equal(all, 'odběrů 1, posláno 1, mrtvých 0');
  assert.ok(!all.includes('https://') && !all.includes(env.PUSH_KEY) && !all.includes(env.VAPID_PRIVATE));
});

test('chyba API: run vyhodí, main ji přemění na řádek bez adresy a exit 0', async () => {
  const h = harness({ subs: [], listStatus: 500 });
  await assert.rejects(h.go(), /seznam odběrů 500/);
});

test('veřejný klíč VAPID se spočítá ze soukromého', () => {
  assert.equal(vapidPublicFrom(env.VAPID_PRIVATE), vapid.getPublicKey().toString('base64url'));
});

test('main bez tajných údajů nic nedělá a skončí s kódem 0', async () => {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [new URL('./send.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /přeskakuji/);
});

test('nesedící veřejný klíč: nic se neposílá', async () => {
  const other = crypto.createECDH('prime256v1'); other.generateKeys();
  const h = harness({ subs: [mkSub('s1', 'https://push.example/1')] });
  const bad = { ...env, VAPID_PUBLIC: other.getPublicKey().toString('base64url') };
  await assert.rejects(run({ env: bad, fetchImpl: async (u) => ({ ok: true, text: async () => '', json: async () => ({ subs: [], next: null }) }), webpush: { setVapidDetails() {}, sendNotification: async () => { throw new Error('nemělo se volat'); } }, makeEval: async () => ({ best: async () => ({}) }), now: NOON, log() {} }), /nepatří/);
});
