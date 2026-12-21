import { useEffect, useMemo, useState } from 'react';
import useLiveEvent from './useLiveEvent.js';
import { getCompare } from '../api.js';
import { compareCurve, engagement, previousAt, trend } from '../lib/live.js';

// Tout ce qu'affichent la Régie et le mode écran : direct, pic, tendance, comparaison, engagement
export default function useAudience(id) {
  const live = useLiveEvent(id);
  const { event, state, history, connection } = live;
  const [compare, setCompare] = useState(null);
  const [now, setNow] = useState(Date.now());

  // Horloge : compte à rebours et « même minute » du lancement précédent
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  // Le lancement précédent dépend de l'heure de début : relu quand elle est connue
  const startedAt = event?.startedAt || null;
  useEffect(() => {
    let cancelled = false;
    getCompare(id).then(c => { if (!cancelled) setCompare(c); }).catch(() => {});
    return () => { cancelled = true; };
  }, [id, startedAt]);

  const streams = useMemo(
    () => Object.values(state.streams || {}).sort((a, b) => b.current - a.current),
    [state],
  );

  // Pic : relevés reçus, plus la valeur affichée maintenant si elle est plus haute
  const peak = useMemo(() => {
    const best = history.reduce((b, p) => (p.total > (b?.total ?? -1) ? p : b), null);
    return state.total > (best?.total ?? 0) ? { ts: new Date().toISOString(), total: state.total } : best;
  }, [history, state.total]);

  const ended = event?.status === 'ended' || connection === 'ended';
  const previous = compare?.previous || null;
  const refTs = ended && event?.endedAt ? event.endedAt : now;

  return {
    ...live,
    streams,
    peak,
    ended,
    now,
    onlineCount: streams.filter(s => s.online).length,
    estimated: streams.some(s => s.estimated),
    trend: ended ? null : trend(history),
    engagement: engagement(streams),
    previous,
    previousNow: ended ? null : previousAt(compare, startedAt, refTs),
    previousCurve: compareCurve(compare, startedAt),
    record: !!(previous && peak && peak.total > previous.peak),
  };
}
