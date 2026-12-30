const HOST = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
const PROTO = typeof window !== 'undefined' ? window.location.protocol : 'http:';
const DEFAULT_API = `${PROTO}//${HOST}:4000`;
const API = import.meta.env.VITE_API_URL || DEFAULT_API;
const DEV_PORTS = new Set(['3000', '3001', '3019']);
const IS_DEV = typeof window !== 'undefined' && DEV_PORTS.has(window.location.port);

function joinUrl(base, path) {
  const b = (base || '').replace(/\/+$/, '');
  const p = (path || '').replace(/^\/+/, '');
  return `${b}/${p}`;
}

const API_IS_RELATIVE = typeof API === 'string' && API.startsWith('/');

async function fetchWithFallback(path, options) {
  // Première tentative: base explicitement configurée (peut être relative '/api')
  const primaryUrl = joinUrl(API, path);
  let res = await fetch(primaryUrl, options);
  const ct = res.headers.get('content-type') || '';
  // En DEV uniquement: si base relative et réponse HTML (frontend), retenter vers :4000
  const looksHtml = ct.includes('text/html');
  if (IS_DEV && API_IS_RELATIVE && looksHtml) {
    const fallbackUrl = joinUrl(DEFAULT_API, path);
    try {
      const res2 = await fetch(fallbackUrl, options);
      return res2;
    } catch {
      // en cas d'échec, retourner la réponse initiale pour que l'erreur soit explicite
      return res;
    }
  }
  return res;
}

async function readJsonOrThrow(res) {
  const ct = res.headers.get('content-type') || '';
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${res.url || ''} -> HTTP ${res.status}: ${text?.slice(0, 200) || ''}`);
  }
  if (!ct.includes('application/json')) {
    const body = await res.clone().text().catch(() => '');
    throw new Error(`${res.url || ''} -> Non-JSON response (${ct}). Body: ${body.slice(0, 200)}`);
  }
  try {
    return await res.json();
  } catch (e) {
    const body = await res.clone().text().catch(() => '');
    throw new Error(`${res.url || ''} -> Invalid JSON. Body: ${body.slice(0, 200)}`);
  }
}

export async function getEvents() {
  const res = await fetchWithFallback('/events');
  return readJsonOrThrow(res);
}

export async function createEvent(data) {
  const res = await fetchWithFallback('/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return readJsonOrThrow(res);
}

export async function getEvent(id) {
  const res = await fetchWithFallback(`/events/${id}`);
  return readJsonOrThrow(res);
}

export async function deleteEvent(id) {
  const res = await fetchWithFallback(`/events/${id}`, { method: 'DELETE', credentials: 'include' });
  if (!res.ok && res.status !== 204) {
    const text = await res.text().catch(() => '');
    throw new Error(`DELETE /events/${id} -> HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
}

export async function addStream(id, data) {
  const res = await fetchWithFallback(`/events/${id}/streams`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return readJsonOrThrow(res);
}

export async function removeStream(eventId, streamId) {
  const res = await fetchWithFallback(`/events/${eventId}/streams/${streamId}`, { method: 'DELETE' });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`DELETE /events/${eventId}/streams/${streamId} -> HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  // Le backend renvoie { ok: true } sur succès
  try {
    return await res.json();
  } catch {
    // Si pas de JSON, considérer comme succès (certains serveurs peuvent répondre 204)
    return { ok: true };
  }
}

// Fonctions pour contrôler la pause/start
export async function pauseEvent(eventId) {
  const res = await fetchWithFallback(`/events/${eventId}/pause`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });
  return readJsonOrThrow(res);
}

export async function startEvent(eventId) {
  const res = await fetchWithFallback(`/events/${eventId}/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });
  return readJsonOrThrow(res);
}

// Mettre à jour les détails d'un évènement (nom, intervalle)
export async function updateEvent(eventId, { name, pollIntervalSec }) {
  const res = await fetchWithFallback(`/events/${eventId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, pollIntervalSec })
  });
  return readJsonOrThrow(res);
}

// Fonctions pour gérer les favoris
export async function toggleStreamFavorite(eventId, streamId, isFavorite) {
  const res = await fetchWithFallback(`/events/${eventId}/streams/${streamId}/favorite`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_favorite: isFavorite })
  });
  return readJsonOrThrow(res);
}

// Fonction pour réactiver un stream désactivé
export async function reactivateStream(eventId, streamId) {
  const res = await fetchWithFallback(`/events/${eventId}/streams/${streamId}/reactivate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });
  return readJsonOrThrow(res);
}

export async function updateStream(eventId, streamId, data) {
  const res = await fetchWithFallback(`/events/${eventId}/streams/${streamId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return readJsonOrThrow(res);
}

export async function pauseStream(eventId, streamId) {
  const res = await fetchWithFallback(`/events/${eventId}/streams/${streamId}/pause`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });
  return readJsonOrThrow(res);
}

export async function startStream(eventId, streamId) {
  const res = await fetchWithFallback(`/events/${eventId}/streams/${streamId}/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });
  return readJsonOrThrow(res);
}

// Récupérer le titre YouTube avec repli si la base API relative renvoie du HTML
export async function getYoutubeTitle(videoId) {
  // Encoder systématiquement pour supporter les URLs complètes
  const safe = encodeURIComponent(String(videoId || ''));
  const res = await fetchWithFallback(`/youtube/title/${safe}`);
  return readJsonOrThrow(res);
}

// Génération d'un magic link côté serveur (protégé)
export async function generateMagicLink(redirect, ttlSec = 60 * 60 * 24 * 60, aud = 'admin') {
  const res = await fetchWithFallback('/auth/magic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect, ttlSec, aud })
  });
  const data = await readJsonOrThrow(res);
  if (!data?.url) throw new Error('Réponse invalide lors de la génération du magic link');
  // Le lien passe par le préfixe de l'API (/api/m/…) : tout proxy qui sert l'API le transmet au backend,
  // même s'il n'a pas de règle dédiée à /m/ (cas du nginx de staging)
  // L'adresse est celle du site ouvert par l'admin (le proxy peut masquer le port ou le protocole au backend)
  const { pathname } = new URL(data.url, window.location.origin);
  if (API_IS_RELATIVE && pathname.startsWith('/m/')) return `${window.location.origin}${API.replace(/\/+$/, '')}${pathname}`;
  return data.url;
}

export async function logout() {
  const res = await fetchWithFallback('/auth/logout', {
    method: 'POST',
    credentials: 'include'
  });
  return readJsonOrThrow(res);
}

// --- Historique des lancements ---
export async function getHistory() {
  return readJsonOrThrow(await fetchWithFallback('/history', { credentials: 'include' }));
}

export async function getReport(eventId) {
  return readJsonOrThrow(await fetchWithFallback(`/events/${eventId}/report`, { credentials: 'include' }));
}

// Relit tout de suite les vues des rediffusions (le serveur limite à une fois toutes les 5 min)
export async function refreshStats(eventId) {
  return readJsonOrThrow(await fetchWithFallback(`/events/${eventId}/stats/refresh`, { method: 'POST', credentials: 'include' }));
}

export async function endEvent(eventId) {
  return readJsonOrThrow(await fetchWithFallback(`/events/${eventId}/end`, { method: 'POST', credentials: 'include' }));
}

export async function reopenEvent(eventId) {
  return readJsonOrThrow(await fetchWithFallback(`/events/${eventId}/reopen`, { method: 'POST', credentials: 'include' }));
}

// URL d'un export CSV, à utiliser comme lien de téléchargement
export function csvUrl(path) {
  return joinUrl(API, path);
}

// Lancement précédent, minute par minute depuis son début (comparaison en direct)
export async function getQuota() {
  return readJsonOrThrow(await fetchWithFallback('/quota', { credentials: 'include' }));
}

export async function getCompare(eventId) {
  return readJsonOrThrow(await fetchWithFallback(`/events/${eventId}/compare`, { credentials: 'include' }));
}

// ---- Découverte des directs (recherche YouTube/Twitch, Claude en option) ----
const postJson = (path, body) => fetchWithFallback(path, {
  method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
});

// Erreur lisible renvoyée par le serveur ({ error }) plutôt que le texte HTTP brut
async function readJsonOrError(res) {
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error || `Erreur ${res.status}`);
  }
  return res.json();
}

// Dernière recherche de l'évènement (ne coûte rien)
export async function getDiscovery(eventId) {
  return readJsonOrError(await fetchWithFallback(`/events/${eventId}/discover`, { credentials: 'include' }));
}

// Nouvelle recherche : 101 unités de quota YouTube
export async function runDiscovery(eventId, { hint = '', useAi = true } = {}) {
  return readJsonOrError(await postJson(`/events/${eventId}/discover`, { hint, useAi }));
}

export async function getDiscoverConfig() {
  return readJsonOrError(await fetchWithFallback('/discover/config', { credentials: 'include' }));
}

// Directs terminés (pour remplir l'historique)
export async function searchPastLives({ query, hint = '', useAi = true }) {
  return readJsonOrError(await postJson('/discover/past', { query, hint, useAi }));
}

// launches : [{ name, videoIds }]
export async function importPastLives(launches) {
  return readJsonOrError(await postJson('/discover/import', { launches }));
}
