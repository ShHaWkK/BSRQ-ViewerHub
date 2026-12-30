import { heuristicScore, simpleQuery } from '../src/discover.js';

describe('découverte : sans Claude', () => {
  test('mots-clés tirés du nom de l\'évènement', () => {
    expect(simpleQuery('Démo, Ariane 6 VA273')).toBe('Ariane 6 VA273');
    expect(simpleQuery('Test : Vega C (VV27)', 'Kourou')).toBe('Vega C VV27 Kourou');
  });

  test('score : en direct et dans le sujet passe devant', () => {
    const base = { channel: 'Arianespace', viewers: null };
    const live = heuristicScore({ ...base, title: 'Ariane 6 VA273 en direct', status: 'live', viewers: 4000 }, 'Ariane 6 VA273');
    const upcoming = heuristicScore({ ...base, title: 'Ariane 6 VA273', status: 'upcoming' }, 'Ariane 6 VA273');
    const offTopic = heuristicScore({ ...base, channel: 'Cuisine', title: 'Recette', status: 'live', viewers: 4000 }, 'Ariane 6 VA273');
    expect(live).toBeGreaterThan(upcoming);
    expect(upcoming).toBeGreaterThan(offTopic);
  });
});
