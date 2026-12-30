// Fausse API Twitch pour essayer Road to Stats en local, sans identifiants.
// Lancer : node tools/fake-twitch.js  puis démarrer le backend avec
//   TWITCH_CLIENT_ID=local TWITCH_CLIENT_SECRET=local
//   TWITCH_API_BASE=http://127.0.0.1:4200/helix TWITCH_AUTH_BASE=http://127.0.0.1:4200/oauth2
// Toute chaîne demandée est en direct ; une chaîne dont le nom commence par « off » est hors ligne.
import http from 'node:http';

const PORT = Number(process.env.FAKE_TWITCH_PORT || 4200);
const startedAt = new Date().toISOString();

function viewers(login, now) {
  const hash = [...login].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 11);
  return Math.round(300 + (hash % 7) * 120 + Math.sin(now / 9000 + hash) * 40);
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('Content-Type', 'application/json');
  if (url.pathname === '/oauth2/token') {
    return res.end(JSON.stringify({ access_token: 'jeton-local', expires_in: 3600, token_type: 'bearer' }));
  }
  if (url.pathname === '/helix/users') {
    const login = (url.searchParams.get('login') || '').toLowerCase();
    return res.end(JSON.stringify({ data: login ? [{ login, display_name: login }] : [] }));
  }
  if (url.pathname === '/helix/search/channels') {
    const q = (url.searchParams.get('query') || '').toLowerCase();
    const data = ['spaceaffairslive', 'ariane_fans', 'cuisine_live']
      .filter(l => q.split(/\s+/).some(w => w.length > 1 && (l.includes(w) || (w.startsWith('ariane') && l !== 'cuisine_live'))))
      .map(l => ({ broadcaster_login: l, display_name: l, title: `Direct ${l}`, is_live: true }));
    return res.end(JSON.stringify({ data }));
  }
  if (url.pathname === '/helix/streams') {
    const now = Date.now();
    const data = url.searchParams.getAll('user_login').filter(l => !l.startsWith('off')).map(l => ({
      user_login: l, user_name: l, type: 'live', title: `Direct ${l}`, viewer_count: viewers(l, now), started_at: startedAt,
    }));
    return res.end(JSON.stringify({ data }));
  }
  res.statusCode = 404;
  res.end('{}');
}).listen(PORT, () => console.log(`Fausse API Twitch sur http://127.0.0.1:${PORT}`));
