// Vyhodnocení nejlepších nabídek pro odběr upozornění: spustí stejný kód jako appka (eval.js + sup-data.js) v izolovaném vm kontextu.
import vm from 'node:vm';

const BASE = 'http://sup.local/v2/';

/**
 * @param {{evalJs:string, supDataJs:string, readFile:(path:string)=>Promise<string>}} o
 *   readFile(path) vrací text souboru z větve `live`, path je relativní k `v2/` (např. "drops.json", "s/_n.json").
 */
export async function makeEvaluator({ evalJs, supDataJs, readFile }) {
  const dropsText = await readFile('drops.json');
  const drops = JSON.parse(dropsText);

  async function best(sub) {
    let inflight = 0;
    const ctx = { console: { log() {}, warn() {}, error() {} }, URLSearchParams, setTimeout, clearTimeout, Promise };
    ctx.window = ctx;
    ctx.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
    ctx.location = { hostname: 'sup.local', protocol: 'http:' };
    ctx.fetch = async (url) => {
      inflight++;
      try {
        const u = String(url);
        if (!u.startsWith(BASE)) return { ok: false, json: async () => { throw new Error('mimo'); } };
        const path = u.slice(BASE.length);
        try { const text = await readFile(path); return { ok: true, json: async () => JSON.parse(text) }; }
        catch { return { ok: false, json: async () => { throw new Error(path); } }; }
      } finally { inflight--; }
    };
    ctx.SUP_BASE = BASE;
    ctx.SUP_BAKED = drops;
    vm.createContext(ctx);
    vm.runInContext(supDataJs, ctx);

    const st = sub.settings || {};
    const rules = (sub.rules || []).filter((r) => r.type === 'text' || r.type === 'model');
    ctx.__init = { S: { rules, offset: 0, thr: st.thr || 70, useReal: true, seen: {}, nodeal: st.nodeal || [], favBrands: st.favBrands || [], favModels: st.favModels || [], age: st.age ?? null, cnt: {}, pts: 0 } };
    // prostředí, které appka má mimo značky EVAL: úložiště, rozhraní, překreslení
    vm.runInContext(`var S = __init.S, UI = {}, REAL = null, REALD = [], DB = null, W = null; function persist(){} function render(){} function softRefresh(){}`, ctx);
    vm.runInContext(evalJs, ctx);
    // totéž co connectDb v appce: data ze startovního souboru
    vm.runInContext(`REAL = window.__DATA; REALD = (REAL.deals || []).map(function(r){ return realDeal(r, REAL.batch); });`, ctx);

    // dotahování dat po částech (needData), dokud se něco stahuje nebo přibývá
    for (let round = 0; round < 6; round++) {
      const before = vm.runInContext('REALD.length', ctx);
      vm.runInContext('needData()', ctx);
      for (let i = 0; i < 400 && (inflight > 0 || i < 3); i++) await new Promise((r) => setImmediate(r));
      if (vm.runInContext('REALD.length', ctx) === before) break;
    }

    const out = {};
    for (const rule of rules) {
      const hit = vm.runInContext(`(function(rule){ var c = candidatesFor(rule, dayKey(nowD()))[0]; return c ? {id:c.raw.id, p:c.now, shop:c.shop, name:c.raw.brand + ' ' + c.raw.name, url:c.url} : null; })`, ctx)(rule);
      out[rule.id] = hit;
    }
    return out;
  }
  return { best };
}
