// Historique des lancements : résumé figé à la fin du direct, relevés des rediffusions,
// liste des lancements passés et rapport d'un lancement.
import { fetchVideos } from './youtube.js';

const HOUR = 3600_000;
const DAY = 24 * HOUR;

// Fréquence de relecture des vues après le direct : chaque heure la première semaine,
// toutes les 6 h jusqu'à un mois, puis une fois par jour.
export function refreshEveryMs(endedAt, now = Date.now()) {
  const firstTierMin = Math.max(5, Number.parseInt(process.env.REPLAY_REFRESH_MINUTES || '60', 10) || 60);
  const age = now - new Date(endedAt).getTime();
  if (age < 7 * DAY) return firstTierMin * 60_000;
  if (age < 30 * DAY) return 6 * HOUR;
  return DAY;
}

export async function insertVideoStats(pool, rows) {
  if (!rows.length) return;
  await pool.query(
    `INSERT INTO video_stats(stream_id, ts, view_count, like_count, comment_count)
     SELECT * FROM UNNEST($1::text[], $2::timestamptz[], $3::bigint[], $4::bigint[], $5::bigint[])`,
    [
      rows.map(r => r.streamId),
      rows.map(r => r.ts),
      rows.map(r => r.viewCount),
      rows.map(r => r.likeCount),
      rows.map(r => r.commentCount),
    ]
  );
}

// Pic, moment du pic et moyenne sur la durée du direct
export async function computeSummary(pool, eventId, from, to) {
  const { rows: [agg] } = await pool.query(
    `SELECT MAX(total)::int AS peak, ROUND(AVG(total))::int AS avg
     FROM samples WHERE event_id = $1 AND ts BETWEEN $2 AND $3`,
    [eventId, from, to]
  );
  const { rows: [top] } = await pool.query(
    `SELECT ts FROM samples WHERE event_id = $1 AND ts BETWEEN $2 AND $3
     ORDER BY total DESC, ts LIMIT 1`,
    [eventId, from, to]
  );
  return { peak: agg?.peak ?? 0, avg: agg?.avg ?? 0, peakAt: top?.ts ?? null };
}

// Relit vues, likes et commentaires des vidéos YouTube d'évènements terminés.
// Toutes leurs vidéos partent ensemble : 50 vidéos par appel, 1 unité de quota par appel.
export async function refreshEventsStats(pool, eventIds) {
  if (!eventIds.length) return null;
  const { rows: streams } = await pool.query(
    `SELECT id, video_id FROM streams WHERE event_id = ANY($1) AND COALESCE(platform, 'youtube') = 'youtube'`, [eventIds]
  );
  const now = new Date();
  if (streams.length) {
    const videos = await fetchVideos(streams.map(s => s.video_id), 'statistics');
    const rows = [];
    for (const s of streams) {
      const v = videos.get(s.video_id);
      if (!v) continue; // vidéo supprimée ou passée en privé : on garde les derniers relevés
      rows.push({ streamId: s.id, ts: now, viewCount: v.viewCount, likeCount: v.likeCount, commentCount: v.commentCount });
    }
    await insertVideoStats(pool, rows);
  }
  await pool.query('UPDATE events SET stats_refreshed_at = $1 WHERE id = ANY($2)', [now, eventIds]);
  return now;
}

export const refreshEventStats = (pool, eventId) => refreshEventsStats(pool, [eventId]);

// Tâche de fond : relit en une fois les évènements terminés dont la dernière lecture est assez ancienne
export async function refreshDueEvents(pool, now = Date.now()) {
  const { rows } = await pool.query(
    `SELECT id, ended_at, stats_refreshed_at FROM events
     WHERE status = 'ended' AND COALESCE(is_deleted, FALSE) = FALSE AND ended_at IS NOT NULL`
  );
  const due = rows.filter(r => !r.stats_refreshed_at
    || now - new Date(r.stats_refreshed_at).getTime() >= refreshEveryMs(r.ended_at, now));
  if (!due.length) return 0;
  try {
    await refreshEventsStats(pool, due.map(r => r.id));
  } catch (e) {
    // Quota épuisé ou panne : on réessaiera au prochain passage
    console.error('Relecture des vues impossible :', e.message);
    return 0;
  }
  return due.length;
}

export function startStatsRefresher(pool, checkEveryMs = 5 * 60_000) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await refreshDueEvents(pool); } catch (e) { console.error('Relecture des vues :', e.message); }
    finally { running = false; }
  };
  const timer = setInterval(tick, checkEveryMs);
  timer.unref?.();
  tick();
  return () => clearInterval(timer);
}

const LATEST_STATS_CTE = `
  latest AS (
    SELECT DISTINCT ON (vs.stream_id) vs.stream_id, vs.view_count, vs.like_count, vs.comment_count
    FROM video_stats vs
    JOIN streams s ON s.id = vs.stream_id
    JOIN events e ON e.id = s.event_id AND e.status = 'ended'
    ORDER BY vs.stream_id, vs.ts DESC
  )`;

// Liste des lancements terminés, du plus récent au plus ancien
export async function listHistory(pool) {
  const { rows } = await pool.query(
    `WITH ${LATEST_STATS_CTE}
     SELECT e.id, e.name, e.started_at, e.ended_at, e.peak_total, e.peak_at, e.avg_total,
            e.stats_refreshed_at, e.imported,
            COUNT(s.id)::int AS stream_count,
            COUNT(s.actual_start_at)::int AS streams_started,
            COALESCE(SUM(l.view_count), 0)::bigint AS views,
            COALESCE(SUM(l.like_count), 0)::bigint AS likes,
            COALESCE(SUM(l.comment_count), 0)::bigint AS comments
     FROM events e
     LEFT JOIN streams s ON s.event_id = e.id
     LEFT JOIN latest l ON l.stream_id = s.id
     WHERE e.status = 'ended' AND COALESCE(e.is_deleted, FALSE) = FALSE
     GROUP BY e.id
     ORDER BY COALESCE(e.started_at, e.created_at) DESC`
  );
  const launches = rows.map(r => ({
    id: r.id,
    name: r.name,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    durationMin: r.started_at && r.ended_at
      ? Math.round((new Date(r.ended_at) - new Date(r.started_at)) / 60_000) : null,
    // Lancement importé : pic et moyenne inconnus (YouTube ne garde pas l'audience en direct)
    peak: r.imported ? null : r.peak_total ?? 0,
    peakAt: r.peak_at,
    avg: r.imported ? null : r.avg_total ?? 0,
    imported: !!r.imported,
    streamCount: r.stream_count,
    streamsStarted: r.streams_started,
    views: Number(r.views),
    likes: Number(r.likes),
    comments: Number(r.comments),
    statsRefreshedAt: r.stats_refreshed_at,
  }));
  const record = launches.filter(l => l.peak !== null).reduce((best, l) => (!best || l.peak > best.peak ? l : best), null);
  // Les dates viennent de Postgres en objets Date : on compare les instants, pas le texte
  const lastMs = Math.max(0, ...launches.map(l => (l.statsRefreshedAt ? new Date(l.statsRefreshedAt).getTime() : 0)));
  const lastRefresh = lastMs ? new Date(lastMs).toISOString() : null;
  return {
    launches,
    totals: {
      launches: launches.length,
      views: launches.reduce((s, l) => s + l.views, 0),
      streams: launches.reduce((s, l) => s + l.streamCount, 0),
      record: record ? { id: record.id, name: record.name, peak: record.peak, startedAt: record.startedAt } : null,
      lastRefresh,
    },
  };
}

// Cumul des vues jour par jour après la fin du direct (J0 = fin du direct)
export function replaySeries(statsByStream, endedAt, now = Date.now(), maxDays = 30) {
  const end = new Date(endedAt).getTime();
  const days = Math.min(maxDays, Math.max(0, Math.floor((now - end) / DAY)));
  const points = [];
  for (let d = 0; d <= days; d++) {
    // J0 : relevé de fin du direct ; ensuite le dernier relevé de chaque journée (rien d'inventé avant le premier relevé)
    const limit = end + d * DAY;
    let total = 0;
    let any = false;
    for (const rows of statsByStream.values()) {
      let value = null;
      for (const r of rows) {
        if (new Date(r.ts).getTime() <= limit) value = r.view_count;
        else break;
      }
      if (value !== null) { total += Number(value); any = true; }
    }
    if (any) points.push({ day: d, views: total });
  }
  return points;
}

// Rapport complet d'un lancement : résumé, courbe, streams au pic et rediffusions
export async function getReport(pool, eventId, now = Date.now()) {
  const { rows: [ev] } = await pool.query(
    `SELECT id, name, status, created_at, started_at, ended_at, peak_total, peak_at, avg_total, stats_refreshed_at,
            imported
     FROM events WHERE id = $1 AND COALESCE(is_deleted, FALSE) = FALSE`, [eventId]
  );
  if (!ev) return null;

  const from = ev.started_at || ev.created_at;
  const to = ev.ended_at || new Date(now);
  const durationSec = Math.max(60, (new Date(to) - new Date(from)) / 1000);
  // ~240 points sur la courbe, quelle que soit la durée
  const bucketSec = Math.max(5, Math.ceil(durationSec / 240));

  const [curve, streams, atPeak, stats] = await Promise.all([
    pool.query(
      `SELECT date_bin(make_interval(secs => $4), ts, $2::timestamptz) AS ts, ROUND(AVG(total))::int AS total
       FROM samples WHERE event_id = $1 AND ts BETWEEN $2 AND $3
       GROUP BY 1 ORDER BY 1`,
      [eventId, from, to, bucketSec]
    ),
    pool.query(
      `SELECT s.id, s.label, s.custom_title, s.video_id, s.is_favorite, s.yt_title, s.channel_title,
              s.actual_start_at, s.actual_end_at,
              (SELECT MAX(concurrent_viewers) FROM stream_samples ss
               WHERE ss.stream_id = s.id AND ss.ts BETWEEN $2 AND $3)::int AS peak
       FROM streams s WHERE s.event_id = $1 ORDER BY s.created_at`,
      [eventId, from, to]
    ),
    ev.peak_at
      ? pool.query('SELECT stream_id, concurrent_viewers FROM stream_samples WHERE event_id = $1 AND ts = $2',
        [eventId, ev.peak_at])
      : Promise.resolve({ rows: [] }),
    pool.query(
      `SELECT vs.stream_id, vs.ts, vs.view_count, vs.like_count, vs.comment_count
       FROM video_stats vs JOIN streams s ON s.id = vs.stream_id
       WHERE s.event_id = $1 ORDER BY vs.stream_id, vs.ts`,
      [eventId]
    ),
  ]);

  const peakByStream = new Map(atPeak.rows.map(r => [r.stream_id, r.concurrent_viewers]));
  const statsByStream = new Map();
  for (const r of stats.rows) {
    if (!statsByStream.has(r.stream_id)) statsByStream.set(r.stream_id, []);
    statsByStream.get(r.stream_id).push(r);
  }
  const ended = ev.status === 'ended' && ev.ended_at;
  const endMs = ended ? new Date(ev.ended_at).getTime() : null;

  const streamRows = streams.rows.map(s => {
    const rows = statsByStream.get(s.id) || [];
    // Valeur à la fin du direct : dernier relevé daté au plus tard de la fin ; inconnue s'il n'y en a pas
    const atEnd = endMs ? (rows.filter(r => new Date(r.ts).getTime() <= endMs).at(-1) ?? null) : null;
    const latest = rows.at(-1) || null;
    return {
      id: s.id,
      label: s.custom_title || s.label,
      videoId: s.video_id,
      isMain: !!s.is_favorite,
      youtubeTitle: s.yt_title,
      channel: s.channel_title,
      startedAt: s.actual_start_at,
      endedAt: s.actual_end_at,
      peak: ev.imported ? null : s.peak ?? 0,
      atEventPeak: peakByStream.get(s.id) ?? null,
      viewsAtEnd: atEnd ? Number(atEnd.view_count ?? 0) : null,
      views: latest ? Number(latest.view_count ?? 0) : null,
      likes: latest?.like_count != null ? Number(latest.like_count) : null,
      comments: latest?.comment_count != null ? Number(latest.comment_count) : null,
    };
  });

  const sum = (key) => streamRows.reduce((acc, s) => acc + (s[key] ?? 0), 0);
  // Évolution depuis la fin : seulement sur les streams dont on connaît les vues à la fin
  const known = streamRows.filter(s => s.views != null && s.viewsAtEnd != null);
  return {
    event: {
      id: ev.id,
      name: ev.name,
      status: ev.status,
      startedAt: ev.started_at,
      endedAt: ev.ended_at,
      durationMin: Math.round(durationSec / 60),
      // Lancement importé après coup : pic inconnu (YouTube ne garde pas l'audience en direct)
      peak: ev.imported ? null : ev.peak_total ?? Math.max(0, ...curve.rows.map(r => r.total)),
      imported: !!ev.imported,
      peakAt: ev.peak_at,
      avg: ev.avg_total ?? null,
      statsRefreshedAt: ev.stats_refreshed_at,
    },
    curve: curve.rows,
    streams: streamRows,
    replay: {
      views: sum('views'),
      viewsAtEnd: known.length ? known.reduce((acc, s) => acc + s.viewsAtEnd, 0) : null,
      growth: known.length ? known.reduce((acc, s) => acc + s.views - s.viewsAtEnd, 0) : null,
      likes: sum('likes'),
      comments: sum('comments'),
      series: ended ? replaySeries(statsByStream, ev.ended_at, now) : [],
    },
  };
}

const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  const s = v instanceof Date ? v.toISOString() : String(v);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// CSV au format français (séparateur ;) pour ouverture directe dans Excel
export function toCsv(header, rows) {
  return '\uFEFF' + [header, ...rows].map(r => r.map(csvCell).join(';')).join('\n') + '\n';
}
