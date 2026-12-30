// Test d'intégration : un lancement complet avec une fausse API YouTube.
// Nécessite PostgreSQL : TEST_DB_URL=postgres://... npm test (la base est vidée).
import http from 'node:http';
import request from 'supertest';

const DB = process.env.TEST_DB_URL;
const describeDb = DB ? describe : describe.skip;

// Fausse API YouTube : réponses pilotées par le test
const yt = { videos: {}, fail: null, calls: 0 };
function fakeYoutube() {
  return http.createServer((req, res) => {
    yt.calls++;
    const url = new URL(req.url, 'http://x');
    yt.lastKey = { header: req.headers['x-goog-api-key'], inUrl: url.searchParams.has('key') };
    res.setHeader('Content-Type', 'application/json');
    if (yt.fail === 'quota') {
      res.statusCode = 403;
      return res.end(JSON.stringify({ error: { errors: [{ reason: 'quotaExceeded' }] } }));
    }
    if (yt.fail === 'down') {
      res.statusCode = 500;
      return res.end('{}');
    }
    const ids = url.searchParams.get('id').split(',');
    res.end(JSON.stringify({ items: ids.filter(id => yt.videos[id]).map(id => ({ id, ...yt.videos[id] })) }));
  });
}

// Début du direct une heure avant le test : les relevés tombent pendant le direct
const START = new Date(Date.now() - 3600_000).toISOString();

const video = ({ viewers, start, end, views = 1000, likes = 50, comments = 5 }) => ({
  snippet: { title: 'Lancement', channelTitle: 'Chaîne' },
  liveStreamingDetails: {
    scheduledStartTime: '2026-12-17T21:50:00Z',
    ...(start ? { actualStartTime: start } : {}),
    ...(end ? { actualEndTime: end } : {}),
    ...(viewers !== undefined && !end ? { concurrentViewers: String(viewers) } : {}),
  },
  statistics: { viewCount: String(views), likeCount: String(likes), commentCount: String(comments) },
});

describeDb('historique des lancements', () => {
  let app; let internals; let pool; let server; let admin; let client; let eventId;

  beforeAll(async () => {
    server = fakeYoutube();
    await new Promise(r => server.listen(0, r));
    Object.assign(process.env, {
      DB_URL: DB,
      YT_API_KEY: 'test',
      YT_API_BASE: `http://127.0.0.1:${server.address().port}`,
      ADMIN_PASSWORD: 'admin-test',
      CLIENT_PASSWORD: 'client-test',
      AUTH_SECRET: 'secret-test',
      END_GRACE_MINUTES: '0',
    });
    ({ default: pool } = await import('../src/db.js'));
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    const mod = await import('../src/server.js');
    app = mod.app;
    internals = mod.internals;
    await mod.init({ background: false });

    const login = async (aud, password) => {
      const res = await request(app).post('/auth/login').send({ aud, password });
      expect(res.status).toBe(200);
      return res.headers['set-cookie'][0].split(';')[0];
    };
    admin = await login('admin', 'admin-test');
    client = await login('client', 'client-test');
  });

  afterAll(async () => {
    for (const ev of internals.events.values()) internals.stopPolling(ev);
    server.close();
    await pool.end();
  });

  const poll = () => internals.pollOnce(internals.events.get(eventId));

  test('les données sont protégées par la connexion', async () => {
    expect((await request(app).get('/events')).status).toBe(401);
    expect((await request(app).get('/history')).status).toBe(401);
    expect((await request(app).post('/auth/login').send({ aud: 'client', password: 'mauvais' })).status).toBe(401);
    expect((await request(app).post('/events').set('Cookie', client).send({ name: 'x' })).status).toBe(401);
  });

  test('un lien de redirection externe est refusé', async () => {
    const login = await request(app).post('/auth/magic').set('Cookie', admin)
      .send({ redirect: '//site-externe.example', aud: 'client' });
    expect(login.status).toBe(400);
  });

  test('création d\'un évènement avec deux streams', async () => {
    const res = await request(app).post('/events').set('Cookie', admin).send({ name: 'Vol VA271', pollIntervalSec: 10 });
    expect(res.status).toBe(200);
    eventId = res.body.id;
    for (const id of ['AAAAAAAAAAA', 'BBBBBBBBBBB']) {
      const s = await request(app).post(`/events/${eventId}/streams`).set('Cookie', admin).send({ urlOrId: id, label: id });
      expect(s.status).toBe(200);
    }
    internals.stopPolling(internals.events.get(eventId));
  });

  test('la clé YouTube part dans un en-tête, jamais dans l\'URL', async () => {
    yt.videos = { AAAAAAAAAAA: video({}), BBBBBBBBBBB: video({}) };
    await poll();
    expect(yt.lastKey).toEqual({ header: 'test', inUrl: false });
  });

  test('avant le direct : rien n\'est enregistré et le suivi ralentit', async () => {
    yt.videos = { AAAAAAAAAAA: video({}), BBBBBBBBBBB: video({}) };
    const next = await poll();
    expect(next).toBeGreaterThanOrEqual(60_000);
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM samples WHERE event_id=$1', [eventId]);
    expect(rows[0].n).toBe(0);
  });

  test('pendant le direct : relevés enregistrés et heure de début réelle', async () => {
    const start = START;
    for (const [a, b] of [[100, 50], [300, 120], [200, 80]]) {
      yt.videos = {
        AAAAAAAAAAA: video({ viewers: a, start, views: 5000 }),
        BBBBBBBBBBB: video({ viewers: b, start, views: 2000 }),
      };
      await poll();
    }
    const ev = internals.events.get(eventId);
    expect(new Date(ev.started_at).toISOString()).toBe(START);
    expect(ev.state.total).toBe(280);
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM stream_samples WHERE event_id=$1', [eventId]);
    expect(rows[0].n).toBe(6);
  });

  test('un stream absent le temps d\'un relevé garde sa valeur au lieu de tomber à 0', async () => {
    yt.videos = {
      AAAAAAAAAAA: video({ viewers: 200, start: START, views: 5000 }),
      BBBBBBBBBBB: video({ start: START, views: 2000 }), // concurrentViewers omis par YouTube
    };
    await poll();
    let ev = internals.events.get(eventId);
    expect(ev.state.total).toBe(280);
    const b = Object.values(ev.state.streams).find(s => s.current === 80);
    expect(b).toMatchObject({ online: true, estimated: true, likes: 50, comments: 5, views: 2000 });
    // Toujours absent après plusieurs relevés : le stream retombe à 0
    for (let i = 0; i < 3; i++) await poll();
    ev = internals.events.get(eventId);
    expect(ev.state.total).toBe(200);
    yt.videos.BBBBBBBBBBB = video({ viewers: 80, start: START, views: 2000 });
    await poll();
    expect(internals.events.get(eventId).state.total).toBe(280);
  });

  test('une panne de YouTube ne désactive pas les streams', async () => {
    yt.fail = 'down';
    for (let i = 0; i < 4; i++) await poll();
    yt.fail = null;
    expect(internals.events.get(eventId).streams.every(s => !s.is_disabled && !s.failure_count)).toBe(true);
  });

  test('quota épuisé : le suivi se met en pause au lieu d\'insister', async () => {
    yt.fail = 'quota';
    const next = await poll();
    expect(next).toBe(15 * 60_000);
    const calls = yt.calls;
    await poll();
    expect(yt.calls).toBe(calls); // aucun appel pendant la pause
    yt.fail = null;
    internals.events.get(eventId).quotaPausedUntil = null;
  });

  test('fin du direct détectée : résumé figé', async () => {
    const start = START;
    const end = new Date().toISOString();
    yt.videos = {
      AAAAAAAAAAA: video({ start, end, views: 6100 }),
      BBBBBBBBBBB: video({ start, end, views: 2500 }),
    };
    await poll();
    const ev = internals.events.get(eventId);
    expect(ev.status).toBe('ended');
    expect(ev.peak_total).toBe(420);
    expect(new Date(ev.ended_at).toISOString()).toBe(end);
  });

  test('historique : le lancement apparaît avec son pic', async () => {
    const res = await request(app).get('/history').set('Cookie', client);
    expect(res.status).toBe(200);
    const launch = res.body.launches.find(l => l.id === eventId);
    expect(launch).toMatchObject({ peak: 420, streamCount: 2, streamsStarted: 2 });
    expect(launch.views).toBe(8600); // derniers relevés pris pendant le direct
  });

  test('comparaison : le lancement suivant se compare au précédent, minute par minute', async () => {
    const res = await request(app).post('/events').set('Cookie', admin).send({ name: 'Vol VA272', pollIntervalSec: 10 });
    const next = internals.events.get(res.body.id);
    internals.stopPolling(next);
    const cmp = await request(app).get(`/events/${next.id}/compare`).set('Cookie', client);
    expect(cmp.status).toBe(200);
    expect(cmp.body.previous).toMatchObject({ id: eventId, name: 'Vol VA271', peak: 420 });
    expect(cmp.body.series.length).toBeGreaterThan(0);
    expect(cmp.body.series[0].minute).toBeGreaterThanOrEqual(0);
    // Le premier lancement n'a pas de précédent
    const first = await request(app).get(`/events/${eventId}/compare`).set('Cookie', client);
    expect(first.body.previous).toBeNull();
    await request(app).delete(`/events/${next.id}`).set('Cookie', admin);
  });

  test('mettre à jour : les vues des rediffusions sont relues', async () => {
    await pool.query('UPDATE events SET stats_refreshed_at = NULL WHERE id = $1', [eventId]);
    yt.videos.AAAAAAAAAAA.statistics.viewCount = '18000';
    yt.videos.BBBBBBBBBBB.statistics.viewCount = '9000';
    const res = await request(app).post(`/events/${eventId}/stats/refresh`).set('Cookie', client);
    expect(res.status).toBe(200);
    expect(res.body.replay.views).toBe(27000);
    expect(res.body.replay.viewsAtEnd).toBe(8600);
    expect(res.body.event.peak).toBe(420);
    expect(res.body.curve.length).toBeGreaterThan(0);
    expect(res.body.streams.map(s => s.atEventPeak).sort()).toEqual([120, 300]);
  });

  test('historique : la dernière mise à jour est la plus récente, pas la dernière par ordre alphabétique', async () => {
    // « Wed Dec 16 » passe après « Fri Dec 18 » si l'on trie les dates comme du texte
    await pool.query("UPDATE events SET stats_refreshed_at = '2026-12-18T10:00:00Z' WHERE id = $1", [eventId]);
    await pool.query(`INSERT INTO events (id, name, poll_interval_ms, status, started_at, ended_at, stats_refreshed_at)
      VALUES ('test-older', 'Vol ancien', 10000, 'ended', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z', '2026-12-16T10:00:00Z')`);
    try {
      const res = await request(app).get('/history').set('Cookie', client);
      expect(res.body.totals.lastRefresh).toBe('2026-12-18T10:00:00.000Z');
    } finally {
      await pool.query("DELETE FROM events WHERE id = 'test-older'");
    }
  });

  test('les routes répondent aussi avec le préfixe /api (proxy qui ne le retire pas)', async () => {
    const res = await request(app).get('/api/history').set('Cookie', client);
    expect(res.status).toBe(200);
    expect(res.body.launches.length).toBeGreaterThan(0);
  });

  test('export CSV de l\'historique', async () => {
    const res = await request(app).get('/history.csv').set('Cookie', client);
    expect(res.status).toBe(200);
    expect(res.text).toContain('Vol VA271;');
  });

  test('un évènement terminé reste lisible au-delà de 7 jours', async () => {
    const res = await request(app).get(`/events/${eventId}/history?streams=1`).set('Cookie', client);
    expect(res.body.history.map(h => h.total).slice(0, 3)).toEqual([150, 420, 280]);
  });

  // Premier démarrage après la mise à jour : les anciens évènements arrivent « en cours » par défaut
  describe('mise à jour du site avec d\'anciens lancements', () => {
    const OLD_START = '2026-11-01T20:00:00.000Z';
    const OLD_END = '2026-11-01T21:00:00.000Z';
    const pollId = (id) => internals.pollOnce(internals.events.get(id));

    beforeAll(async () => {
      await pool.query(`INSERT INTO events (id, name, poll_interval_ms, created_at) VALUES
        ('old-nodata', 'Ancien sans relevés', 10000, '2026-11-01T10:00:00Z'),
        ('old-data', 'Ancien avec relevés', 10000, '2026-11-01T10:00:00Z'),
        ('old-gone', 'Ancien vidéo supprimée', 10000, '2026-11-01T10:00:00Z')`);
      await pool.query(`INSERT INTO streams (id, event_id, video_id, label) VALUES
        ('s-nodata', 'old-nodata', 'CCCCCCCCCCC', 'C'),
        ('s-data', 'old-data', 'DDDDDDDDDDD', 'D'),
        ('s-gone', 'old-gone', 'EEEEEEEEEEE', 'E')`);
      // Relevés de l'ancien site ; la migration a déduit le début du premier relevé non nul
      for (const [id, sid] of [['old-data', 's-data'], ['old-gone', 's-gone']]) {
        for (const [min, total] of [[5, 100], [20, 500], [40, 300]]) {
          const ts = new Date(Date.parse(OLD_START) + min * 60_000).toISOString();
          await pool.query('INSERT INTO samples (event_id, ts, total) VALUES ($1, $2, $3)', [id, ts, total]);
          await pool.query('INSERT INTO stream_samples (event_id, stream_id, ts, concurrent_viewers) VALUES ($1, $2, $3, $4)', [id, sid, ts, total]);
        }
        await pool.query("UPDATE events SET started_at = (SELECT MIN(ts) FROM samples WHERE event_id = $1 AND total > 0) WHERE id = $1", [id]);
      }
      await internals.loadEvents({ poll: false });
      yt.videos = {
        CCCCCCCCCCC: video({ start: OLD_START, end: OLD_END, views: 4000 }),
        DDDDDDDDDDD: video({ start: OLD_START, end: OLD_END, views: 9000 }),
      };
    });

    test('un ancien lancement sans relevés se clôt avec ses vraies heures', async () => {
      await pollId('old-nodata');
      const ev = internals.events.get('old-nodata');
      expect(ev.status).toBe('ended');
      expect(new Date(ev.started_at).toISOString()).toBe(OLD_START);
      expect(new Date(ev.ended_at).toISOString()).toBe(OLD_END);
    });

    test('un ancien lancement avec relevés garde son pic, sans inventer les vues de fin', async () => {
      await pollId('old-data');
      const ev = internals.events.get('old-data');
      expect(ev.status).toBe('ended');
      expect(ev.peak_total).toBe(500);
      const res = await request(app).get('/events/old-data/report').set('Cookie', client);
      expect(res.body.replay.views).toBe(9000);
      expect(res.body.replay.viewsAtEnd).toBeNull(); // pas relevées à l'époque
      expect(res.body.replay.growth).toBeNull();
    });

    test('toutes les vidéos supprimées : le direct se clôt à la fin des relevés', async () => {
      for (let i = 0; i < 3; i++) await pollId('old-gone');
      const ev = internals.events.get('old-gone');
      expect(ev.streams.every(s => s.is_disabled)).toBe(true);
      expect(ev.status).toBe('ended');
      expect(new Date(ev.ended_at).toISOString()).toBe(new Date(Date.parse(OLD_START) + 40 * 60_000).toISOString());
      expect(ev.peak_total).toBe(500);
    });
  });
});
