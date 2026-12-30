// Fausse API YouTube pour essayer Road to Stats en local, sans clé ni quota.
// Lancer : node tools/fake-youtube.js  puis démarrer le backend avec YT_API_BASE=http://127.0.0.1:4100
// Toute vidéo demandée est « en direct » ; elle se termine après FAKE_END_AFTER_MIN minutes (défaut 30).
// Une vidéo dont l'ID commence par SCHED est programmée dans 40 min et pas encore commencée.
// FAKE_DROP_RATE (0 à 1) : part des réponses où YouTube omet le nombre de spectateurs, comme en vrai.
// /search : quelques directs de lancement (en cours, programmés, et passés avec eventType=completed).
// Une vidéo dont l'ID commence par PAST est un direct terminé il y a plusieurs semaines.
import http from 'node:http';

const PORT = Number(process.env.FAKE_YT_PORT || 4100);
const END_AFTER_MS = Number(process.env.FAKE_END_AFTER_MIN || 30) * 60_000;
const startedAt = Date.now();
const DROP_RATE = Number(process.env.FAKE_DROP_RATE || 0);

// Audience d'un stream : montée, pic vers 40 % du direct, puis lente décrue
function viewers(id, now) {
  const hash = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7);
  const weight = 0.3 + (hash % 10) * 0.12;
  const p = Math.min(1, (now - startedAt) / END_AFTER_MS);
  const curve = p < 0.4 ? p / 0.4 : 1 - (p - 0.4) * 0.9;
  const noise = Math.sin(now / 7000 + id.length) * 0.04;
  return Math.max(0, Math.round(6000 * weight * (0.15 + 0.85 * curve) * (1 + noise)));
}

// Catalogue de la recherche : id -> titre, chaîne
const CATALOG = {
  LIVEaria001: ['Ariane 6 VA273 : lancement en direct', 'Arianespace'],
  LIVEcnes002: ['Suivez le lancement Ariane 6 VA273 en direct', 'CNES'],
  LIVEesa0003: ['Ariane 6 launch VA273 live', 'European Space Agency, ESA'],
  SCHEDspac04: ['🔴 Ariane 6 VA273 - live coverage & countdown', 'Space Affairs'],
  LIVEcook005: ['Recette du jour en direct', 'Cuisine TV'],
  PASTva27201: ['Ariane 6 VA272 : lancement en direct', 'Arianespace'],
  PASTva27202: ['Lancement Ariane 6 VA272 en direct', 'CNES'],
  PASTvv27003: ['Vega C VV27 : lancement en direct', 'Arianespace'],
  PASTva27104: ['Ariane 6 VA271 launch replay', 'European Space Agency, ESA'],
};
const DAY = 86_400_000;
const PAST_START = { PASTva27201: 12, PASTva27202: 12, PASTvv27003: 33, PASTva27104: 54 };
const info = (id) => CATALOG[id] || [`Direct ${id}`, `Chaîne ${id.slice(0, 4)}`];

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.endsWith('/search')) {
    const words = (url.searchParams.get('q') || '').toLowerCase().split(/\s+/).filter(w => w.length > 1);
    const past = url.searchParams.get('eventType') === 'completed';
    const items = Object.entries(CATALOG)
      .filter(([id]) => (past ? id.startsWith('PAST') : !id.startsWith('PAST')))
      .filter(([, [title, channel]]) => words.some(w => `${title} ${channel}`.toLowerCase().includes(w)))
      .map(([id, [title, channel]]) => ({
        id: { videoId: id },
        snippet: {
          title, channelTitle: channel,
          liveBroadcastContent: past ? 'none' : id.startsWith('SCHED') ? 'upcoming' : 'live',
          publishedAt: new Date(startedAt - (PAST_START[id] || 0) * DAY).toISOString(),
        },
      }));
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ items }));
  }
  const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean);
  const now = Date.now();
  const ended = now - startedAt >= END_AFTER_MS;
  const items = ids.map(id => (id.startsWith('PAST') ? {
    id,
    snippet: { title: info(id)[0], channelTitle: info(id)[1] },
    liveStreamingDetails: {
      actualStartTime: new Date(startedAt - (PAST_START[id] || 20) * DAY).toISOString(),
      actualEndTime: new Date(startedAt - (PAST_START[id] || 20) * DAY + 75 * 60_000).toISOString(),
    },
    statistics: { viewCount: String(40_000 + (id.charCodeAt(6) % 9) * 9_000), likeCount: '2100', commentCount: '340' },
  } : id.startsWith('SCHED') ? {
    id,
    snippet: { title: info(id)[0], channelTitle: info(id)[1] },
    liveStreamingDetails: { scheduledStartTime: new Date(startedAt + 40 * 60_000).toISOString() },
    statistics: { viewCount: '0', likeCount: '0', commentCount: '0' },
  } : {
    id,
    snippet: { title: info(id)[0], channelTitle: info(id)[1] },
    liveStreamingDetails: {
      actualStartTime: new Date(startedAt).toISOString(),
      ...(ended
        ? { actualEndTime: new Date(startedAt + END_AFTER_MS).toISOString() }
        : Math.random() < DROP_RATE ? {} : { concurrentViewers: String(viewers(id, now)) }),
    },
    statistics: {
      viewCount: String(Math.round(viewers(id, startedAt + END_AFTER_MS * 0.4) * 3 + (now - startedAt) / 50)),
      likeCount: String(Math.round((viewers(id, startedAt + END_AFTER_MS * 0.4) / 4) * Math.min(1, 0.2 + (now - startedAt) / END_AFTER_MS))),
      commentCount: String(Math.round((viewers(id, startedAt + END_AFTER_MS * 0.4) / 30) * Math.min(1, 0.2 + (now - startedAt) / END_AFTER_MS))),
    },
  }));
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ items }));
}).listen(PORT, () => console.log(`Fausse API YouTube sur http://127.0.0.1:${PORT}`));
