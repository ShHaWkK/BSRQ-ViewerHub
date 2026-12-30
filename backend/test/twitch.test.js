import http from 'node:http';
import { extractTwitchLogin, fetchChannels } from '../src/twitch.js';

describe('liens Twitch', () => {
  test.each([
    ['https://www.twitch.tv/SpaceChan', 'spacechan'],
    ['twitch.tv/arianespace?ref=x', 'arianespace'],
    ['https://m.twitch.tv/cnes/', 'cnes'],
  ])('%s', (input, login) => expect(extractTwitchLogin(input)).toBe(login));

  test.each([
    'https://www.twitch.tv/videos/123456',
    'https://www.youtube.com/watch?v=AAAAAAAAAAA',
    'AAAAAAAAAAA',
    '',
  ])('pas une chaîne : %s', (input) => expect(extractTwitchLogin(input)).toBeNull());
});

describe('API Twitch', () => {
  const tw = { tokens: 0, calls: [], headers: null };
  let server;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      res.setHeader('Content-Type', 'application/json');
      if (url.pathname === '/oauth2/token') {
        tw.tokens++;
        return res.end(JSON.stringify({ access_token: `jeton-${tw.tokens}`, expires_in: 3600 }));
      }
      tw.headers = { client: req.headers['client-id'], auth: req.headers.authorization };
      const logins = url.searchParams.getAll('user_login');
      tw.calls.push(logins.length);
      // Une chaîne sur deux est en direct
      res.end(JSON.stringify({
        data: logins.filter((_, i) => i % 2 === 0).map(l => ({
          user_login: l, user_name: l.toUpperCase(), type: 'live', title: 'Lancement', viewer_count: 120,
          started_at: '2026-12-30T08:00:00Z',
        })),
      }));
    });
    await new Promise(r => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}`;
    Object.assign(process.env, {
      TWITCH_CLIENT_ID: 'client-test', TWITCH_CLIENT_SECRET: 'secret-test',
      TWITCH_API_BASE: `${base}/helix`, TWITCH_AUTH_BASE: `${base}/oauth2`,
    });
  });

  afterAll(() => server.close());

  test('150 chaînes : 2 appels (100 au plus par appel), un seul jeton', async () => {
    const logins = Array.from({ length: 150 }, (_, i) => `chaine${i}`);
    const live = await fetchChannels(logins);
    expect(tw.calls).toEqual([100, 50]);
    expect(tw.tokens).toBe(1);
    expect(tw.headers).toEqual({ client: 'client-test', auth: 'Bearer jeton-1' });
    expect(live.size).toBe(75);
    expect(live.get('chaine0')).toMatchObject({ viewers: 120, displayName: 'CHAINE0' });
    expect(live.has('chaine1')).toBe(false); // hors ligne : absente, sans erreur
    await fetchChannels(['chaine0']);
    expect(tw.tokens).toBe(1); // jeton réutilisé
  });
});
