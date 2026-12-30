// Découverte des directs d'un évènement : à partir de son nom, cherche les directs YouTube
// (en cours, programmés, récents) et les chaînes Twitch en direct, puis les classe par pertinence.
// Une recherche YouTube coûte 100 unités de quota : elle ne part qu'à la demande (ou une fois
// à la création de l'évènement) et son résultat est gardé en base.
import { fetchVideos, searchVideos } from './youtube.js';
import { fetchChannels, searchChannels, twitchConfigured } from './twitch.js';
import { claudeConfigured, planSearch, rankCandidates } from './claude.js';

const RECENT_DAYS = 7;
const MIN_RELEVANCE = 25; // en dessous, Claude juge le résultat sans rapport : masqué

// Mots-clés sans Claude : le nom de l'évènement sans les mots d'organisation interne
export function simpleQuery(name, hint) {
  const cleaned = String(name)
    .replace(/\b(démo|demo|test)\b[,:]?/gi, ' ')
    .replace(/[,;:|()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [cleaned, hint].filter(Boolean).join(' ').trim().slice(0, 120);
}

const words = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .split(/[^a-z0-9]+/).filter(w => w.length > 1);

// Score sans Claude : en direct d'abord, puis programmé ; mots du nom retrouvés ; audience
export function heuristicScore(c, name) {
  const wanted = new Set(words(name).filter(w => !['demo', 'test', 'vol'].includes(w)));
  const have = new Set(words(`${c.title} ${c.channel}`));
  const hits = [...wanted].filter(w => have.has(w)).length;
  const match = wanted.size ? hits / wanted.size : 0;
  const status = { live: 40, upcoming: 30, ended: 10, video: 0 }[c.status] ?? 0;
  const audience = c.viewers ? Math.min(20, Math.log10(c.viewers + 1) * 5) : 0;
  return Math.round(status + match * 40 + audience);
}

function youtubeStatus(hit, video) {
  if (video?.actualEndAt) return 'ended';
  if (video?.concurrentViewers !== null && video?.concurrentViewers !== undefined) return 'live';
  if (hit.broadcast === 'live') return 'live';
  if (hit.broadcast === 'upcoming' || (video?.scheduledStartAt && !video?.actualStartAt)) return 'upcoming';
  return video?.actualStartAt ? 'ended' : 'video';
}

// Lance une découverte. existing : ids déjà suivis (video_id YouTube ou nom de chaîne Twitch).
// Renvoie { query, twitchQuery, ai, note, candidates, units } ; units : quota YouTube dépensé.
// mode 'past' : directs terminés, toutes dates (import dans l'historique), sans Twitch
export async function discover({ name, hint = '', previous = null, useAi = true, existing = [], mode = 'live' }) {
  const past = mode === 'past';
  const ai = useAi && claudeConfigured();
  let query = simpleQuery(name, hint);
  let twitchQuery = simpleQuery(name, '').split(' ').slice(0, 3).join(' ');
  let note = '';
  let aiUsed = false;

  if (ai) {
    try {
      const plan = await planSearch({ name, hint, previous });
      if (plan.youtubeQuery) query = plan.youtubeQuery;
      if (plan.twitchQuery) twitchQuery = plan.twitchQuery;
      note = plan.explanation;
      aiUsed = true;
    } catch (e) {
      note = `${e.message} : recherche simple sur le nom de l'évènement.`;
    }
  }

  // YouTube : 100 unités pour la recherche, 1 pour le détail des vidéos trouvées
  const hits = await searchVideos(query, past
    ? { eventType: 'completed', order: 'relevance', maxResults: 50 }
    : { publishedAfter: Date.now() - RECENT_DAYS * 86400_000 });
  const videos = hits.length ? await fetchVideos(hits.map(h => h.id)) : new Map();
  const units = 100 + (hits.length ? 1 : 0);
  const candidates = hits.map(h => {
    const v = videos.get(h.id);
    return {
      key: `youtube:${h.id}`,
      platform: 'youtube',
      id: h.id,
      title: v?.title || h.title,
      channel: v?.channelTitle || h.channelTitle,
      status: youtubeStatus(h, v),
      viewers: v?.concurrentViewers ?? null,
      scheduledAt: v?.scheduledStartAt ?? null,
      startedAt: v?.actualStartAt ?? null,
      endedAt: v?.actualEndAt ?? null,
      views: v?.viewCount ?? null,
      url: `https://www.youtube.com/watch?v=${h.id}`,
      thumbnail: `https://i.ytimg.com/vi/${h.id}/mqdefault.jpg`,
    };
  });

  // Twitch : sans quota
  let twitchNote = '';
  if (!past && twitchConfigured() && twitchQuery) {
    try {
      const channels = await searchChannels(twitchQuery);
      const live = channels.length ? await fetchChannels(channels.map(c => c.login)) : new Map();
      for (const c of channels) {
        const l = live.get(c.login);
        candidates.push({
          key: `twitch:${c.login}`,
          platform: 'twitch',
          id: c.login,
          title: l?.title || c.title,
          channel: l?.displayName || c.displayName,
          status: l ? 'live' : 'video',
          viewers: l?.viewers ?? null,
          scheduledAt: null,
          startedAt: l?.startedAt ?? null,
          url: `https://www.twitch.tv/${c.login}`,
          thumbnail: null,
        });
      }
    } catch (e) {
      twitchNote = ` Twitch : ${e.message}.`;
    }
  }

  // Classement : Claude si possible, sinon score simple
  let ranked = null;
  if (ai && candidates.length) {
    try {
      ranked = await rankCandidates({ name, hint, candidates });
      aiUsed = true;
    } catch (e) {
      note = `${note ? `${note} ` : ''}Classement sans Claude (${e.message}).`;
    }
  }
  const already = new Set(existing.map(x => String(x).toLowerCase()));
  for (const c of candidates) {
    const r = ranked?.get(c.key);
    c.relevance = r ? r.relevance : heuristicScore(c, name);
    c.reason = r?.reason || null;
    c.added = already.has(c.id.toLowerCase());
  }
  const shown = candidates
    .filter(c => !past || c.status === 'ended')
    .filter(c => !ranked || c.relevance >= MIN_RELEVANCE || c.added)
    .sort((a, b) => b.relevance - a.relevance);

  return {
    query,
    twitchQuery,
    ai: aiUsed,
    note: (note + twitchNote).trim(),
    candidates: shown,
    hidden: candidates.length - shown.length,
    units,
  };
}
