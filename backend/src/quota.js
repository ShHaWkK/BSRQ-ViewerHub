// Budget du quota YouTube : 10 000 unités par jour et par clé (par défaut), remis à zéro
// à minuit heure du Pacifique. Chaque appel à YouTube coûte 1 unité, pour 50 vidéos au plus.
// On compte les unités utilisées et on espace les relevés pour ne jamais tomber à court avant la remise à zéro.

const TZ = 'America/Los_Angeles';
const DAY = 24 * 3600_000;
// Part du quota gardée en réserve (titres des vidéos à l'ajout, rediffusions, imprévus)
export const MARGIN = 0.1;
// Durée sur laquelle on projette la consommation actuelle (un direct dure rarement plus)
const HORIZON_MS = 12 * 3600_000;

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

// Jour du quota (AAAA-MM-JJ, heure du Pacifique)
export function quotaDay(now = Date.now()) {
  return dayFmt.format(new Date(now));
}

// Temps restant avant la remise à zéro (minuit heure du Pacifique)
export function msUntilReset(now = Date.now()) {
  const [h, m, s] = timeFmt.format(new Date(now)).split(':').map(Number);
  const elapsed = ((h * 60 + m) * 60 + s) * 1000 + (now % 1000);
  return Math.max(1000, DAY - elapsed);
}

export function dailyLimit() {
  return Math.max(100, Number.parseInt(process.env.YT_DAILY_QUOTA || '10000', 10) || 10000);
}

// Compteur du jour. persist(day, units) enregistre en base ; load() relit au démarrage.
export function createQuota({ persist = async () => {}, limit = dailyLimit } = {}) {
  const q = { day: quotaDay(), used: 0, lastCallAt: 0, blockedUntil: 0 };

  const roll = (now) => {
    const day = quotaDay(now);
    if (day !== q.day) { q.day = day; q.used = 0; q.blockedUntil = 0; }
  };

  return {
    // Unités consommées (un appel à YouTube = 1 unité)
    record(units = 1, now = Date.now()) {
      roll(now);
      q.used += units;
      q.lastCallAt = now;
      persist(q.day, q.used).catch(e => console.error('Quota non enregistré :', e.message));
    },
    restore(day, used) {
      if (day === q.day) q.used = Math.max(q.used, used);
    },
    // YouTube a répondu « quota dépassé » : plus d'appel pendant un moment (au plus jusqu'à la remise à zéro)
    block(ms, now = Date.now()) {
      roll(now);
      q.blockedUntil = now + Math.min(ms, msUntilReset(now));
    },
    budget() {
      return Math.floor(limit() * (1 - MARGIN));
    },
    remaining(now = Date.now()) {
      roll(now);
      return Math.max(0, this.budget() - q.used);
    },
    // Écart à laisser entre deux relevés de `units` unités, quand on voudrait en faire un toutes les `desiredMs`.
    // On suppose que la demande actuelle dure encore HORIZON (au plus jusqu'à la remise à zéro) :
    // si elle tient dans ce qui reste, aucun frein ; sinon on espace juste assez pour tenir.
    spacingMs(units, desiredMs, now = Date.now()) {
      if (units <= 0) return desiredMs;
      const left = this.remaining(now);
      if (left <= 0) return msUntilReset(now);
      const horizon = Math.min(msUntilReset(now), HORIZON_MS);
      const needed = units * horizon / desiredMs;
      return needed <= left ? desiredMs : units * horizon / left;
    },
    // Moment à partir duquel un relevé peut partir
    nextAllowedAt(units, desiredMs, now = Date.now()) {
      roll(now);
      if (units <= 0) return now;
      if (q.blockedUntil > now) return q.blockedUntil;
      if (this.remaining(now) <= 0) return now + msUntilReset(now);
      return Math.max(now, q.lastCallAt + this.spacingMs(units, desiredMs, now));
    },
    lastCallAt: () => q.lastCallAt,
    status(now = Date.now()) {
      roll(now);
      return {
        day: q.day,
        used: q.used,
        limit: limit(),
        budget: this.budget(),
        remaining: this.remaining(now),
        resetAt: new Date(now + msUntilReset(now)),
        blockedUntil: q.blockedUntil > now ? new Date(q.blockedUntil) : null,
      };
    },
  };
}
