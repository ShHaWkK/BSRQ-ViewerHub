// Test d'intégration : un lancement complet avec une fausse API YouTube.
// Nécessite PostgreSQL : TEST_DB_URL=postgres://... npm test (la base est vidée).
import http from 'node:http';
import request from 'supertest';

const DB = process.env.TEST_DB_URL;
const describeDb = DB ? describe : describe.skip;

// Fausse API YouTube : réponses pilotées par le test
const yt = { videos: {}, fail: null, calls: 0, search: [], searches: [] };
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
    if (url.pathname.endsWith('/search')) {
      yt.searches.push(Object.fromEntries(url.searchParams));
      return res.end(JSON.stringify({ items: yt.search }));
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

  // Plusieurs évènements en même temps, avec YouTube et Twitch
  describe('relevé commun et Twitch', () => {
    const tw = { live: {}, calls: 0 };
    let twServer;
    const ids = {};
    const settle = () => new Promise(r => setTimeout(r, 100));

    beforeAll(async () => {
      twServer = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://x');
        res.setHeader('Content-Type', 'application/json');
        if (url.pathname.endsWith('/token')) return res.end(JSON.stringify({ access_token: 'jeton', expires_in: 3600 }));
        if (url.pathname.endsWith('/users')) {
          const login = url.searchParams.get('login');
          return res.end(JSON.stringify({ data: [{ login, display_name: 'SpaceChan' }] }));
        }
        tw.calls++;
        const logins = url.searchParams.getAll('user_login');
        res.end(JSON.stringify({
          data: logins.filter(l => tw.live[l] !== undefined).map(l => ({
            user_login: l, user_name: l, type: 'live', title: 'Décollage', viewer_count: tw.live[l], started_at: START,
          })),
        }));
      });
      await new Promise(r => twServer.listen(0, r));
      const base = `http://127.0.0.1:${twServer.address().port}`;
      Object.assign(process.env, {
        TWITCH_CLIENT_ID: 'client-test', TWITCH_CLIENT_SECRET: 'secret-test',
        TWITCH_API_BASE: `${base}/helix`, TWITCH_AUTH_BASE: `${base}/oauth2`,
      });
      const create = async (name, links) => {
        const res = await request(app).post('/events').set('Cookie', admin).send({ name, pollIntervalSec: 10 });
        for (const urlOrId of links) {
          const s = await request(app).post(`/events/${res.body.id}/streams`).set('Cookie', admin).send({ urlOrId, label: urlOrId });
          expect(s.status).toBe(200);
        }
        internals.stopPolling(internals.events.get(res.body.id));
        return res.body.id;
      };
      ids.a = await create('Vol A', ['FFFFFFFFFFF', 'GGGGGGGGGGG']);
      ids.b = await create('Vol B', ['HHHHHHHHHHH', 'https://www.twitch.tv/SpaceChan']);
      await settle();
    });

    afterAll(() => twServer.close());

    test('un lien Twitch devient un stream Twitch', () => {
      const s = internals.events.get(ids.b).streams.find(x => x.platform === 'twitch');
      expect(s.video_id).toBe('spacechan');
    });

    test('le nom d\'une chaîne Twitch est proposé à l\'ajout', async () => {
      const res = await request(app).get('/youtube/title/' + encodeURIComponent('https://twitch.tv/spacechan')).set('Cookie', admin);
      expect(res.body).toEqual({ title: 'SpaceChan', videoId: 'spacechan', platform: 'twitch' });
    });

    test('deux évènements, trois vidéos YouTube : un seul appel à YouTube', async () => {
      yt.videos = {
        FFFFFFFFFFF: video({ viewers: 100, start: START }),
        GGGGGGGGGGG: video({ viewers: 200, start: START }),
        HHHHHHHHHHH: video({ viewers: 300, start: START }),
      };
      tw.live = { spacechan: 40 };
      const before = { yt: yt.calls, tw: tw.calls, units: internals.quota.status().used };
      await internals.pollEvents([internals.events.get(ids.a), internals.events.get(ids.b)]);
      expect(yt.calls - before.yt).toBe(1);
      expect(tw.calls - before.tw).toBe(1);
      expect(internals.quota.status().used - before.units).toBe(1);
      expect(internals.events.get(ids.a).state.total).toBe(300);
      // YouTube et Twitch additionnés
      const b = internals.events.get(ids.b).state;
      expect(b.total).toBe(340);
      expect(Object.values(b.streams).find(s => s.platform === 'twitch')).toMatchObject({ current: 40, online: true, likes: null });
    });

    test('quota visible par l\'administration', async () => {
      const res = await request(app).get('/quota').set('Cookie', admin);
      expect(res.status).toBe(200);
      expect(res.body.youtube.used).toBeGreaterThan(0);
      expect(res.body.youtube.budget).toBe(9000);
      expect(res.body.twitch.configured).toBe(true);
      expect((await request(app).get('/quota').set('Cookie', client)).status).toBe(401);
    });

    test('chaîne Twitch hors ligne après le direct : le direct se clôt', async () => {
      tw.live = {};
      yt.videos.HHHHHHHHHHH = video({ start: START, end: new Date().toISOString() });
      await internals.pollEvents([internals.events.get(ids.b)]);
      expect(internals.events.get(ids.b).status).toBe('ended');
    });
  });

  describe('découverte des directs', () => {
    const claude = { calls: [], plan: null, rank: null };
    let claudeServer;
    let eventId;
    const hit = (id, title, channel, broadcast = 'live') => ({
      id: { videoId: id }, snippet: { title, channelTitle: channel, liveBroadcastContent: broadcast },
    });

    beforeAll(async () => {
      for (const k of ['TWITCH_CLIENT_ID', 'TWITCH_CLIENT_SECRET', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) delete process.env[k];
      // Fausse API Claude : réponse JSON selon la demande (mots-clés ou classement)
      claudeServer = http.createServer((req, res) => {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
          const sent = JSON.parse(body);
          claude.calls.push(sent);
          const text = sent.messages[0].content.includes('<candidats>') ? claude.rank : claude.plan;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({
            id: 'msg_test', type: 'message', role: 'assistant', model: sent.model,
            content: [{ type: 'text', text: JSON.stringify(text) }],
            stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 },
          }));
        });
      });
      await new Promise(r => claudeServer.listen(0, r));
      const created = await request(app).post('/events').set('Cookie', admin).send({ name: 'Démo, Ariane 6 VA273' });
      eventId = created.body.id;
      internals.stopPolling(internals.events.get(eventId));
      yt.fail = null;
      internals.quota.block(0); // levée du blocage laissé par le test « quota épuisé »
      yt.search = [
        hit('LIVE0000001', 'Ariane 6 VA273 en direct', 'Arianespace'),
        hit('SCHED000002', 'Ariane 6 VA273 : compte à rebours', 'CNES', 'upcoming'),
        hit('LIVE0000003', 'Recette du jour', 'Cuisine TV'),
      ];
      const titled = (v, title, channelTitle) => ({ ...v, snippet: { title, channelTitle } });
      yt.videos.LIVE0000001 = titled(video({ viewers: 5000, start: START }), 'Ariane 6 VA273 en direct', 'Arianespace');
      yt.videos.SCHED000002 = titled(video({}), 'Ariane 6 VA273 : compte à rebours', 'CNES');
      yt.videos.LIVE0000003 = titled(video({ viewers: 20, start: START }), 'Recette du jour', 'Cuisine TV');
    });

    afterAll(() => claudeServer.close());

    test('sans Claude : recherche sur le nom, 101 unités, gardée en base', async () => {
      const before = internals.quota.status().used;
      const res = await request(app).post(`/events/${eventId}/discover`).set('Cookie', admin).send({});
      expect(res.status).toBe(200);
      expect(yt.searches.at(-1).q).toBe('Ariane 6 VA273');
      expect(yt.searches.at(-1).type).toBe('video');
      expect(internals.quota.status().used - before).toBe(101);
      const { result, config } = res.body;
      expect(result.ai).toBe(false);
      expect(config.ai).toBe(false);
      expect(result.candidates.map(c => c.id)).toEqual(['LIVE0000001', 'SCHED000002', 'LIVE0000003']);
      expect(result.candidates[0]).toMatchObject({ platform: 'youtube', status: 'live', viewers: 5000, added: false });
      expect(result.candidates[1].status).toBe('upcoming');
      // Relu sans nouvelle recherche
      const searches = yt.searches.length;
      const again = await request(app).get(`/events/${eventId}/discover`).set('Cookie', admin);
      expect(again.body.result.query).toBe('Ariane 6 VA273');
      expect(yt.searches.length).toBe(searches);
      expect((await request(app).get(`/events/${eventId}/discover`).set('Cookie', client)).status).toBe(401);
    });

    test('un candidat ajouté est marqué comme suivi', async () => {
      await request(app).post(`/events/${eventId}/streams`).set('Cookie', admin).send({ urlOrId: 'LIVE0000001', label: 'Arianespace' });
      internals.stopPolling(internals.events.get(eventId));
      const res = await request(app).get(`/events/${eventId}/discover`).set('Cookie', admin);
      expect(res.body.result.candidates.find(c => c.id === 'LIVE0000001').added).toBe(true);
    });

    test('avec Claude : mots-clés choisis, classement, hors-sujet masqué', async () => {
      process.env.ANTHROPIC_API_KEY = 'test';
      process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${claudeServer.address().port}`;
      claude.plan = { youtube_query: 'Ariane 6 VA273 lancement direct', twitch_query: 'Ariane 6', explanation: 'Nom du vol et du lanceur.' };
      claude.rank = { results: [
        { key: 'youtube:LIVE0000001', relevance: 95, reason: 'Chaîne officielle' },
        { key: 'youtube:SCHED000002', relevance: 80, reason: 'Même vol, programmé' },
        { key: 'youtube:LIVE0000003', relevance: 2, reason: 'Sans rapport' },
        { key: 'youtube:INCONNU', relevance: 99, reason: 'inventé' },
      ] };
      const res = await request(app).post(`/events/${eventId}/discover`).set('Cookie', admin).send({ hint: 'Kourou' });
      expect(res.status).toBe(200);
      const { result } = res.body;
      expect(result.ai).toBe(true);
      expect(result.query).toBe('Ariane 6 VA273 lancement direct');
      expect(yt.searches.at(-1).q).toBe('Ariane 6 VA273 lancement direct');
      expect(result.candidates.map(c => c.id)).toEqual(['LIVE0000001', 'SCHED000002']);
      expect(result.hidden).toBe(1);
      expect(result.candidates[0].reason).toBe('Chaîne officielle');
      // Deux appels : mots-clés (avec la recherche précédente) puis classement
      expect(claude.calls.length).toBe(2);
      expect(claude.calls[0].messages[0].content).toContain('Recherche précédente');
      expect(claude.calls[0].messages[0].content).toContain('Kourou');
      expect(claude.calls[0].output_config.format.type).toBe('json_schema');
    });

    test('Claude en panne : recherche simple quand même', async () => {
      claude.plan = { nope: true };
      claude.rank = { nope: true };
      const res = await request(app).post(`/events/${eventId}/discover`).set('Cookie', admin).send({});
      expect(res.status).toBe(200);
      expect(res.body.result.ai).toBe(false);
      expect(res.body.result.query).toBe('Ariane 6 VA273');
      expect(res.body.result.note).toMatch(/recherche simple/);
      expect(res.body.result.candidates).toHaveLength(3);
      delete process.env.ANTHROPIC_API_KEY;
    });

    test('quota insuffisant : la recherche est refusée sans appel', async () => {
      const searches = yt.searches.length;
      const filler = internals.quota.status().remaining - 50;
      internals.quota.record(filler);
      const res = await request(app).post(`/events/${eventId}/discover`).set('Cookie', admin).send({ useAi: false });
      expect(res.status).toBe(429);
      expect(yt.searches.length).toBe(searches);
      expect(res.body.error).toMatch(/101/);
      // On rend les unités pour les tests suivants
      internals.quota.record(-filler);
    });

    test('directs passés : recherche des directs terminés puis import dans l\'historique', async () => {
      const past = video({ start: '2026-11-04T21:00:00Z', end: '2026-11-04T22:20:00Z', views: 52000, likes: 2100, comments: 300 });
      yt.videos.PAST0000001 = past;
      yt.videos.PAST0000002 = { ...past, statistics: { viewCount: '8000', likeCount: '400', commentCount: '20' } };
      yt.search = [hit('PAST0000001', 'Ariane 6 VA272 en direct', 'Arianespace', 'none'),
        hit('PAST0000002', 'VA272 live', 'ESA', 'none'), hit('LIVE0000003', 'Recette', 'Cuisine TV')];
      const found = await request(app).post('/discover/past').set('Cookie', admin).send({ query: 'Ariane 6 VA272', useAi: false });
      expect(found.status).toBe(200);
      expect(yt.searches.at(-1).eventType).toBe('completed');
      expect(found.body.result.candidates.map(c => c.id)).toEqual(['PAST0000001', 'PAST0000002']);
      expect(found.body.result.candidates[0]).toMatchObject({ status: 'ended', views: 52000 });

      const imported = await request(app).post('/discover/import').set('Cookie', admin)
        .send({ launches: [{ name: 'Ariane 6 VA272', videoIds: ['PAST0000001', 'PAST0000002'] }] });
      expect(imported.status).toBe(200);
      expect(imported.body.created).toHaveLength(1);
      const launch = (await request(app).get('/history').set('Cookie', client)).body.launches
        .find(l => l.id === imported.body.created[0].id);
      expect(launch).toMatchObject({ name: 'Ariane 6 VA272', imported: true, peak: null, streamCount: 2, views: 60000, likes: 2500 });
      expect(new Date(launch.startedAt).toISOString()).toBe('2026-11-04T21:00:00.000Z');
      const report = await request(app).get(`/events/${launch.id}/report`).set('Cookie', client);
      expect(report.body.event).toMatchObject({ imported: true, peak: null });
      // Les vidéos déjà importées sont marquées à la recherche suivante
      const again = await request(app).post('/discover/past').set('Cookie', admin).send({ query: 'Ariane 6 VA272', useAi: false });
      expect(again.body.result.candidates.every(c => c.added)).toBe(true);
    });
  });
});
