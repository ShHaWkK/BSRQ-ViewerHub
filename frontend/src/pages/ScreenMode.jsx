import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import AreaChart from '../components/AreaChart.jsx';
import AnimatedNumber from '../components/AnimatedNumber.jsx';
import useAudience from '../hooks/useAudience.js';
import { SERIES, num, pct, time } from '../lib/format.js';
import { countdown, deltaPct, shortName } from '../lib/live.js';
import { RecordBanner, TrendPill } from './ClientDashboard.jsx';
import logo from '../assets/bsrq.png';

// Écran de la salle de contrôle : le total en très grand, la courbe et les streams.
// Garde l'écran allumé tant que la page est visible.
export default function ScreenMode() {
  const { id } = useParams();
  const a = useAudience(id);
  const { event, state, history, streams, peak, ended, previous } = a;
  const root = useRef(null);
  const [full, setFull] = useState(false);

  useEffect(() => {
    let lock = null;
    const acquire = async () => {
      try { if (document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen'); } catch { /* refusé : sans effet */ }
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    const onFull = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFull);
    return () => {
      document.removeEventListener('visibilitychange', acquire);
      document.removeEventListener('fullscreenchange', onFull);
      lock?.release().catch(() => {});
    };
  }, []);

  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else root.current?.requestFullscreen?.().catch(() => {});
  };

  const status = ended ? 'Direct terminé' : event?.startedAt ? null : event?.scheduledStartAt
    ? `Début prévu à ${time(event.scheduledStartAt)}${countdown(event.scheduledStartAt, a.now) ? `, ${countdown(event.scheduledStartAt, a.now)}` : ''}`
    : 'En attente du direct';
  const top = streams.slice(0, 6);

  return (
    <div className="rs rs-screen" ref={root}>
      <header className="rs-screen__bar">
        <img src={logo} alt="Road to Stats, BSRQ et Arianespace" className="rs-screen__logo" />
        <div className="rs-screen__title">
          {status ? <span className="rs-sub">{status}</span> : <span className="rs-live">En direct</span>}
          <span>{event?.name || '…'}</span>
        </div>
        <div className="rs-screen__tools">
          <button type="button" className="rs-btn rs-btn--sm" onClick={toggleFull}>{full ? 'Quitter le plein écran' : 'Plein écran'}</button>
          <Link to={`/event/${id}/stats`} className="rs-btn rs-btn--sm">Retour à la Régie</Link>
        </div>
      </header>

      <main className="rs-screen__main">
        <section className="rs-screen__hero" aria-label="Spectateurs maintenant">
          <span className="rs-screen__label">Spectateurs en direct</span>
          <span className="rs-screen__total n"><AnimatedNumber value={state.total} duration={1200} /></span>
          <TrendPill trend={a.trend} />
          {a.record && <RecordBanner peak={peak} previous={previous} />}
          <div className="rs-screen__kpis">
            <div><span>Pic</span><strong><AnimatedNumber value={peak?.total ?? 0} /></strong><em>{peak ? `à ${time(peak.ts)}` : '–'}</em></div>
            {previous && (
              <div>
                <span title={previous.name}>{previous.name}</span>
                <strong>{num(a.previousNow ?? previous.peak)}</strong>
                <em>{a.previousNow !== null
                  ? state.total && a.previousNow ? `même minute, ${deltaPct(state.total, a.previousNow)} ici` : 'à la même minute'
                  : a.record ? 'son pic, battu' : 'pic à battre'}</em>
              </div>
            )}
            <div><span>Streams en direct</span><strong>{a.onlineCount} sur {event?.streamCount ?? streams.length}</strong><em>{streams.some(s => s.platform === 'twitch') ? 'YouTube et Twitch' : 'YouTube'}</em></div>
            {a.engagement.likes !== null && event?.startedAt && (
              <div><span>J'aime</span><strong><AnimatedNumber value={a.engagement.likes} /></strong><em>tous streams</em></div>
            )}
          </div>
        </section>

        <section className="rs-screen__side" aria-label="Streams">
          {top.length === 0 && <p className="rs-sub">Aucun relevé pour le moment.</p>}
          {top.map((s, i) => (
            <div key={s.id} className="rs-screen__stream">
              <div className="rs-screen__stream-head">
                <span className="rs-screen__name">{s.label}</span>
                <span className="n">{s.estimated ? '≈ ' : ''}{num(s.current)} <small>{pct(s.current, state.total)}</small></span>
              </div>
              <div className="rs-screen__bar-track">
                <div className="rs-screen__bar-fill" style={{
                  width: `${state.total ? (s.current / Math.max(1, streams[0].current)) * 100 : 0}%`,
                  background: SERIES[i % SERIES.length],
                }} />
              </div>
            </div>
          ))}
        </section>

        <section className="rs-screen__chart" aria-label="Courbe d'audience">
          <AreaChart points={history} height={220} markers={peak ? [{ ts: peak.ts, label: 'Pic' }] : []}
            compare={a.previousCurve} live={!ended}
            compareName={previous ? shortName(previous.name) : ''} currentName={shortName(event?.name) || 'Ce direct'} />
        </section>
      </main>
    </div>
  );
}
