// Fausse API YouTube pour essayer Road to Stats en local, sans clé ni quota.
// Lancer : node tools/fake-youtube.js  puis démarrer le backend avec YT_API_BASE=http://127.0.0.1:4100
// Toute vidéo demandée est « en direct » ; elle se termine après FAKE_END_AFTER_MIN minutes (défaut 30).
import http from 'node:http';

const PORT = Number(process.env.FAKE_YT_PORT || 4100);
const END_AFTER_MS = Number(process.env.FAKE_END_AFTER_MIN || 30) * 60_000;
const startedAt = Date.now();

// Audience d'un stream : montée, pic vers 40 % du direct, puis lente décrue
function viewers(id, now) {
  const hash = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7);
  const weight = 0.3 + (hash % 10) * 0.12;
  const p = Math.min(1, (now - startedAt) / END_AFTER_MS);
  const curve = p < 0.4 ? p / 0.4 : 1 - (p - 0.4) * 0.9;
  const noise = Math.sin(now / 7000 + id.length) * 0.04;
  return Math.max(0, Math.round(6000 * weight * (0.15 + 0.85 * curve) * (1 + noise)));
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean);
  const now = Date.now();
  const ended = now - startedAt >= END_AFTER_MS;
  const items = ids.map(id => ({
    id,
    snippet: { title: `Direct ${id}`, channelTitle: `Chaîne ${id.slice(0, 4)}` },
    liveStreamingDetails: {
      actualStartTime: new Date(startedAt).toISOString(),
      ...(ended
        ? { actualEndTime: new Date(startedAt + END_AFTER_MS).toISOString() }
        : { concurrentViewers: String(viewers(id, now)) }),
    },
    statistics: {
      viewCount: String(Math.round(viewers(id, startedAt + END_AFTER_MS * 0.4) * 3 + (now - startedAt) / 50)),
      likeCount: String(Math.round(viewers(id, startedAt + END_AFTER_MS * 0.4) / 4)),
      commentCount: String(Math.round(viewers(id, startedAt + END_AFTER_MS * 0.4) / 30)),
    },
  }));
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ items }));
}).listen(PORT, () => console.log(`Fausse API YouTube sur http://127.0.0.1:${PORT}`));
