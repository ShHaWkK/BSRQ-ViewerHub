// Client minimal de l'API YouTube Data v3 (videos.list).
// Un appel coûte 1 unité de quota, quelles que soient les parties demandées, pour 50 vidéos au plus.

const API_BASE = () => (process.env.YT_API_BASE || 'https://www.googleapis.com/youtube/v3').replace(/\/+$/, '');
const TIMEOUT_MS = 10_000;
export const MAX_IDS_PER_CALL = 50;

// Ne garder que les champs utiles : réponse bien plus légère à chaque relevé
const FIELDS = 'items(id,snippet(title,channelTitle),'
  + 'liveStreamingDetails(actualStartTime,actualEndTime,scheduledStartTime,concurrentViewers),'
  + 'statistics(viewCount,likeCount,commentCount))';

export class YoutubeError extends Error {
  // kind : 'quota' (quota épuisé ou limite), 'auth' (clé invalide), 'http', 'network', 'config'
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

// Prévenu à chaque appel envoyé à YouTube (1 unité de quota), pour le budget du jour
let onCall = () => {};
export function setQuotaListener(fn) {
  onCall = typeof fn === 'function' ? fn : () => {};
}

export function chunk(list, size = MAX_IDS_PER_CALL) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const toInt = (v) => (v === undefined || v === null || v === '' ? null : Number.parseInt(v, 10));
const toDate = (v) => (v ? new Date(v) : null);

// Transforme un item YouTube en objet simple
export function parseVideo(item) {
  const live = item.liveStreamingDetails || {};
  const stats = item.statistics || {};
  return {
    id: item.id,
    title: item.snippet?.title ?? null,
    channelTitle: item.snippet?.channelTitle ?? null,
    actualStartAt: toDate(live.actualStartTime),
    actualEndAt: toDate(live.actualEndTime),
    scheduledStartAt: toDate(live.scheduledStartTime),
    // concurrentViewers n'est présent que pendant le direct
    concurrentViewers: toInt(live.concurrentViewers),
    viewCount: toInt(stats.viewCount),
    // likeCount absent si la chaîne masque les likes, commentCount si les commentaires sont fermés
    likeCount: toInt(stats.likeCount),
    commentCount: toInt(stats.commentCount),
  };
}

async function callOnce(ids, parts) {
  const key = process.env.YT_API_KEY;
  if (!key) throw new YoutubeError('config', 'YT_API_KEY manquante');
  const url = new URL(`${API_BASE()}/videos`);
  url.searchParams.set('part', parts);
  url.searchParams.set('id', ids.join(','));
  url.searchParams.set('fields', FIELDS);

  let res;
  onCall(1);
  try {
    // Clé dans un en-tête plutôt que dans l'URL : elle n'apparaît pas dans les journaux des proxys
    res = await fetch(url, { headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new YoutubeError('network', `YouTube injoignable : ${e.message}`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = body?.error?.errors?.[0]?.reason || '';
    if (/quota|rateLimit/i.test(reason)) throw new YoutubeError('quota', `Quota YouTube : ${reason}`);
    if (res.status === 400 && /key/i.test(reason)) throw new YoutubeError('auth', 'Clé API YouTube invalide');
    if (res.status === 403) throw new YoutubeError('auth', `Accès refusé par YouTube : ${reason}`);
    throw new YoutubeError('http', `YouTube HTTP ${res.status} ${reason}`);
  }
  return (body.items || []).map(parseVideo);
}

// Renvoie une Map videoId -> vidéo. Une vidéo absente de la Map est introuvable (supprimée, privée).
export async function fetchVideos(videoIds, parts = 'snippet,liveStreamingDetails,statistics') {
  const unique = [...new Set(videoIds.filter(Boolean))];
  const found = new Map();
  for (const ids of chunk(unique)) {
    for (const video of await callOnce(ids, parts)) found.set(video.id, video);
  }
  return found;
}
