import { createQuota, msUntilReset, quotaDay } from '../src/quota.js';

const HOUR = 3600_000;
// 9 h à Paris en hiver = minuit heure du Pacifique : remise à zéro du quota YouTube
const RESET = Date.parse('2026-12-30T08:00:00Z');

describe('quota YouTube', () => {
  test('le jour du quota change à minuit heure du Pacifique', () => {
    expect(quotaDay(RESET - 1000)).toBe('2026-12-29');
    expect(quotaDay(RESET)).toBe('2026-12-30');
    expect(msUntilReset(RESET - HOUR)).toBe(HOUR);
  });

  test('un direct de 10 h avec 20 liens relevés toutes les 10 s passe sans frein', () => {
    const q = createQuota({ limit: () => 10_000 });
    // 20 vidéos = 1 unité par relevé ; 12 h à 10 s = 4 320 unités, bien moins que 9 000
    expect(q.spacingMs(1, 10_000, RESET + HOUR)).toBe(10_000);
  });

  test('quatre directs séparés auraient épuisé le quota ; regroupés, ils tiennent', () => {
    const q = createQuota({ limit: () => 10_000 });
    // 4 unités toutes les 10 s pendant 12 h = 17 280 unités : il faudrait ralentir
    expect(q.spacingMs(4, 10_000, RESET + HOUR)).toBeGreaterThan(10_000);
    // Le relevé commun ne coûte qu'une unité pour 50 vidéos
    expect(q.spacingMs(1, 10_000, RESET + HOUR)).toBe(10_000);
  });

  test('quand le reste du jour ne suffit plus, les relevés s\'espacent juste assez', () => {
    const q = createQuota({ limit: () => 10_000 });
    const now = RESET + 2 * HOUR; // 22 h avant la remise à zéro
    q.record(8_000, now); // il reste 1 000 unités sur 9 000
    const spacing = q.spacingMs(1, 5_000, now);
    // 12 h (horizon) / 1 000 unités = 43,2 s entre deux relevés
    expect(spacing).toBeCloseTo(12 * HOUR / 1000, -2);
    expect(q.nextAllowedAt(1, 5_000, now)).toBe(now + spacing);
  });

  test('quota épuisé : plus rien avant la remise à zéro, puis tout repart', () => {
    const q = createQuota({ limit: () => 10_000 });
    const now = RESET - 3 * HOUR;
    q.record(9_000, now);
    expect(q.remaining(now)).toBe(0);
    expect(q.nextAllowedAt(1, 10_000, now)).toBe(RESET);
    expect(q.remaining(RESET + 1000)).toBe(9_000);
  });

  test('« quota dépassé » renvoyé par YouTube : pause, au plus jusqu\'à la remise à zéro', () => {
    const q = createQuota({ limit: () => 10_000 });
    const now = RESET - 5 * 60_000;
    q.block(15 * 60_000, now);
    expect(q.nextAllowedAt(1, 10_000, now)).toBe(RESET);
  });

  test('le compteur enregistré est relu au redémarrage', () => {
    const saved = [];
    const q = createQuota({ limit: () => 10_000, persist: async (day, units) => { saved.push([day, units]); } });
    q.record(3);
    expect(saved.at(-1)[1]).toBe(3);
    const again = createQuota({ limit: () => 10_000 });
    again.restore(saved.at(-1)[0], 3_000);
    expect(again.status().used).toBe(3_000);
  });
});
