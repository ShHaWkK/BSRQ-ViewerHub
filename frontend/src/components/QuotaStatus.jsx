import React, { useEffect, useState } from 'react';
import { getQuota } from '../api.js';
import { num } from '../lib/format.js';

const REFRESH_MS = 30_000;
const hour = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: 'numeric', minute: '2-digit' }).replace(':', ' h ');
const sec = (s) => `${String(s).replace('.', ',')} s`;

// Quota YouTube du jour et rythme réel du relevé commun, pour l'administration
export default function QuotaStatus() {
  const [q, setQ] = useState(null);

  useEffect(() => {
    let alive = true;
    const load = () => getQuota().then(v => alive && setQ(v)).catch(() => {});
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => { alive = false; clearInterval(t); };
  }, []);

  if (!q) return null;
  const { youtube: yt, twitch } = q;
  const rhythm = yt.everySec === null ? 'aucun direct suivi'
    : yt.slowed ? `toutes les ${sec(yt.everySec)} (au lieu de ${sec(yt.wantedEverySec)}, pour tenir jusqu'à ${hour(yt.resetAt)})`
      : `toutes les ${sec(yt.everySec)}`;

  return (
    <section aria-label="Quota des API" className="rs-section" style={{ gap: 10 }}>
      <div className="rs-strip">
        <div><span>Quota YouTube du jour</span><strong>{num(yt.used)} / {num(yt.limit)}</strong></div>
        <div><span>Relevé commun</span><strong>{yt.videos} vidéo{yt.videos > 1 ? 's' : ''}, {yt.unitsPerPoll} unité{yt.unitsPerPoll > 1 ? 's' : ''}</strong></div>
        <div><span>Twitch</span><strong>{twitch.configured ? `${twitch.channels} chaîne${twitch.channels > 1 ? 's' : ''}` : 'non configuré'}</strong></div>
      </div>
      <p className="rs-sub" style={{ margin: 0 }}>
        Tous les évènements partagent un seul relevé : jusqu'à 50 vidéos YouTube pour 1 unité, {rhythm}.
        Remise à zéro à {hour(yt.resetAt)} ; 10 % du quota restent en réserve.
        {yt.blockedUntil && ` YouTube a signalé le quota atteint : reprise à ${hour(yt.blockedUntil)}.`}
        {twitch.error && ` Twitch : ${twitch.error}.`}
      </p>
    </section>
  );
}
