// Odesílací běh upozornění: po publikaci katalogu projde odběry, spočítá nejlepší nabídky, rozhodne a pošle Web Push.
// Nikdy nelogujeme adresy telefonů ani klíče, jen počty. Chyba tady nikdy neshodí hodinový běh (exit 0).
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { makeEvaluator } from './evaluate.mjs';
import { decide } from './decide.mjs';

const kc = (n) => Math.round(n).toLocaleString('cs-CZ') + ' Kč';

export function messageFor({ ruleId, offer, from }) {
  const diff = from.p - offer.p;
  return {
    title: 'šup · lepší cena',
    body: `${offer.name} · ${kc(offer.p)} u ${offer.shop} (o ${kc(diff)} míň)`,
    url: '/app/#r-' + ruleId,
    tag: 'sup-' + ruleId,
  };
}

// veřejný klíč VAPID se dá spočítat ze soukromého, takže stačí jeden tajný údaj
export function vapidPublicFrom(privateB64Url) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(privateB64Url, 'base64url'));
  return ecdh.getPublicKey().toString('base64url');
}

/**
 * @param {{env:Record<string,string>, fetchImpl?:typeof fetch, webpush:any, makeEval?:Function, now?:Date, log?:(s:string)=>void}} o
 * @returns {Promise<{subs:number, sent:number, dead:number, failed:number}>}
 */
export async function run({ env, fetchImpl = fetch, webpush, makeEval = makeEvaluator, now = new Date(), log = console.log }) {
  const site = (env.SUP_SITE || 'https://supdrop.cz').replace(/\/$/, '');
  const live = env.LIVE_DIR || 'out/v2';
  const hdr = { 'x-push-key': env.PUSH_KEY, 'content-type': 'application/json' };
  const stats = { subs: 0, sent: 0, dead: 0, failed: 0 };

  const [evalJs, supDataJs] = await Promise.all(['eval.js', 'sup-data.js'].map(async (f) => {
    const r = await fetchImpl(`${site}/app/${f}`); if (!r.ok) throw new Error('soubor ' + f); return r.text();
  }));
  const evaluator = await makeEval({ evalJs, supDataJs, readFile: (p) => fs.readFile(`${live}/${p}`, 'utf8') });
  const pub = vapidPublicFrom(env.VAPID_PRIVATE);
  // pojistka: soukromý klíč musí patřit k veřejnému klíči, který je v appce (VAPID_PUBLIC v workflow)
  if (env.VAPID_PUBLIC && env.VAPID_PUBLIC !== pub) throw new Error('klíče VAPID k sobě nepatří, nic neposílám');
  webpush.setVapidDetails('mailto:info@supdrop.cz', pub, env.VAPID_PRIVATE);

  const updates = [], dead = [];
  let from = '';
  for (let page = 0; page < 200; page++) {
    const r = await fetchImpl(`${site}/api/push?list&from=${encodeURIComponent(from)}`, { headers: hdr });
    if (!r.ok) throw new Error('seznam odběrů ' + r.status);
    const { subs, next } = await r.json();
    for (const sub of subs) {
      stats.subs++;
      try {
        const best = await evaluator.best(sub);
        const d = decide(sub, best, now);
        let ok = true, isDead = false;
        for (const item of d.send) {
          try {
            await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(messageFor(item)), { TTL: 6 * 3600, urgency: 'normal' });
            stats.sent++;
          } catch (e) {
            if (e && (e.statusCode === 404 || e.statusCode === 410)) { isDead = true; stats.dead++; dead.push(sub.id); }
            else { ok = false; stats.failed++; }
            break;
          }
        }
        if (isDead) continue;
        if (!ok) continue;   // dočasná chyba: stav se nemění, zkusí se příští hodinu
        const changed = JSON.stringify(d.last) !== JSON.stringify(sub.last) || d.sentDay !== sub.sentDay || d.sentN !== sub.sentN;
        if (changed) updates.push({ id: sub.id, last: d.last, sentDay: d.sentDay, sentN: d.sentN });
      } catch (e) { stats.failed++; }
    }
    if (!next) break;
    from = next;
  }
  if (updates.length || dead.length) {
    const r = await fetchImpl(`${site}/api/push?sent`, { method: 'POST', headers: hdr, body: JSON.stringify({ updates, dead }) });
    if (!r.ok) throw new Error('uložení stavu ' + r.status);
  }
  log(`odběrů ${stats.subs}, posláno ${stats.sent}, mrtvých ${stats.dead}`);
  return stats;
}

async function main() {
  const { env } = process;
  if (!env.VAPID_PRIVATE || !env.PUSH_KEY) { console.log('Upozornění nejsou nastavená (chybí VAPID_PRIVATE nebo PUSH_KEY), přeskakuji.'); return; }
  const webpush = (await import('web-push')).default;
  try { await run({ env, webpush }); }
  catch (e) { console.log('Upozornění se tentokrát nepodařilo odeslat: ' + String(e && e.message || e).replace(/https?:\/\/\S+/g, '[adresa]')); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then(() => process.exit(0));
