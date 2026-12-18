// Données de démonstration : trois lancements passés (chiffres inventés) pour voir l'historique en local.
// Lancer : node tools/seed-demo.js  (utilise DB_URL). À ne pas lancer sur la base de production.
import dotenv from 'dotenv';
import pool, { migrate } from '../src/db.js';
import { computeSummary, insertVideoStats } from '../src/history.js';
import { genId } from '../utils/id.js';

dotenv.config();

const DAY = 86_400_000;
const LAUNCHES = [
  { name: 'Démo, vol VA268', daysAgo: 140, minutes: 125, peak: 31600, streams: ['Arianespace', 'CNES', 'Space Affairs', 'Suguwa', 'Rocket Talk', 'Astro FR'], views: 812000 },
  { name: 'Démo, vol VA269', daysAgo: 96, minutes: 105, peak: 21450, streams: ['Arianespace', 'CNES', 'Space Affairs', 'Suguwa', 'Rocket Talk'], views: 498300 },
  { name: 'Démo, vol VA270', daysAgo: 43, minutes: 95, peak: 19870, streams: ['Arianespace', 'CNES', 'Space Affairs', 'Suguwa'], views: 412900 },
];
const SHARES = [0.39, 0.28, 0.17, 0.16, 0.08, 0.05];

// Courbe d'un direct : montée jusqu'au décollage (25 %), pic, puis décrue
const shape = (p) => (p < 0.25 ? 0.25 + 0.75 * (p / 0.25) ** 2 : 1 - 0.55 * ((p - 0.25) / 0.75));

async function seedLaunch(l) {
  const start = new Date(Date.now() - l.daysAgo * DAY);
  start.setHours(21, 50, 0, 0);
  const end = new Date(start.getTime() + l.minutes * 60_000);
  const eventId = genId();
  await pool.query(
    `INSERT INTO events(id, name, poll_interval_ms, status, started_at, ended_at, created_at)
     VALUES($1, $2, 10000, 'ended', $3, $4, $3)`, [eventId, l.name, start, end]
  );
  const shares = SHARES.slice(0, l.streams.length);
  const sum = shares.reduce((a, b) => a + b, 0);
  const streamIds = [];
  for (const [i, label] of l.streams.entries()) {
    const id = genId();
    streamIds.push(id);
    await pool.query(
      `INSERT INTO streams(id, event_id, label, video_id, is_favorite, actual_start_at, actual_end_at, channel_title, created_at)
       VALUES($1, $2, $3, $4, $5, $6, $7, $3, $8)`,
      [id, eventId, label, `DEMO${eventId.slice(0, 4)}${i}xx`.slice(0, 11), i === 0, start, end, new Date(start.getTime() + i)]
    );
  }
  // Un relevé toutes les 30 s
  const ts = []; const totals = []; const sIds = []; const sTs = []; const sV = [];
  for (let t = start.getTime(); t <= end.getTime(); t += 30_000) {
    const p = (t - start.getTime()) / (end - start);
    let total = 0;
    streamIds.forEach((sid, i) => {
      const v = Math.round(l.peak * shape(p) * (shares[i] / sum) * (1 + Math.sin(t / 90_000 + i) * 0.02));
      total += v; sIds.push(sid); sTs.push(new Date(t)); sV.push(v);
    });
    ts.push(new Date(t)); totals.push(total);
  }
  await pool.query('INSERT INTO samples(event_id, ts, total) SELECT $1, * FROM UNNEST($2::timestamptz[], $3::int[])', [eventId, ts, totals]);
  await pool.query(
    'INSERT INTO stream_samples(event_id, stream_id, ts, concurrent_viewers) SELECT $1, * FROM UNNEST($2::text[], $3::timestamptz[], $4::int[])',
    [eventId, sIds, sTs, sV]
  );
  const s = await computeSummary(pool, eventId, start, end);
  await pool.query('UPDATE events SET peak_total=$1, peak_at=$2, avg_total=$3, stats_refreshed_at=NOW() WHERE id=$4', [s.peak, s.peakAt, s.avg, eventId]);

  // Vues des rediffusions : 37 % à la fin du direct, puis croissance qui ralentit
  const rows = [];
  for (let d = 0; d <= Math.min(l.daysAgo, 30); d++) {
    const at = d === 0 ? end : new Date(end.getTime() + d * DAY);
    const factor = 0.37 + 0.63 * (1 - Math.exp(-d / 4));
    streamIds.forEach((sid, i) => {
      const views = Math.round(l.views * factor * (shares[i] / sum));
      rows.push({ streamId: sid, ts: at, viewCount: views, likeCount: Math.round(views * 0.06), commentCount: Math.round(views * 0.009) });
    });
  }
  await insertVideoStats(pool, rows);
  console.log(`${l.name} : pic ${s.peak}, moyenne ${s.avg}`);
}

await migrate();
for (const l of LAUNCHES) await seedLaunch(l);
await pool.end();
