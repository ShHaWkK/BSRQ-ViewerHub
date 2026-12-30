import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

import pool, { migrate } from './db.js';
import { extractVideoId, generateAutoLabel } from '../utils/youtube.js';
import { genId } from '../utils/id.js';
import { fetchVideos, MAX_IDS_PER_CALL, SEARCH_COST, setQuotaListener, YoutubeError } from './youtube.js';
import { discover } from './discover.js';
import { claudeConfigured } from './claude.js';
import { createQuota, quotaDay } from './quota.js';
import { extractTwitchLogin, fetchChannels, fetchUser, twitchConfigured } from './twitch.js';
import { idleDelayMs, liveValue, scheduledStart } from './live.js';
import {
  computeSummary, getReport, insertVideoStats, listHistory, refreshEventStats,
  startStatsRefresher, toCsv,
} from './history.js';

dotenv.config();

export const app = express();
// Routes servies avec ou sans le préfixe /api : un proxy qui ne le retire pas (règle nginx du flux en direct
// sur le staging, par exemple) fonctionne quand même
app.use((req, res, next) => {
  if (req.url === '/api' || req.url.startsWith('/api/')) req.url = req.url.slice(4) || '/';
  next();
});
app.use(express.json());
app.use(cors({ origin: process.env.FRONTEND_ORIGIN, credentials: true }));
// Faire confiance au proxy pour X-Forwarded-* (HTTPS derrière Nginx)
app.set('trust proxy', 1);

const limiterWrites = rateLimit({ windowMs: 15 * 60 * 1000, max: 100 });
const limiterLogin = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 });

const events = new Map(); // état en mémoire des évènements non supprimés
const clients = new Map(); // clients SSE par évènement

// --- Réglages du suivi ---
const MIN_POLL_SEC = 5;
// Tant qu'aucun stream n'a démarré, inutile de dépenser du quota toutes les 5 s
const IDLE_POLL_MS = Math.max(15, Number.parseInt(process.env.IDLE_POLL_SEC || '60', 10) || 60) * 1000;
// Délai sans aucun stream en direct, après la fin d'un stream, avant de clore l'évènement
const END_GRACE_MS = Math.max(0, Number.parseFloat(process.env.END_GRACE_MINUTES ?? '10') || 0) * 60_000;
// Pause après un quota YouTube épuisé
const QUOTA_BACKOFF_MS = 15 * 60_000;
// Au-delà, une clôture est « tardive » : les vues relevées ne sont plus celles de la fin du direct
const LATE_END_MS = 2 * 3600_000;
const MAX_HISTORY_MINUTES = Number.parseInt(process.env.MAX_HISTORY_MINUTES || '10080', 10) || 10080;
// Relecture manuelle des vues : au plus une toutes les 5 minutes par évènement
const MANUAL_REFRESH_MIN_MS = 5 * 60_000;

// --- Auth ---
const AUTH_SECRET = process.env.AUTH_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.AUTH_SECRET) console.warn('AUTH_SECRET absent : clé temporaire, les sessions seront perdues au redémarrage.');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const CLIENT_PASSWORD = process.env.CLIENT_PASSWORD || '';
if (!ADMIN_PASSWORD) console.warn('ADMIN_PASSWORD absent : connexion administrateur désactivée.');
if (!CLIENT_PASSWORD) console.warn('CLIENT_PASSWORD absent : connexion client désactivée.');

const b64url = (input) => Buffer.from(input).toString('base64url');
const sign = (payload) => b64url(crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest());

// Comparaison en temps constant (évite de deviner un secret caractère par caractère)
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function createToken(payload, ttlSec = 60 * 60 * 24 * 60) {
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, exp: now + Math.max(1, Number.parseInt(ttlSec, 10)), iat: now, jti: genId() };
  const p = b64url(JSON.stringify(body));
  return `${p}.${sign(p)}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [p, sig] = token.split('.');
  if (!safeEqual(sig, sign(p))) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); } catch { return null; }
  if (!payload?.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

function isSafeRedirect(redirect) {
  // Chemins internes uniquement : "/x", jamais "//domaine" ni "/\domaine"
  return typeof redirect === 'string' && /^\/(?![/\\])/.test(redirect);
}

function getCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0 && part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return '';
}

function cookieOptions(req, maxAgeMs) {
  const viaHttps = req?.secure || req?.headers?.['x-forwarded-proto'] === 'https';
  return { httpOnly: true, secure: !!viaHttps, sameSite: 'lax', maxAge: maxAgeMs, path: '/' };
}
const setAuthCookie = (res, token, req) => res.cookie('auth', token, cookieOptions(req, 60 * 60 * 24 * 60 * 1000));
const clearAuthCookie = (res, req) => res.cookie('auth', '', cookieOptions(req, 0));

// aud 'admin' : administrateur seulement. Sans aud : client ou administrateur.
function requireAuth(aud) {
  return (req, res, next) => {
    const payload = verifyToken(getCookie(req, 'auth'));
    if (!payload || (aud && payload.aud !== aud)) return res.status(401).json({ ok: false });
    req.user = payload;
    next();
  };
}
const requireLogin = requireAuth();
const requireAdmin = requireAuth('admin');

// --- Auth routes ---
app.get('/auth/check', (req, res) => {
  const aud = (req.query.aud || 'admin').toString();
  const payload = verifyToken(getCookie(req, 'auth'));
  if (!payload || (aud && payload.aud !== aud)) return res.status(401).json({ ok: false });
  res.json({ ok: true, aud: payload.aud });
});

app.post('/auth/login', limiterLogin, (req, res) => {
  const { password, aud: requestedAud } = req.body || {};
  const aud = requestedAud === 'client' ? 'client' : 'admin';
  const expected = aud === 'client' ? CLIENT_PASSWORD : ADMIN_PASSWORD;
  if (!expected || typeof password !== 'string' || !safeEqual(password, expected)) {
    return res.status(401).json({ ok: false });
  }
  setAuthCookie(res, createToken({ aud }), req);
  res.json({ ok: true, aud });
});

app.post('/auth/logout', (req, res) => {
  clearAuthCookie(res, req);
  res.json({ ok: true });
});

// Rédemption : GET /auth/magic?token=...&redirect=/...
app.get('/auth/magic', (req, res) => {
  const { token, redirect } = req.query;
  const payload = verifyToken(token);
  if (!payload) return res.status(401).json({ ok: false, error: 'invalid' });
  const aud = payload.aud === 'client' ? 'client' : 'admin';
  const red = isSafeRedirect(redirect) ? redirect : (aud === 'client' ? '/events' : '/admin');
  setAuthCookie(res, createToken({ aud }, Math.max(60, payload.exp - Math.floor(Date.now() / 1000))), req);
  res.redirect(red);
});

// Génération d'un lien court
app.post('/auth/magic', requireAdmin, async (req, res) => {
  try {
    const { redirect, ttlSec, aud } = req.body || {};
    const audience = aud === 'client' ? 'client' : 'admin';
    if (!isSafeRedirect(redirect)) return res.status(400).json({ error: 'redirect invalide' });
    const ttl = Math.max(60, Number.parseInt(ttlSec || 60 * 60 * 24 * 60, 10));
    const token = createToken({ aud: audience }, ttl);
    const id = genId();
    await pool.query(
      'INSERT INTO magic_links (id, token, aud, redirect, exp) VALUES ($1,$2,$3,$4,$5)',
      [id, token, audience, redirect, Date.now() + ttl * 1000]
    );
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.get('host') || (process.env.FRONTEND_PUBLIC_URL ? new URL(process.env.FRONTEND_PUBLIC_URL).host : 'localhost');
    res.json({ url: `${proto}://${host}/m/${id}` });
  } catch (e) {
    console.error('Génération du lien magique :', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Rédemption d'un lien court : GET /m/:id
app.get('/m/:id', async (req, res) => {
  try {
    const { rows: [rec] } = await pool.query('SELECT * FROM magic_links WHERE id=$1', [req.params.id]);
    if (!rec) return res.status(404).send('Lien invalide');
    if (Number(rec.exp) < Date.now()) {
      await pool.query('DELETE FROM magic_links WHERE id=$1', [req.params.id]);
      return res.status(410).send('Lien expiré');
    }
    const payload = verifyToken(rec.token);
    if (!payload) return res.status(401).send('Token invalide');
    const aud = payload.aud === 'client' ? 'client' : 'admin';
    setAuthCookie(res, createToken({ aud }, Math.floor((Number(rec.exp) - Date.now()) / 1000)), req);
    res.redirect(isSafeRedirect(rec.redirect) ? rec.redirect : (aud === 'client' ? '/events' : '/admin'));
  } catch (e) {
    console.error('Rédemption du lien magique :', e);
    res.status(500).send('Erreur serveur');
  }
});

// --- Suivi des directs ---

function getEvent(id) {
  const ev = events.get(id);
  if (!ev) throw new Error('notfound');
  return ev;
}

function broadcast(ev, message) {
  const set = clients.get(ev.id);
  if (!set?.size) return;
  const data = `data: ${JSON.stringify(message)}\n\n`;
  for (const res of set) res.write(data);
}

function publicEvent(ev) {
  return {
    id: ev.id,
    name: ev.name,
    pollIntervalSec: ev.poll_interval_ms / 1000,
    is_paused: !!ev.is_paused,
    status: ev.status,
    startedAt: ev.started_at,
    endedAt: ev.ended_at,
    peak: ev.imported ? null : ev.peak_total ?? null,
    peakAt: ev.peak_at ?? null,
    imported: !!ev.imported,
    avg: ev.avg_total ?? null,
    scheduledStartAt: ev.started_at ? null : ev.scheduledStartAt ?? null,
    streamCount: ev.streams.length,
    total: ev.state.total,
    quotaPausedUntil: ev.quotaPausedUntil ? new Date(ev.quotaPausedUntil) : null,
  };
}

// --- Relevé commun ---
// Un seul relevé pour tous les évènements : toutes les vidéos YouTube suivies partent dans le même appel
// (50 par appel, 1 unité de quota chacun), toutes les chaînes Twitch dans un autre (100 par appel, sans quota).
// Chaque évènement garde son rythme (ev.nextPollAt) ; ceux qui sont presque dus profitent du relevé en cours,
// ce qui aligne vite tous les évènements sur un même relevé.

const ALIGN_SHARE = 0.3; // part de son délai dont un évènement peut être avancé pour partager un relevé
const quota = createQuota({
  persist: (day, units) => pool.query(
    `INSERT INTO api_usage (day, api, units) VALUES ($1, 'youtube', $2)
     ON CONFLICT (day, api) DO UPDATE SET units = GREATEST(api_usage.units, EXCLUDED.units)`, [day, units]),
});
setQuotaListener((units) => quota.record(units));

let cycleTimer = null;
let cycleRunning = false;
let lastTwitchError = '';

const isTwitch = (s) => s.platform === 'twitch';
// Streams à relire : ni désactivés, ni en pause, ni terminés sur YouTube
const activeStreams = (ev) => ev.streams.filter(s => !s.is_disabled && !s.is_paused && !s.actual_end_at);
const pollable = (ev) => ev.status !== 'ended' && !ev.is_paused && ev.nextPollAt != null;
const delayOf = (ev) => ev.lastDelayMs ?? ev.poll_interval_ms;
const usesYoutube = (ev) => activeStreams(ev).some(s => !isTwitch(s));

function startPolling(ev) {
  if (ev.status === 'ended') return;
  ev.nextPollAt = Date.now();
  wakeCycle();
}

function stopPolling(ev) {
  ev.nextPollAt = null;
}

// Vidéos YouTube et chaînes Twitch à relire pour ces évènements
function targets(list) {
  const yt = new Set();
  const tw = new Set();
  for (const ev of list) {
    for (const s of activeStreams(ev)) (isTwitch(s) ? tw : yt).add(s.video_id);
  }
  return { yt: [...yt], tw: [...tw] };
}

// Moment où un relevé YouTube pour ces évènements peut partir sans dépasser le budget du jour
function youtubeGate(list, now) {
  const withYt = list.filter(usesYoutube);
  if (!withYt.length) return now;
  const units = Math.ceil(targets(withYt).yt.length / MAX_IDS_PER_CALL);
  return quota.nextAllowedAt(units, Math.min(...withYt.map(delayOf)), now);
}

// Prochain relevé : le premier évènement dû ; ceux qui lisent YouTube attendent aussi le budget de quota
function planCycle(now = Date.now()) {
  const list = [...events.values()].filter(pollable);
  if (!list.length) return null;
  const yt = list.filter(usesYoutube);
  const other = list.filter(ev => !usesYoutube(ev));
  let at = Infinity;
  if (yt.length) at = Math.max(Math.min(...yt.map(ev => ev.nextPollAt)), youtubeGate(yt, now));
  if (other.length) at = Math.min(at, ...other.map(ev => ev.nextPollAt));
  return Math.max(now, at);
}

function wakeCycle() {
  if (cycleRunning) return; // le relevé en cours reprogramme le suivant en finissant
  clearTimeout(cycleTimer);
  const at = planCycle();
  if (at === null) return;
  cycleTimer = setTimeout(runCycle, Math.max(0, at - Date.now()));
  cycleTimer.unref?.();
}

async function runCycle() {
  if (cycleRunning) return;
  cycleRunning = true;
  try {
    const now = Date.now();
    // Dus, ou presque dus (ils partagent ce relevé au lieu d'en payer un autre juste après)
    let list = [...events.values()].filter(ev => pollable(ev) && ev.nextPollAt - now <= delayOf(ev) * ALIGN_SHARE);
    // Budget YouTube pas encore disponible : seuls les évènements sans YouTube passent
    if (youtubeGate(list, now) > now + 50) list = list.filter(ev => !usesYoutube(ev));
    if (list.length) await pollEvents(list);
  } catch (e) {
    console.error('Relevé commun :', e.message);
  } finally {
    cycleRunning = false;
    wakeCycle();
  }
}

// Lit YouTube et Twitch une seule fois pour tous ces évènements
async function fetchAll(list) {
  const { yt, tw } = targets(list.filter(ev => !ev.is_paused));
  const data = { videos: new Map(), channels: new Map(), ytError: null, twError: null };
  if (yt.length) {
    try { data.videos = await fetchVideos(yt); } catch (e) { data.ytError = e; }
  }
  if (tw.length) {
    try {
      data.channels = await fetchChannels(tw);
      lastTwitchError = '';
    } catch (e) {
      data.twError = e;
      // Même erreur à chaque relevé : un seul message dans les journaux
      if (e.message !== lastTwitchError) console.error(`Twitch : ${e.message}`);
      lastTwitchError = e.message;
    }
  }
  return data;
}

async function pollEvents(list) {
  const data = await fetchAll(list);
  for (const ev of list) {
    if (events.get(ev.id) !== ev || ev.status === 'ended') continue;
    let next = ev.poll_interval_ms;
    try {
      next = await pollOnce(ev, data);
    } catch (e) {
      console.error(`Relevé de ${ev.name} :`, e.message);
    }
    if (events.get(ev.id) === ev && ev.status !== 'ended' && ev.nextPollAt != null) {
      ev.lastDelayMs = next;
      ev.nextPollAt = Date.now() + next;
    }
  }
}

// Un relevé d'un évènement : renvoie le délai avant le suivant.
// data : relevé commun déjà lu ; sans lui, l'évènement est lu seul.
async function pollOnce(ev, data) {
  if (ev.is_paused) return ev.poll_interval_ms;
  if (ev.quotaPausedUntil && Date.now() < ev.quotaPausedUntil) return ev.quotaPausedUntil - Date.now();
  if (ev.quotaPausedUntil) {
    ev.quotaPausedUntil = null;
    broadcast(ev, { type: 'status', data: publicEvent(ev) });
  }
  const active = activeStreams(ev);
  const now = new Date();
  data ||= await fetchAll([ev]);
  if (active.some(s => !isTwitch(s)) && data.ytError) {
    const e = data.ytError;
    if (e instanceof YoutubeError && e.kind === 'quota') {
      quota.block(QUOTA_BACKOFF_MS);
      ev.quotaPausedUntil = Date.now() + QUOTA_BACKOFF_MS;
      console.error(`${e.message} : suivi de ${ev.name} en pause 15 min`);
      broadcast(ev, { type: 'status', data: publicEvent(ev) });
      return QUOTA_BACKOFF_MS;
    }
    // Panne réseau ou YouTube : ce n'est pas la faute des streams, on ne les désactive pas
    console.error(`Relevé de ${ev.name} : ${e.message}`);
    return ev.poll_interval_ms;
  }
  const { videos, channels } = data;

  const streamStates = {};
  const samples = [];
  const stats = [];
  let total = 0;
  for (const stream of active) {
    if (isTwitch(stream)) {
      const value = await twitchValue(stream, channels.get(stream.video_id), data.twError);
      if (value.online) ev.lastOnlineAt = now.getTime();
      streamStates[stream.id] = streamState(stream, value);
      total += value.viewers;
      samples.push({ streamId: stream.id, viewers: value.viewers });
      continue;
    }
    const video = videos.get(stream.video_id);
    if (!video) {
      // Absente d'une réponse valide : vidéo supprimée, privée ou mauvais ID
      await handleStreamFailure(stream);
      // Disparition passagère pendant le direct : dernière valeur gardée quelques relevés
      const held = liveValue(stream, null);
      if (held.online && !stream.is_disabled) {
        streamStates[stream.id] = streamState(stream, held);
        total += held.viewers;
        samples.push({ streamId: stream.id, viewers: held.viewers });
        ev.lastOnlineAt = now.getTime();
      }
      continue;
    }
    if (stream.failure_count > 0) {
      stream.failure_count = 0;
      stream.last_failure_at = null;
      await pool.query('UPDATE streams SET failure_count = 0, last_failure_at = NULL WHERE id = $1', [stream.id]);
    }
    await syncVideoInfo(stream, video);

    stream.scheduled_start_at = video.scheduledStartAt;
    stream.lastStats = { viewCount: video.viewCount, likeCount: video.likeCount, commentCount: video.commentCount };
    const value = liveValue(stream, video);
    if (value.online) ev.lastOnlineAt = now.getTime();
    streamStates[stream.id] = streamState(stream, value, !!video.actualEndAt);
    total += value.viewers;
    samples.push({ streamId: stream.id, viewers: value.viewers });
    if (video.viewCount !== null) {
      stats.push({ streamId: stream.id, ts: now, ...stream.lastStats });
    }
  }
  // Les streams déjà terminés restent visibles, à 0
  for (const stream of ev.streams) {
    if (!streamStates[stream.id] && stream.actual_end_at) {
      streamStates[stream.id] = streamState(stream, { viewers: 0, online: false, estimated: false }, true);
    }
  }

  const anyOnline = Object.values(streamStates).some(s => s.online);
  // Début : dès qu'un stream est en direct ou que YouTube indique qu'il a commencé (ancien direct déjà fini)
  if (!ev.started_at && (anyOnline || ev.streams.some(s => s.actual_start_at))) {
    const starts = ev.streams.map(s => s.actual_start_at).filter(Boolean).map(d => new Date(d).getTime());
    ev.started_at = new Date(starts.length ? Math.min(...starts) : now.getTime());
    await pool.query('UPDATE events SET started_at = $1 WHERE id = $2', [ev.started_at, ev.id]);
  }

  // On enregistre pendant le direct, plus le retour à 0 ; rien avant ni après (économie de place)
  if (anyOnline || ev.state.total > 0) {
    await saveSamples(ev, now, total, samples);
    // Vues pendant le direct : un relevé par heure suffit pour l'historique
    if (stats.length && (!ev.lastStatsAt || now - ev.lastStatsAt >= 3600_000)) {
      await insertVideoStats(pool, stats);
      ev.lastStatsAt = now;
    }
  }

  ev.state = { total, streams: streamStates };
  broadcast(ev, { type: 'tick', data: { ts: now, total, streams: Object.values(streamStates) } });

  if (shouldEnd(ev, now.getTime())) {
    await endEvent(ev, 'auto');
    return ev.poll_interval_ms;
  }
  if (anyOnline || ev.started_at) {
    ev.scheduledStartAt = null;
    return ev.poll_interval_ms;
  }
  // En attente du direct : rythme selon l'heure programmée sur YouTube
  // Une chaîne Twitch peut démarrer à tout moment : pas d'attente longue avec elle
  const scheduled = active.some(isTwitch) ? null : scheduledStart(active);
  const at = scheduled === null ? null : new Date(scheduled);
  if (String(at) !== String(ev.scheduledStartAt ?? null)) {
    ev.scheduledStartAt = at;
    broadcast(ev, { type: 'status', data: publicEvent(ev) });
  }
  return idleDelayMs(scheduled, { now: now.getTime(), pollMs: ev.poll_interval_ms, idleMs: IDLE_POLL_MS });
}

// Valeur en direct d'une chaîne Twitch. Absente de la réponse : pas en direct (Twitch ne donne ni heure
// programmée ni heure de fin). Erreur Twitch : dernière valeur gardée quelques relevés, comme pour YouTube.
async function twitchValue(stream, channel, error) {
  if (error) return liveValue(stream, null);
  if (channel) {
    const changes = {};
    if (!stream.actual_start_at && channel.startedAt) changes.actual_start_at = channel.startedAt;
    if (channel.title && channel.title !== stream.yt_title) changes.yt_title = channel.title;
    if (channel.displayName && channel.displayName !== stream.channel_title) changes.channel_title = channel.displayName;
    const keys = Object.keys(changes);
    if (keys.length) {
      Object.assign(stream, changes);
      await pool.query(
        `UPDATE streams SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = $${keys.length + 1}`,
        [...keys.map(k => changes[k]), stream.id]
      );
    }
    stream.twitchOffline = false;
    return liveValue(stream, { concurrentViewers: channel.viewers, actualEndAt: null });
  }
  // Hors ligne après avoir été en direct : compte comme « fini » pour la clôture automatique
  if (stream.actual_start_at) stream.twitchOffline = true;
  stream.held = null;
  return { viewers: 0, online: false, estimated: false };
}

// État d'un stream envoyé aux écrans : spectateurs, état, j'aime, commentaires et vues
function streamState(stream, value, ended = false) {
  const st = stream.lastStats || {};
  return {
    id: stream.id,
    platform: stream.platform || 'youtube',
    label: stream.custom_title || stream.label,
    current: value.viewers,
    online: value.online,
    estimated: value.estimated,
    ended,
    is_favorite: !!stream.is_favorite,
    likes: st.likeCount ?? null,
    comments: st.commentCount ?? null,
    views: st.viewCount ?? null,
  };
}

async function saveSamples(ev, ts, total, samples) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (samples.length) {
      await client.query(
        `INSERT INTO stream_samples(event_id, stream_id, ts, concurrent_viewers)
         SELECT $1, sid, $2, v FROM UNNEST($3::text[], $4::int[]) AS t(sid, v)`,
        [ev.id, ts, samples.map(s => s.streamId), samples.map(s => s.viewers)]
      );
    }
    await client.query('INSERT INTO samples(event_id, ts, total) VALUES($1,$2,$3)', [ev.id, ts, total]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Titre, chaîne et heures réelles : écrits en base seulement quand ils changent
async function syncVideoInfo(stream, video) {
  const changes = {};
  if (video.title && video.title !== stream.yt_title) changes.yt_title = video.title;
  if (video.channelTitle && video.channelTitle !== stream.channel_title) changes.channel_title = video.channelTitle;
  if (video.actualStartAt && !stream.actual_start_at) changes.actual_start_at = video.actualStartAt;
  if (video.actualEndAt && !stream.actual_end_at) changes.actual_end_at = video.actualEndAt;
  const keys = Object.keys(changes);
  if (!keys.length) return;
  Object.assign(stream, changes);
  await pool.query(
    `UPDATE streams SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = $${keys.length + 1}`,
    [...keys.map(k => changes[k]), stream.id]
  );
}

// Fin automatique : direct fini sur YouTube et plus aucun stream en direct depuis END_GRACE_MS
function shouldEnd(ev, now) {
  if (!ev.started_at || !ev.streams.length) return false;
  // Fini sur YouTube, ou plus aucune vidéo lisible (toutes supprimées ou privées)
  const finished = ev.streams.some(s => s.actual_end_at || s.twitchOffline) || ev.streams.every(s => s.is_disabled);
  if (!finished) return false;
  if (Object.values(ev.state.streams).some(s => s.online)) return false;
  const lastOnline = ev.lastOnlineAt ?? new Date(ev.started_at).getTime();
  return now - lastOnline >= END_GRACE_MS;
}

// Clôt le direct : arrêt du suivi, résumé figé, premier relevé des vues
async function endEvent(ev, reason) {
  stopPolling(ev);
  const ends = ev.streams.map(s => s.actual_end_at).filter(Boolean).map(d => new Date(d).getTime());
  let endedAt;
  if (ends.length) endedAt = new Date(Math.max(...ends));
  else {
    // Pas d'heure de fin YouTube : dernier relevé avec des spectateurs, sinon maintenant
    const { rows: [last] } = await pool.query(
      'SELECT MAX(ts) AS ts FROM samples WHERE event_id = $1 AND total > 0', [ev.id]);
    endedAt = new Date(last?.ts ?? Date.now());
  }
  const startedAt = ev.started_at || ev.created_at || endedAt;
  const summary = await computeSummary(pool, ev.id, startedAt, endedAt);
  ev.status = 'ended';
  ev.ended_at = endedAt;
  ev.peak_total = summary.peak;
  ev.peak_at = summary.peakAt;
  ev.avg_total = summary.avg;
  await pool.query(
    `UPDATE events SET status = 'ended', ended_at = $1, peak_total = $2, peak_at = $3, avg_total = $4,
       started_at = COALESCE(started_at, $5)
     WHERE id = $6`,
    [endedAt, summary.peak, summary.peakAt, summary.avg, startedAt, ev.id]
  );
  // Vues à la fin du direct : le dernier relevé du direct, daté de la fin, sert de point de départ.
  // Clôture bien après la fin (ancien direct) : les vues d'aujourd'hui ne sont pas celles de la fin,
  // on les enregistre à leur vraie date et la valeur de fin reste inconnue.
  const late = Date.now() - endedAt.getTime() > LATE_END_MS;
  const statsAt = late ? new Date() : endedAt;
  const stats = ev.streams.filter(s => s.lastStats?.viewCount != null)
    .map(s => ({ streamId: s.id, ts: statsAt, ...s.lastStats }));
  if (stats.length) await insertVideoStats(pool, stats);
  else refreshEventStats(pool, ev.id).catch(e => console.error('Relevé de fin :', e.message));
  console.log(`Évènement ${ev.name} terminé (${reason}) : pic ${summary.peak}, moyenne ${summary.avg}`);
  broadcast(ev, { type: 'ended', data: publicEvent(ev) });
}

async function handleStreamFailure(stream) {
  stream.failure_count = (stream.failure_count || 0) + 1;
  stream.last_failure_at = new Date();
  // Désactivé après 3 réponses où la vidéo est introuvable
  stream.is_disabled = stream.failure_count >= 3;
  await pool.query(
    'UPDATE streams SET failure_count = $1, last_failure_at = $2, is_disabled = $3 WHERE id = $4',
    [stream.failure_count, stream.last_failure_at, stream.is_disabled, stream.id]
  );
  if (stream.is_disabled) console.log(`Stream ${stream.label} (${stream.video_id}) désactivé : vidéo introuvable`);
}

async function loadEvents({ poll = true } = {}) {
  const { rows: evs } = await pool.query('SELECT * FROM events WHERE COALESCE(is_deleted, FALSE) = FALSE');
  const { rows: streams } = await pool.query(
    'SELECT s.* FROM streams s JOIN events e ON e.id = s.event_id WHERE COALESCE(e.is_deleted, FALSE) = FALSE ORDER BY s.created_at'
  );
  for (const ev of evs) {
    ev.streams = streams.filter(s => s.event_id === ev.id);
    ev.is_paused = !!ev.is_paused;
    ev.state = { total: 0, streams: {} };
    events.set(ev.id, ev);
    if (poll) startPolling(ev);
  }
}

async function seed() {
  if (events.size) return;
  const id = genId();
  const poll = Math.max(MIN_POLL_SEC, Number.parseInt(process.env.POLL_INTERVAL_DEFAULT || '10', 10)) * 1000;
  await pool.query('INSERT INTO events(id,name,poll_interval_ms) VALUES($1,$2,$3)', [id, 'Démo', poll]);
  const ev = { id, name: 'Démo', poll_interval_ms: poll, status: 'live', streams: [], state: { total: 0, streams: {} } };
  events.set(id, ev);
  startPolling(ev);
}

// Envoie une erreur 404 si l'évènement n'existe pas
function withEvent(handler) {
  return async (req, res) => {
    let ev;
    try { ev = getEvent(req.params.id); } catch { return res.status(404).json({ error: 'introuvable' }); }
    try {
      await handler(req, res, ev);
    } catch (e) {
      console.error(`${req.method} ${req.path} :`, e);
      if (!res.headersSent) res.status(500).json({ error: 'Erreur serveur' });
    }
  };
}

const parsePollSec = (value, fallbackSec) =>
  Math.max(MIN_POLL_SEC, Number.parseInt(value, 10) || fallbackSec) * 1000;

// Plage de temps demandée : ?from=&to= (ISO) ou ?minutes= ; par défaut la durée du direct
function timeRange(req, ev) {
  const parse = (v) => { const d = v ? new Date(String(v)) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
  const from = parse(req.query.from);
  const to = parse(req.query.to);
  if (from || to) return { from: from || new Date(0), to: to || new Date() };
  if (req.query.minutes) {
    const minutes = Math.max(1, Math.min(MAX_HISTORY_MINUTES, Number.parseInt(req.query.minutes, 10) || 60));
    return { from: new Date(Date.now() - minutes * 60_000), to: new Date() };
  }
  // Par défaut : tout le direct (depuis son début réel), sinon la dernière heure
  if (ev.status === 'ended') return { from: ev.started_at || ev.created_at || new Date(0), to: ev.ended_at || new Date() };
  if (ev.started_at) return { from: ev.started_at, to: new Date() };
  return { from: new Date(Date.now() - 60 * 60_000), to: new Date() };
}

// --- Routes ---
app.get('/health', (req, res) => res.json({ ok: true }));

// Quota YouTube du jour et rythme réel du relevé commun (administration)
app.get('/quota', requireAdmin, (req, res) => {
  const now = Date.now();
  const list = [...events.values()].filter(pollable);
  const yt = list.filter(usesYoutube);
  const units = Math.ceil(targets(yt).yt.length / MAX_IDS_PER_CALL);
  const desired = yt.length ? Math.min(...yt.map(ev => ev.poll_interval_ms)) : null;
  const spacing = desired ? quota.spacingMs(units, desired, now) : null;
  res.json({
    youtube: {
      ...quota.status(now),
      videos: targets(yt).yt.length,
      unitsPerPoll: units,
      wantedEverySec: desired ? desired / 1000 : null,
      everySec: spacing ? Math.round(spacing / 100) / 10 : null,
      slowed: !!(spacing && desired && spacing > desired + 50),
    },
    twitch: { configured: twitchConfigured(), channels: targets(list).tw.length, error: lastTwitchError || null },
  });
});

app.post('/events', requireAdmin, limiterWrites, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'nom requis' });
  const poll = parsePollSec(req.body?.pollIntervalSec, Number.parseInt(process.env.POLL_INTERVAL_DEFAULT || '10', 10));
  try {
    const { rows: [row] } = await pool.query(
      'INSERT INTO events(id,name,poll_interval_ms) VALUES($1,$2,$3) RETURNING *', [genId(), name, poll]
    );
    const ev = { ...row, streams: [], state: { total: 0, streams: {} } };
    events.set(ev.id, ev);
    startPolling(ev);
    // Recherche automatique des directs à la création (si demandé et si le quota le permet)
    let discovering = false;
    if (req.body?.discover && process.env.YT_API_KEY && !discoverConfig().blocked) {
      discovering = true;
      runDiscovery({ eventId: ev.id, name, hint: '', useAi: true, mode: 'live', existing: [] })
        .catch(e => console.error('Découverte à la création :', e.message));
    }
    res.json({ ...publicEvent(ev), streams: ev.streams, state: ev.state, discovering });
  } catch (e) {
    console.error('Création d\'évènement :', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

app.get('/events', requireLogin, (req, res) => {
  res.json(Array.from(events.values()).map(publicEvent));
});

app.get('/events/:id', requireLogin, withEvent((req, res, ev) => {
  res.json({ ...publicEvent(ev), streams: ev.streams.map(({ lastStats, held, ...s }) => s), state: ev.state });
}));

// Mettre à jour un évènement (nom + intervalle de relevé)
app.put('/events/:id', requireAdmin, limiterWrites, withEvent(async (req, res, ev) => {
  const name = String(req.body?.name || ev.name).trim() || ev.name;
  const intervalMs = parsePollSec(req.body?.pollIntervalSec, ev.poll_interval_ms / 1000);
  await pool.query('UPDATE events SET name=$1, poll_interval_ms=$2 WHERE id=$3', [name, intervalMs, ev.id]);
  ev.name = name;
  ev.poll_interval_ms = intervalMs;
  startPolling(ev);
  res.json(publicEvent(ev));
}));

// Suppression (soft-delete) : l'historique reste en base
app.delete('/events/:id', requireAdmin, limiterWrites, withEvent(async (req, res, ev) => {
  await pool.query('UPDATE events SET is_deleted=TRUE, deleted_at=NOW() WHERE id=$1', [ev.id]);
  stopPolling(ev);
  for (const resSse of clients.get(ev.id) || []) {
    try { resSse.end(); } catch { /* déjà fermé */ }
  }
  clients.delete(ev.id);
  events.delete(ev.id);
  res.json({ ok: true });
}));

// ---- Découverte des directs (recherche YouTube/Twitch, Claude en option) ----
// Une recherche coûte 101 unités de quota YouTube (search.list + videos.list) : à la demande seulement.
const DISCOVER_COST = SEARCH_COST + 1;

function discoverConfig() {
  const status = quota.status();
  return {
    ai: claudeConfigured(),
    twitch: twitchConfigured(),
    cost: DISCOVER_COST,
    remaining: status.remaining,
    blocked: !!status.blockedUntil || status.remaining < DISCOVER_COST,
  };
}

// Recherche gardée en base ; refusée si le budget du jour ne la couvre pas
async function runDiscovery({ eventId = null, name, hint, useAi, mode, existing }) {
  if (!process.env.YT_API_KEY) throw Object.assign(new Error('Clé YouTube absente (YT_API_KEY)'), { status: 400 });
  if (discoverConfig().blocked) {
    throw Object.assign(new Error(`Quota YouTube insuffisant : une recherche coûte ${DISCOVER_COST} unités`), { status: 429 });
  }
  let previous = null;
  if (eventId) {
    const { rows: [last] } = await pool.query(
      'SELECT result FROM discoveries WHERE event_id = $1 ORDER BY created_at DESC LIMIT 1', [eventId]
    );
    if (last) previous = { query: last.result.query, titles: last.result.candidates.map(c => c.title) };
  }
  const result = await discover({ name, hint, previous, useAi, existing, mode });
  result.at = new Date().toISOString();
  result.hint = hint || '';
  result.mode = mode;
  await pool.query('INSERT INTO discoveries(event_id, hint, result) VALUES($1,$2,$3)', [eventId, hint || null, result]);
  return result;
}

function discoveryError(res, e) {
  if (e.status) return res.status(e.status).json({ error: e.message });
  if (e instanceof YoutubeError) return res.status(e.kind === 'quota' ? 429 : 502).json({ error: e.message });
  console.error('Découverte :', e);
  return res.status(500).json({ error: 'Erreur serveur' });
}

// Dernière recherche de l'évènement (sans rien dépenser)
app.get('/events/:id/discover', requireAdmin, withEvent(async (req, res, ev) => {
  const { rows: [last] } = await pool.query(
    'SELECT result FROM discoveries WHERE event_id = $1 ORDER BY created_at DESC LIMIT 1', [ev.id]
  );
  const ids = new Set(ev.streams.map(s => String(s.video_id).toLowerCase()));
  const result = last?.result || null;
  if (result) for (const c of result.candidates) c.added = ids.has(String(c.id).toLowerCase());
  res.json({ config: discoverConfig(), result });
}));

// Nouvelle recherche ; { hint, useAi } — hint : précision libre (« VA273 », « Kourou »…)
app.post('/events/:id/discover', requireAdmin, limiterWrites, withEvent(async (req, res, ev) => {
  const hint = String(req.body?.hint || '').trim().slice(0, 120);
  try {
    const result = await runDiscovery({
      eventId: ev.id, name: ev.name, hint, useAi: req.body?.useAi !== false, mode: 'live',
      existing: ev.streams.map(s => s.video_id),
    });
    res.json({ config: discoverConfig(), result });
  } catch (e) {
    discoveryError(res, e);
  }
}));

// Directs passés (terminés) pour remplir l'historique ; { query, hint, useAi }
app.get('/discover/config', requireAdmin, (req, res) => res.json(discoverConfig()));
app.post('/discover/past', requireAdmin, limiterWrites, async (req, res) => {
  const query = String(req.body?.query || '').trim().slice(0, 120);
  if (!query) return res.status(400).json({ error: 'Recherche vide' });
  const { rows } = await pool.query(
    `SELECT s.video_id FROM streams s JOIN events e ON e.id = s.event_id
     WHERE COALESCE(e.is_deleted, FALSE) = FALSE AND COALESCE(s.platform, 'youtube') = 'youtube'`
  );
  try {
    const result = await runDiscovery({
      name: query, hint: String(req.body?.hint || '').trim().slice(0, 120), useAi: req.body?.useAi !== false,
      mode: 'past', existing: rows.map(r => r.video_id),
    });
    res.json({ config: discoverConfig(), result });
  } catch (e) {
    discoveryError(res, e);
  }
});

// Import de directs passés dans l'historique : { launches: [{ name, videoIds: [...] }] }
// Chaque lancement devient un évènement terminé avec ses vidéos, leurs vues, j'aime et commentaires.
// Le pic et la courbe restent inconnus : YouTube ne garde pas l'audience en direct dans son API.
app.post('/discover/import', requireAdmin, limiterWrites, async (req, res) => {
  const launches = (Array.isArray(req.body?.launches) ? req.body.launches : [])
    .map(l => ({
      name: String(l?.name || '').trim().slice(0, 200),
      ids: [...new Set((Array.isArray(l?.videoIds) ? l.videoIds : []).map(v => extractVideoId(String(v))).filter(Boolean))],
    }))
    .filter(l => l.ids.length)
    .slice(0, 50);
  if (!launches.length) return res.status(400).json({ error: 'Aucune vidéo à importer' });
  try {
    const videos = await fetchVideos(launches.flatMap(l => l.ids));
    const created = [];
    for (const l of launches) {
      const found = l.ids.map(id => videos.get(id)).filter(Boolean);
      if (!found.length) continue;
      const starts = found.map(v => v.actualStartAt || v.scheduledStartAt).filter(Boolean).map(d => d.getTime());
      const ends = found.map(v => v.actualEndAt).filter(Boolean).map(d => d.getTime());
      const startedAt = starts.length ? new Date(Math.min(...starts)) : null;
      const endedAt = ends.length ? new Date(Math.max(...ends)) : startedAt;
      const name = l.name || found[0].title || 'Lancement importé';
      const id = genId();
      const now = new Date();
      const { rows: [row] } = await pool.query(
        `INSERT INTO events(id, name, poll_interval_ms, status, started_at, ended_at, imported, stats_refreshed_at)
         VALUES($1,$2,$3,'ended',$4,$5,TRUE,$6) RETURNING *`,
        [id, name, 10_000, startedAt, endedAt, now]
      );
      const streams = [];
      for (const v of found) {
        const { rows: [st] } = await pool.query(
          `INSERT INTO streams(id, event_id, label, platform, video_id, yt_title, channel_title, actual_start_at, actual_end_at)
           VALUES($1,$2,$3,'youtube',$4,$5,$6,$7,$8) RETURNING *`,
          [genId(), id, v.channelTitle || v.title || v.id, v.id, v.title, v.channelTitle, v.actualStartAt, v.actualEndAt]
        );
        streams.push(st);
      }
      await insertVideoStats(pool, found.map((v, i) => ({
        streamId: streams[i].id, ts: now, viewCount: v.viewCount, likeCount: v.likeCount, commentCount: v.commentCount,
      })));
      events.set(id, { ...row, streams, is_paused: false, state: { total: 0, streams: {} } });
      created.push({ id, name, streams: streams.length, startedAt });
    }
    res.json({ created });
  } catch (e) {
    discoveryError(res, e);
  }
});

// Clore le direct à la main (ex. un stream prévu qui ne démarrera jamais)
app.post('/events/:id/end', requireAdmin, limiterWrites, withEvent(async (req, res, ev) => {
  if (ev.status === 'ended') return res.json(publicEvent(ev));
  await endEvent(ev, 'manuel');
  res.json(publicEvent(ev));
}));

// Rouvrir un évènement clos (erreur de manipulation)
app.post('/events/:id/reopen', requireAdmin, limiterWrites, withEvent(async (req, res, ev) => {
  await pool.query("UPDATE events SET status = 'live', ended_at = NULL WHERE id = $1", [ev.id]);
  ev.status = 'live';
  ev.ended_at = null;
  ev.lastOnlineAt = Date.now();
  startPolling(ev);
  res.json(publicEvent(ev));
}));

app.post('/events/:id/streams', requireAdmin, limiterWrites, withEvent(async (req, res, ev) => {
  const { label, urlOrId, customTitle, customInterval } = req.body || {};
  // Lien Twitch (twitch.tv/chaine) ou vidéo YouTube (lien ou identifiant)
  const login = extractTwitchLogin(urlOrId);
  if (login && !twitchConfigured()) {
    return res.status(400).json({ error: 'Twitch n\'est pas configuré sur le serveur (TWITCH_CLIENT_ID et TWITCH_CLIENT_SECRET)' });
  }
  const platform = login ? 'twitch' : 'youtube';
  const videoId = login || extractVideoId(urlOrId);
  if (!videoId) return res.status(400).json({ error: 'Lien YouTube ou Twitch invalide' });
  const intervalSec = customInterval ? Math.max(2, Math.min(300, Number.parseInt(customInterval, 10))) : null;
  const finalLabel = label && label.trim() ? label.trim() : (login || generateAutoLabel(urlOrId));
  const { rows: [stream] } = await pool.query(
    `INSERT INTO streams(id,event_id,label,platform,video_id,custom_title,custom_interval_sec)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [genId(), ev.id, finalLabel, platform, videoId, customTitle || null, intervalSec]
  );
  ev.streams.push(stream);
  // Un nouveau stream sur un évènement en attente : relevé immédiat
  if (ev.status !== 'ended') startPolling(ev);
  res.json(stream);
}));

app.delete('/events/:id/streams/:sid', requireAdmin, limiterWrites, withEvent(async (req, res, ev) => {
  await pool.query('DELETE FROM streams WHERE id=$1 AND event_id=$2', [req.params.sid, ev.id]);
  ev.streams = ev.streams.filter(s => s.id !== req.params.sid);
  delete ev.state.streams[req.params.sid];
  res.json({ ok: true });
}));

// Lancement précédent (le dernier terminé avant celui-ci), minute par minute depuis son début
app.get('/events/:id/compare', requireLogin, withEvent(async (req, res, ev) => {
  const ref = ev.started_at ? new Date(ev.started_at) : new Date();
  const { rows: [prev] } = await pool.query(
    `SELECT id, name, started_at, ended_at, peak_total FROM events
     WHERE id <> $1 AND status = 'ended' AND COALESCE(is_deleted, FALSE) = FALSE
       AND started_at IS NOT NULL AND started_at < $2 AND peak_total > 0
     ORDER BY started_at DESC LIMIT 1`,
    [ev.id, ref]
  );
  if (!prev) return res.json({ previous: null, series: [] });
  const { rows } = await pool.query(
    `SELECT FLOOR(EXTRACT(EPOCH FROM ts - $2::timestamptz) / 60)::int AS minute, ROUND(AVG(total))::int AS total
     FROM samples WHERE event_id = $1 AND ts >= $2 AND ts <= $3 GROUP BY 1 ORDER BY 1`,
    [prev.id, prev.started_at, prev.ended_at ?? new Date()]
  );
  res.json({
    previous: { id: prev.id, name: prev.name, startedAt: prev.started_at, endedAt: prev.ended_at, peak: prev.peak_total },
    series: rows,
  });
}));

app.get('/events/:id/now', requireLogin, withEvent((req, res, ev) => {
  res.json({ total: ev.state.total, streams: Object.values(ev.state.streams) });
}));

// Titre YouTube (URL ou ID), pour l'ajout de streams
async function handleYoutubeTitle(req, res) {
  let raw = '';
  if (typeof req.params?.input === 'string') {
    try { raw = decodeURIComponent(req.params.input); } catch { raw = req.params.input; }
  } else {
    raw = String(req.query?.input || req.query?.url || '');
  }
  const login = extractTwitchLogin(raw);
  if (login) {
    if (!twitchConfigured()) return res.status(503).json({ error: 'twitch_not_configured', message: 'Twitch n\'est pas configuré' });
    try {
      const user = await fetchUser(login);
      if (!user) return res.status(404).json({ error: 'title_not_found', message: 'Chaîne Twitch introuvable' });
      return res.json({ title: user.displayName, videoId: user.login, platform: 'twitch' });
    } catch (e) {
      return res.status(502).json({ error: 'twitch_error', message: e.message });
    }
  }
  const videoId = extractVideoId(raw.trim());
  if (!videoId) return res.status(400).json({ error: 'invalid_video_id', message: 'ID vidéo invalide' });
  try {
    const video = (await fetchVideos([videoId], 'snippet')).get(videoId);
    if (!video?.title) return res.status(404).json({ error: 'title_not_found', message: 'Titre introuvable' });
    res.json({ title: video.title, videoId, platform: 'youtube' });
  } catch (e) {
    const status = e instanceof YoutubeError && e.kind === 'config' ? 500 : 502;
    res.status(status).json({ error: 'youtube_error', message: e.message });
  }
}
app.get('/youtube/title/:input(*)', requireAdmin, handleYoutubeTitle);
app.get('/youtube/title', requireAdmin, handleYoutubeTitle);

app.get('/events/:id/stream', requireLogin, withEvent(async (req, res, ev) => {
  const { from, to } = timeRange(req, ev);
  const { rows } = await pool.query(
    'SELECT ts, total FROM samples WHERE event_id=$1 AND ts BETWEEN $2 AND $3 ORDER BY ts',
    [ev.id, from, to]
  );
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`data: ${JSON.stringify({ type: 'init', data: { state: ev.state, event: publicEvent(ev), history: rows } })}\n\n`);
  const set = clients.get(ev.id) || new Set();
  set.add(res);
  clients.set(ev.id, set);
  // Commentaire périodique : empêche les proxys de couper une connexion silencieuse
  const keepAlive = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => {
    clearInterval(keepAlive);
    set.delete(res);
    if (!set.size) clients.delete(ev.id);
  });
}));

// Historique JSON : total + (optionnel) par stream. ?minutes= ou ?from=&to=
app.get('/events/:id/history', requireLogin, withEvent(async (req, res, ev) => {
  const { from, to } = timeRange(req, ev);
  const limit = Math.max(1, Math.min(50000, Number.parseInt(req.query.limit || '5000', 10) || 5000));
  const { rows: history } = await pool.query(
    'SELECT ts, total FROM samples WHERE event_id=$1 AND ts BETWEEN $2 AND $3 ORDER BY ts LIMIT $4',
    [ev.id, from, to, limit]
  );
  let streams = [];
  if (String(req.query.streams || '0') === '1') {
    ({ rows: streams } = await pool.query(
      `SELECT ts, stream_id, concurrent_viewers FROM stream_samples
       WHERE event_id=$1 AND ts BETWEEN $2 AND $3 ORDER BY ts LIMIT $4`,
      [ev.id, from, to, limit]
    ));
  }
  res.json({ history, streams });
}));


// Relevés en CSV : total, un stream (sid) ou tous les streams (allStreams)
async function samplesCsv(ev, { from, to, sid, allStreams }) {
  if (sid || allStreams) {
    const params = [ev.id, from, to];
    let filter = '';
    if (sid) { params.push(String(sid)); filter = 'AND ss.stream_id = $4'; }
    const { rows } = await pool.query(
      `SELECT ss.ts, s.label, ss.concurrent_viewers FROM stream_samples ss JOIN streams s ON s.id = ss.stream_id
       WHERE ss.event_id=$1 AND ss.ts BETWEEN $2 AND $3 ${filter} ORDER BY ss.ts, s.label`, params
    );
    return { filename: `${ev.id}-streams.csv`, csv: toCsv(['horodatage', 'stream', 'spectateurs'], rows.map(r => [r.ts, r.label, r.concurrent_viewers])) };
  }
  const { rows } = await pool.query(
    'SELECT ts, total FROM samples WHERE event_id=$1 AND ts BETWEEN $2 AND $3 ORDER BY ts', [ev.id, from, to]
  );
  return { filename: `${ev.id}-total.csv`, csv: toCsv(['horodatage', 'spectateurs'], rows.map(r => [r.ts, r.total])) };
}

function sendCsvFile(res, { filename, csv }) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
}

// ?sid= pour un stream, ?streams=1 pour tous ; plage : ?from=&to= ou ?minutes=, sinon tout le direct
app.get('/events/:id/history.csv', requireLogin, withEvent(async (req, res, ev) => {
  sendCsvFile(res, await samplesCsv(ev, { ...timeRange(req, ev), sid: req.query.sid, allStreams: req.query.streams === '1' }));
}));
app.get('/events/:id/streams/:sid/history.csv', requireLogin, withEvent(async (req, res, ev) => {
  sendCsvFile(res, await samplesCsv(ev, { ...timeRange(req, ev), sid: req.params.sid }));
}));
app.get('/events/:id/streams/history.csv', requireLogin, withEvent(async (req, res, ev) => {
  sendCsvFile(res, await samplesCsv(ev, { ...timeRange(req, ev), allStreams: true }));
}));

// Exports « en tâche » utilisés par le tableau de bord admin : le fichier est prêt tout de suite
// et gardé 10 minutes en mémoire
const exportJobs = new Map();
app.post('/events/:id/export', requireAdmin, limiterWrites, withEvent(async (req, res, ev) => {
  const { type, sid, ...range } = req.body || {};
  const file = await samplesCsv(ev, { ...timeRange({ query: range }, ev), sid: type === 'stream' ? sid : null, allStreams: type === 'streams' });
  const jobId = genId();
  exportJobs.set(jobId, file);
  setTimeout(() => exportJobs.delete(jobId), 10 * 60_000).unref?.();
  res.json({ jobId });
}));
app.get('/exports/:jobId/status', requireAdmin, (req, res) => {
  if (!exportJobs.has(req.params.jobId)) return res.status(404).json({ status: 'error' });
  res.json({ status: 'done', progress: 100 });
});
app.get('/exports/:jobId/download', requireAdmin, (req, res) => {
  const file = exportJobs.get(req.params.jobId);
  if (!file) return res.status(404).send('Export expiré');
  sendCsvFile(res, file);
});

// --- Historique des lancements ---
app.get('/history', requireLogin, async (req, res) => {
  try {
    res.json(await listHistory(pool));
  } catch (e) {
    console.error('Historique :', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

app.get('/history.csv', requireLogin, async (req, res) => {
  try {
    const { launches } = await listHistory(pool);
    sendCsvFile(res, {
      filename: 'historique-lancements.csv',
      csv: toCsv(
        ['evenement', 'debut', 'fin', 'duree_min', 'pic', 'heure_du_pic', 'moyenne', 'streams', 'vues_rediffusion', 'likes', 'commentaires', 'vues_mises_a_jour'],
        launches.map(l => [l.name, l.startedAt, l.endedAt, l.durationMin, l.peak, l.peakAt, l.avg,
          l.streamCount, l.views, l.likes, l.comments, l.statsRefreshedAt])
      ),
    });
  } catch (e) {
    console.error('Historique CSV :', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

app.get('/events/:id/report', requireLogin, withEvent(async (req, res, ev) => {
  res.json(await getReport(pool, ev.id));
}));

// « Mettre à jour » : relit les vues tout de suite (au plus toutes les 5 minutes)
app.post('/events/:id/stats/refresh', requireLogin, limiterWrites, withEvent(async (req, res, ev) => {
  if (ev.status !== 'ended') return res.status(409).json({ error: 'Le direct n\'est pas terminé' });
  const { rows: [row] } = await pool.query('SELECT stats_refreshed_at FROM events WHERE id = $1', [ev.id]);
  const last = row?.stats_refreshed_at ? new Date(row.stats_refreshed_at).getTime() : 0;
  if (Date.now() - last >= MANUAL_REFRESH_MIN_MS) {
    try {
      await refreshEventStats(pool, ev.id);
    } catch (e) {
      return res.status(502).json({ error: e.message });
    }
  }
  res.json(await getReport(pool, ev.id));
}));

// Pause / reprise du suivi d'un évènement
async function setEventPaused(ev, paused) {
  await pool.query('UPDATE events SET is_paused = $1 WHERE id = $2', [paused, ev.id]);
  ev.is_paused = paused;
  if (!paused) startPolling(ev);
}
app.post('/events/:id/pause', requireAdmin, limiterWrites, withEvent(async (req, res, ev) => {
  await setEventPaused(ev, true);
  res.json({ ok: true, paused: true });
}));
app.post('/events/:id/start', requireAdmin, limiterWrites, withEvent(async (req, res, ev) => {
  await setEventPaused(ev, false);
  res.json({ ok: true, paused: false });
}));

// Modifie un stream en base et en mémoire
function streamRoute(update) {
  return withEvent(async (req, res, ev) => {
    const stream = ev.streams.find(s => s.id === req.params.sid);
    if (!stream) return res.status(404).json({ error: 'stream introuvable' });
    const changes = update(req.body || {}, stream);
    const keys = Object.keys(changes);
    await pool.query(
      `UPDATE streams SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = $${keys.length + 1}`,
      [...keys.map(k => changes[k]), stream.id]
    );
    Object.assign(stream, changes);
    res.json({ ok: true, ...changes });
  });
}

app.post('/events/:id/streams/:sid/favorite', requireAdmin, limiterWrites,
  streamRoute(body => ({ is_favorite: !!body.is_favorite })));
app.post('/events/:id/streams/:sid/reactivate', requireAdmin, limiterWrites,
  streamRoute(() => ({ is_disabled: false, failure_count: 0, last_failure_at: null })));
app.post('/events/:id/streams/:sid/pause', requireAdmin, limiterWrites,
  streamRoute(() => ({ is_paused: true })));
app.post('/events/:id/streams/:sid/start', requireAdmin, limiterWrites,
  streamRoute(() => ({ is_paused: false })));
app.put('/events/:id/streams/:sid', requireAdmin, limiterWrites, streamRoute((body, stream) => ({
  label: String(body.label || stream.label).trim(),
  custom_title: body.customTitle || null,
  custom_interval_sec: body.customInterval ? Math.max(2, Math.min(300, Number.parseInt(body.customInterval, 10))) : null,
})));

// Exposés pour les tests d'intégration
export const internals = { events, pollOnce, pollEvents, endEvent, stopPolling, loadEvents, quota };

export async function init({ background = true } = {}) {
  await migrate();
  // Quota déjà consommé aujourd'hui (redémarrage en plein direct)
  const day = quotaDay();
  const { rows: [usage] } = await pool.query("SELECT units FROM api_usage WHERE day = $1 AND api = 'youtube'", [day]);
  if (usage) quota.restore(day, usage.units);
  await loadEvents({ poll: background });
  if (process.env.SEED_ON_START === 'true') await seed();
  if (background) startStatsRefresher(pool);
}

// Démarrage seulement si le fichier est lancé directement (pas dans les tests)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  init().then(() => {
    app.listen(process.env.PORT || 4000, () => console.log('Backend prêt sur', process.env.PORT || 4000));
  }).catch(e => {
    console.error('Démarrage impossible :', e);
    process.exit(1);
  });
}
