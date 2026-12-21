import { HOLD_POLLS, idleDelayMs, liveValue, scheduledStart } from '../src/live.js';

const MIN = 60_000;
const video = (concurrentViewers, actualEndAt = null) => ({ concurrentViewers, actualEndAt });

describe('liveValue : pas de faux creux à 0', () => {
  test('valeur YouTube présente : reprise telle quelle', () => {
    const s = {};
    expect(liveValue(s, video(1200))).toEqual({ viewers: 1200, online: true, estimated: false });
  });

  test('valeur absente pendant le direct : dernière valeur gardée, puis 0', () => {
    const s = {};
    liveValue(s, video(1200));
    for (let i = 0; i < HOLD_POLLS; i++) {
      expect(liveValue(s, i % 2 ? null : video(null))).toEqual({ viewers: 1200, online: true, estimated: true });
    }
    expect(liveValue(s, video(null))).toEqual({ viewers: 0, online: false, estimated: false });
  });

  test('fin confirmée par YouTube : 0 tout de suite', () => {
    const s = {};
    liveValue(s, video(1200));
    expect(liveValue(s, video(null, new Date()))).toMatchObject({ viewers: 0, online: false });
  });

  test('jamais en direct : rien à garder', () => {
    expect(liveValue({}, video(null))).toMatchObject({ viewers: 0, online: false });
  });
});

describe('rythme des relevés avant le direct', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  const opts = { now, pollMs: 10_000, idleMs: 60_000 };

  test('sans heure programmée : rythme d\'attente normal', () => {
    expect(idleDelayMs(null, opts)).toBe(60_000);
  });

  test('loin du début : relevés espacés, sans dépasser 15 min avant l\'heure prévue', () => {
    expect(idleDelayMs(now + 3 * 24 * 60 * MIN, opts)).toBe(30 * MIN);
    expect(idleDelayMs(now + 3 * 60 * MIN, opts)).toBe(10 * MIN);
    expect(idleDelayMs(now + 20 * MIN, opts)).toBe(60_000);
    expect(idleDelayMs(now + 6 * 60 * MIN + 5 * MIN, opts)).toBe(30 * MIN);
    expect(idleDelayMs(now + 70 * MIN, opts)).toBe(10 * MIN);
  });

  test('à l\'approche et en retard : relevés rapprochés', () => {
    expect(idleDelayMs(now + 10 * MIN, opts)).toBe(15_000);
    expect(idleDelayMs(now - 30 * MIN, opts)).toBe(15_000);
    expect(idleDelayMs(now - 10 * MIN, { ...opts, pollMs: 30_000 })).toBe(30_000);
  });

  test('heure prévue dépassée de loin : retour au rythme d\'attente', () => {
    expect(idleDelayMs(now - 5 * 60 * MIN, opts)).toBe(60_000);
  });

  test('début programmé : le plus tôt, seulement si tous les streams en ont un', () => {
    const a = { scheduled_start_at: new Date(now + 60 * MIN) };
    const b = { scheduled_start_at: new Date(now + 30 * MIN) };
    expect(scheduledStart([a, b])).toBe(now + 30 * MIN);
    expect(scheduledStart([a, {}])).toBeNull();
    expect(scheduledStart([])).toBeNull();
  });
});
