// Client minimal de l'API Twitch (Helix) : spectateurs des chaînes en direct.
// Pas de quota journalier : 800 requêtes par minute, 100 chaînes par requête.
// Identifiants : TWITCH_CLIENT_ID et TWITCH_CLIENT_SECRET (jeton d'application obtenu et renouvelé ici),
// ou TWITCH_APP_TOKEN pour fournir directement un jeton d'application.

const API_BASE = () => (process.env.TWITCH_API_BASE || 'https://api.twitch.tv/helix').replace(/\/+$/, '');
const AUTH_BASE = () => (process.env.TWITCH_AUTH_BASE || 'https://id.twitch.tv/oauth2').replace(/\/+$/, '');
const TIMEOUT_MS = 10_000;
export const MAX_LOGINS_PER_CALL = 100;

export class TwitchError extends Error {
  // kind : 'config', 'auth', 'rate', 'http', 'network'
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

export const twitchConfigured = () =>
  !!(process.env.TWITCH_CLIENT_ID && (process.env.TWITCH_CLIENT_SECRET || process.env.TWITCH_APP_TOKEN));

// Nom de chaîne Twitch depuis un lien (twitch.tv/nom), sinon null
const RESERVED = new Set(['videos', 'directory', 'settings', 'p', 'search', 'downloads', 'jobs', 'turbo']);
export function extractTwitchLogin(input) {
  const m = String(input || '').trim().match(/^(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\/([A-Za-z0-9_]{3,25})(?:[/?#]|$)/i);
  if (!m || RESERVED.has(m[1].toLowerCase())) return null;
  return m[1].toLowerCase();
}

let token = null;
let tokenExpiresAt = 0;

async function appToken() {
  if (process.env.TWITCH_APP_TOKEN) return process.env.TWITCH_APP_TOKEN;
  if (token && Date.now() < tokenExpiresAt - 60_000) return token;
  if (!twitchConfigured()) throw new TwitchError('config', 'TWITCH_CLIENT_ID et TWITCH_CLIENT_SECRET manquants');
  let res;
  try {
    res = await fetch(`${AUTH_BASE()}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.TWITCH_CLIENT_ID,
        client_secret: process.env.TWITCH_CLIENT_SECRET,
        grant_type: 'client_credentials',
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new TwitchError('network', `Twitch injoignable : ${e.message}`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new TwitchError('auth', `Identifiants Twitch refusés (HTTP ${res.status})`);
  token = body.access_token;
  tokenExpiresAt = Date.now() + (Number(body.expires_in) || 3600) * 1000;
  return token;
}

async function helix(path, params, retry = true) {
  if (!twitchConfigured()) throw new TwitchError('config', 'Twitch n\'est pas configuré');
  const url = new URL(`${API_BASE()}/${path}`);
  for (const [k, v] of params) url.searchParams.append(k, v);
  let res;
  try {
    res = await fetch(url, {
      headers: { 'Client-Id': process.env.TWITCH_CLIENT_ID, Authorization: `Bearer ${await appToken()}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    if (e instanceof TwitchError) throw e;
    throw new TwitchError('network', `Twitch injoignable : ${e.message}`);
  }
  // Jeton expiré ou révoqué : un nouveau, une seule fois
  if (res.status === 401 && retry && !process.env.TWITCH_APP_TOKEN) {
    token = null;
    return helix(path, params, false);
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 429) throw new TwitchError('rate', 'Limite de requêtes Twitch atteinte');
  if (res.status === 401 || res.status === 403) throw new TwitchError('auth', 'Accès refusé par Twitch');
  if (!res.ok) throw new TwitchError('http', `Twitch HTTP ${res.status}`);
  return body.data || [];
}

// Chaînes en direct : Map nom -> { login, displayName, title, viewers, startedAt }.
// Une chaîne absente de la Map n'est pas en direct (ce n'est pas une erreur).
export async function fetchChannels(logins) {
  const unique = [...new Set(logins.filter(Boolean).map(l => l.toLowerCase()))];
  const live = new Map();
  for (let i = 0; i < unique.length; i += MAX_LOGINS_PER_CALL) {
    const part = unique.slice(i, i + MAX_LOGINS_PER_CALL);
    const data = await helix('streams', [...part.map(l => ['user_login', l]), ['first', '100']]);
    for (const s of data) {
      if (s.type && s.type !== 'live') continue;
      live.set(String(s.user_login).toLowerCase(), {
        login: String(s.user_login).toLowerCase(),
        displayName: s.user_name || s.user_login,
        title: s.title || null,
        viewers: Number(s.viewer_count) || 0,
        startedAt: s.started_at ? new Date(s.started_at) : null,
      });
    }
  }
  return live;
}

// Chaîne existante ? { login, displayName } ou null
export async function fetchUser(login) {
  const [u] = await helix('users', [['login', login.toLowerCase()]]);
  return u ? { login: String(u.login).toLowerCase(), displayName: u.display_name || u.login } : null;
}

// Recherche de chaînes Twitch en direct par mots-clés (sans quota) : [{ login, displayName, title }]
export async function searchChannels(query, { first = 20 } = {}) {
  const data = await helix('search/channels', [['query', query], ['live_only', 'true'], ['first', String(first)]]);
  return data.filter(c => c.is_live !== false).map(c => ({
    login: String(c.broadcaster_login || '').toLowerCase(),
    displayName: c.display_name || c.broadcaster_login,
    title: c.title || '',
  })).filter(c => c.login);
}
