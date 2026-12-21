// Calculs de la Régie : tendance, comparaison avec le lancement précédent, engagement.

const MIN = 60_000;

// Évolution du total sur les dernières minutes (5 par défaut), à partir des relevés reçus.
// Renvoie null tant qu'il n'y a pas au moins 2 minutes de relevés.
export function trend(history, windowMs = 5 * MIN) {
  if (!history?.length) return null;
  const last = history.at(-1);
  const end = new Date(last.ts).getTime();
  let base = null;
  for (let i = history.length - 1; i >= 0; i--) {
    if (end - new Date(history[i].ts).getTime() >= windowMs) { base = history[i]; break; }
  }
  if (!base) {
    base = history[0];
    if (end - new Date(base.ts).getTime() < 2 * MIN) return null;
  }
  const minutes = Math.max(1, Math.round((end - new Date(base.ts).getTime()) / MIN));
  return { delta: last.total - base.total, minutes };
}

// Spectateurs du lancement précédent à la même minute du direct (null si son direct était fini)
export function previousAt(compare, startedAt, ts = Date.now()) {
  if (!compare?.previous || !startedAt || !compare.series?.length) return null;
  const minute = Math.floor((new Date(ts).getTime() - new Date(startedAt).getTime()) / MIN);
  if (minute < 0) return null;
  const last = compare.series.at(-1);
  if (minute > last.minute) return null;
  let found = null;
  for (const p of compare.series) {
    if (p.minute > minute) break;
    found = p;
  }
  return found ? found.total : null;
}

// Courbe du lancement précédent recalée sur l'heure de début de ce direct
export function compareCurve(compare, startedAt) {
  if (!compare?.series?.length || !startedAt) return [];
  const t0 = new Date(startedAt).getTime();
  return compare.series.map(p => ({ ts: t0 + p.minute * MIN + MIN / 2, total: p.total }));
}

// J'aime, commentaires et vues cumulés sur tous les streams (null si YouTube ne les donne pas)
export function engagement(streams) {
  const sum = (key) => {
    const vals = streams.map(s => s[key]).filter(v => v !== null && v !== undefined);
    return vals.length ? vals.reduce((a, b) => a + Number(b), 0) : null;
  };
  return { likes: sum('likes'), comments: sum('comments'), views: sum('views') };
}

// Écart en pourcentage, arrondi : « +12 % », « −8 % »
export function deltaPct(value, ref) {
  if (!ref) return null;
  const p = Math.round(((value - ref) / ref) * 100);
  return `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)} %`;
}

// « dans 12 min », « dans 2 h 05 », « dans 3 jours »
export function countdown(target, now = Date.now()) {
  const left = new Date(target).getTime() - now;
  if (left <= 0) return null;
  const m = Math.ceil(left / MIN);
  if (m < 60) return `dans ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `dans ${h} h ${String(m % 60).padStart(2, '0')}`;
  return `dans ${Math.round(h / 24)} jours`;
}

// Nom court d'un vol pour le graphique : « ArianeSpace, vol VA271 » -> « VA271 »
export function shortName(name) {
  if (!name) return '';
  const m = String(name).match(/\b(V[A-Z]{1,2}\d+[A-Z]?)\b/);
  return m ? m[1] : String(name).slice(0, 18);
}
