// Rozhodnutí, komu co poslat. Čistá funkce bez sítě a bez hodin: čas dostane jako parametr.
export const MIN_PCT = 0.05, MIN_CZK = 50, RATIO_MIN = 0.55, RATIO_MAX = 1.8, MAX_PER_DAY = 2, QUIET_FROM = 21, QUIET_TO = 8;
const TZ = 'Europe/Prague';

// Stejný podpis pravidla jako `ruleSig` v appce (src/app.html). Při změně tam změnit i tady (hlídá test v decide.test.mjs).
export function ruleSigOf(r) {
  return JSON.stringify([r.type, r.cat, r.q || '', r.brands || [], r.model || '', r.opt || '', r.size || '', r.max || 0, r.sub || '', r.gender || '']);
}

function pragueParts(now) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
}
export const pragueDay = (now) => pragueParts(now).day;

function better(prev, o) {
  const cheaper = o.p <= prev.p * (1 - MIN_PCT) && prev.p - o.p >= MIN_CZK;
  if (!cheaper) return false;
  if (o.id !== prev.id) { const ratio = o.p / prev.p; if (!(ratio > RATIO_MIN && ratio < RATIO_MAX)) return false; }
  return true;
}

/**
 * @param {{rules:object[], last:Record<string,{id:string,p:number,sig:string}>, sentDay:string|null, sentN:number}} sub
 * @param {Record<string,{id:string,p:number,shop:string,name:string,url:string}|null>} best
 * @param {Date} now
 */
export function decide(sub, best, now) {
  const last0 = sub.last || {};
  const { day, hour } = pragueParts(now);
  if (hour >= QUIET_FROM || hour < QUIET_TO) return { send: [], last: last0, sentDay: sub.sentDay ?? null, sentN: sub.sentN || 0 };

  let sentN = sub.sentDay === day ? (sub.sentN || 0) : 0;
  const last = {}, send = [];
  for (const rule of sub.rules || []) {
    const sig = ruleSigOf(rule), prev = last0[rule.id], o = best?.[rule.id];
    if (!o) { if (prev) last[rule.id] = prev; continue; }
    const fresh = { id: o.id, p: o.p, sig };
    if (!prev || prev.sig !== sig) { last[rule.id] = fresh; continue; }
    if (better(prev, o)) {
      if (sentN >= MAX_PER_DAY) { last[rule.id] = prev; continue; }   // limit: zůstane k odeslání příště
      send.push({ ruleId: rule.id, offer: o, from: prev });
      sentN++; last[rule.id] = fresh; continue;
    }
    last[rule.id] = fresh;
  }
  return { send, last, sentDay: send.length || sub.sentDay === day ? day : (sub.sentDay ?? null), sentN };
}
