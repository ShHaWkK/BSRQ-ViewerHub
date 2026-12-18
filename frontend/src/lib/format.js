// Formats français : « 24 130 », « 22 h 14 », « 17 déc. 2026 », « 1 h 40 »

const nf = new Intl.NumberFormat('fr-FR');
export const num = (v) => (v === null || v === undefined || Number.isNaN(Number(v)) ? '–' : nf.format(Math.round(Number(v))));

export const signed = (v) => (v > 0 ? `+${num(v)}` : num(v));

export function pct(part, total) {
  if (!total) return '–';
  return `${Math.round((part / total) * 100)} %`;
}

const toDate = (v) => (v instanceof Date ? v : v ? new Date(v) : null);

export function time(v) {
  const d = toDate(v);
  if (!d || Number.isNaN(d.getTime())) return '–';
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${d.getHours()} h ${m}`;
}

export function shortDate(v) {
  const d = toDate(v);
  if (!d) return '–';
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function longDate(v) {
  const d = toDate(v);
  if (!d) return '–';
  const s = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function dayMonth(v) {
  const d = toDate(v);
  if (!d) return '–';
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
}

export function duration(minutes) {
  if (minutes === null || minutes === undefined) return '–';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (!h) return `${m} min`;
  return `${h} h ${String(m).padStart(2, '0')}`;
}

// « aujourd'hui à 10 h 12 », « hier à 9 h 05 », sinon « le 24 déc. à 10 h 12 »
export function relativeDay(v, now = new Date()) {
  const d = toDate(v);
  if (!d) return 'jamais';
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff === 0) return `aujourd'hui à ${time(d)}`;
  if (diff === 1) return `hier à ${time(d)}`;
  return `le ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} à ${time(d)}`;
}

// Couleurs des séries : le stream principal en couleur de marque, les autres en bleus
export const SERIES = ['var(--brand)', 'var(--rs-s2)', 'var(--rs-s3)', 'var(--rs-s4)', '#8d7bb8', '#5d9c94'];
