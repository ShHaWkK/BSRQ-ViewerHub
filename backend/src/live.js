// Règles du suivi en direct, sans base ni réseau : testables seules.

const MIN = 60_000;
const HOUR = 60 * MIN;

// Relevés pendant lesquels on garde la dernière valeur d'un stream que YouTube ne renvoie plus
export const HOLD_POLLS = 3;

// Valeur en direct d'un stream. YouTube omet parfois concurrentViewers (ou la vidéo entière) le temps
// d'un relevé : sans fin confirmée, on garde la dernière valeur quelques relevés au lieu de tomber à 0,
// ce qui créerait un faux creux dans la courbe et un faux total.
export function liveValue(stream, video) {
  if (video && video.concurrentViewers !== null && !video.actualEndAt) {
    stream.held = { viewers: video.concurrentViewers, misses: 0 };
    return { viewers: video.concurrentViewers, online: true, estimated: false };
  }
  if (!video?.actualEndAt && stream.held && stream.held.misses < HOLD_POLLS) {
    stream.held.misses++;
    return { viewers: stream.held.viewers, online: true, estimated: true };
  }
  stream.held = null;
  return { viewers: 0, online: false, estimated: false };
}

// Début programmé le plus proche, seulement si tous les streams suivis en ont un
// (un stream sans heure programmée peut démarrer à tout moment)
export function scheduledStart(streams) {
  if (!streams.length) return null;
  let first = null;
  for (const s of streams) {
    if (!s.scheduled_start_at) return null;
    const t = new Date(s.scheduled_start_at).getTime();
    if (first === null || t < first) first = t;
  }
  return first;
}

// Délai avant le prochain relevé tant que le direct n'a pas commencé.
// Loin du début programmé, on relève rarement pour garder le quota YouTube pour le direct ;
// à l'approche et après l'heure prévue (retards fréquents), on relève vite pour voir le début.
export function idleDelayMs(scheduledAt, { now = Date.now(), pollMs, idleMs }) {
  const normal = Math.max(pollMs, idleMs);
  if (scheduledAt === null || scheduledAt === undefined) return normal;
  const left = scheduledAt - now;
  if (left <= 15 * MIN) return left > -2 * HOUR ? Math.max(pollMs, 15_000) : normal;
  const tier = left > 6 * HOUR ? 30 * MIN : left > HOUR ? 10 * MIN : normal;
  // Jamais au-delà de 15 min avant l'heure prévue
  return Math.max(normal, Math.min(tier, left - 15 * MIN));
}
