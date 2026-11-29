import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeEvaluator } from './evaluate.mjs';

// Testy potřebují eval.js a sup-data.js z repozitáře supdrop (privátní): SUPDROP_DIR=/cesta/k/supdrop, po `SUP_PUBLIC=1 python3 build.py`.
const dir = process.env.SUPDROP_DIR || '/home/claude/supdrop';
const evalPath = path.join(dir, 'deploy/app/eval.js'), supPath = path.join(dir, 'src/sup-data.js');
const ok = fs.existsSync(evalPath) && fs.existsSync(supPath);
const opts = { skip: ok ? false : 'chybí SUPDROP_DIR s deploy/app/eval.js' };

const meta = { v: 2, batch: 'b1', checkedAt: '2026-11-29T10:00:00Z', prevAt: '2026-11-29T09:00:00Z', aid: 'A', bids: {}, kinds: { tenisky: 'shoe', obleceni: 'hoodie' }, pre: { Footshop: ['https://footshop.example/', 'https://img.example/'] } };
const item = (i, cat, b, n, p, w, t = 80) => ({ i, c: cat, b, n, s: 'Footshop', u: '~https://footshop.example/' + i, g: '~https://img.example/' + i + '.jpg', p, w, d: Math.round((1 - p / w) * 100), h: 7, t, e: 0 });

function files(extra = {}) {
  const f = {
    'drops.json': JSON.stringify({ ...meta, items: [item('a1', 'tenisky', 'Nike', 'Air Force 1 ’07', 2490, 2999), item('a2', 'tenisky', 'Nike', 'Air Force 1 ’07 LV8', 2790, 2999), item('h1', 'obleceni', 'Nike', 'Mikina Club', 1290, 1590)] }),
    ...extra,
  };
  return async (p) => { if (!(p in f)) throw new Error('404 ' + p); return typeof f[p] === 'string' ? f[p] : JSON.stringify(f[p]); };
}
// nabídka jen ve vyhledávacích souborech (není ve startovním drops.json)
const searchFiles = {
  's/_n.json': { nik: 1, air: 1, for: 1 },
  's/nik.json': [['z1', 'tenisky', 0, 'Nike', 'Air Force 1 ’07', '', 1990, 0, 0, 80, 0, 0, 0]],
  'p/tenisky-0.json': { ...meta, items: [item('z1', 'tenisky', 'Nike', 'Air Force 1 ’07', 1990, 2999)] },
};
const mk = (readFile) => makeEvaluator({ evalJs: fs.readFileSync(evalPath, 'utf8'), supDataJs: fs.readFileSync(supPath, 'utf8'), readFile });

test('pravidlo model vrátí nejlevnější nabídku z katalogu', opts, async () => {
  const ev = await mk(files());
  const out = await ev.best({ rules: [{ id: 'r1', type: 'model', model: 'af1' }], settings: {} });
  assert.equal(out.r1.id, 'a1');
  assert.equal(out.r1.p, 2490);
  assert.equal(out.r1.shop, 'Footshop');
});

test('textové pravidlo najde nabídku jen ve vyhledávacích souborech', opts, async () => {
  const ev = await mk(files(searchFiles));
  const out = await ev.best({ rules: [{ id: 'r2', type: 'text', q: 'nike air force' }], settings: {} });
  assert.equal(out.r2.id, 'z1');
  assert.equal(out.r2.p, 1990);
});

test('pravidlo značka se ignoruje', opts, async () => {
  const ev = await mk(files());
  const out = await ev.best({ rules: [{ id: 'r3', type: 'brand', brands: ['Nike'], cat: 'tenisky' }], settings: {} });
  assert.ok(!('r3' in out));
});
