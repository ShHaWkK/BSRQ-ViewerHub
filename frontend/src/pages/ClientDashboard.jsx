import React from 'react';
import { Link, useParams } from 'react-router-dom';
import AppHeader from '../components/AppHeader.jsx';
import AreaChart from '../components/AreaChart.jsx';
import AnimatedNumber from '../components/AnimatedNumber.jsx';
import useAudience from '../hooks/useAudience.js';
import { SERIES, num, pct, signed, time } from '../lib/format.js';
import { countdown, deltaPct, shortName } from '../lib/live.js';
import { csvUrl } from '../api.js';

const CONNECTION = {
  connecting: 'Connexion…',
  live: 'Mise à jour en continu',
  reconnecting: 'Connexion coupée, nouvel essai…',
  ended: 'Direct terminé',
};

// Pastille « ↑ +2 340 en 5 min »
export function TrendPill({ trend }) {
  if (!trend) return null;
  const dir = trend.delta > 0 ? 'up' : trend.delta < 0 ? 'down' : 'flat';
  const arrow = { up: '↑', down: '↓', flat: '→' }[dir];
  return (
    <span className={`rs-trend rs-trend--${dir}`}>
      <span aria-hidden="true">{arrow}</span> {trend.delta === 0 ? 'stable' : signed(trend.delta)} en {trend.minutes} min
    </span>
  );
}

// Bandeau quand le pic dépasse celui du lancement précédent
export function RecordBanner({ peak, previous }) {
  return (
    <p className="rs-record" role="status">
      <strong>Record battu</strong>
      <span>{num(peak.total)} spectateurs au pic, plus que {previous.name} ({num(previous.peak)})</span>
    </p>
  );
}

// Régie : audience en direct d'un évènement (en mode admin : retour à la gestion et exports CSV)
export default function ClientDashboard({ admin = false }) {
  const { id } = useParams();
  const a = useAudience(id);
  const { event, state, history, connection, error, streams, peak, ended, previous } = a;

  if (error) {
    return <div className="rs"><AppHeader admin={admin} /><main className="rs-main"><p className="rs-alert">{error}</p></main></div>;
  }

  const waiting = !ended && !event?.startedAt;
  const soon = waiting && event?.scheduledStartAt ? countdown(event.scheduledStartAt, a.now) : null;
  const eng = a.engagement;
  const hasEngagement = !waiting && (eng.likes !== null || eng.comments !== null || eng.views !== null);

  return (
    <div className="rs">
      <AppHeader admin={admin} right={<span className="rs-hide-m n">{CONNECTION[ended ? 'ended' : connection]}</span>} />
      <main className="rs-main">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {admin
            ? <Link to={`/admin/event/${id}`} className="rs-crumb">Gestion de l'évènement</Link>
            : <Link to="/events" className="rs-crumb">Évènements</Link>}
          <div className="rs-row">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {ended ? <span className="rs-sub">Direct terminé</span> : event?.startedAt ? <span className="rs-live">En direct</span> : <span className="rs-sub">En attente du direct</span>}
              <h1 className="rs-h1">{event?.name || '…'}</h1>
              {event?.startedAt && <p className="rs-lead">Commencé à {time(event.startedAt)}{ended && event.endedAt ? `, terminé à ${time(event.endedAt)}` : ''}.</p>}
              {waiting && event?.scheduledStartAt && (
                <p className="rs-lead">Début prévu à {time(event.scheduledStartAt)}{soon ? `, ${soon}` : ', le direct va commencer'}.</p>
              )}
            </div>
            <div className="rs-actions">
              {!ended && <Link to={`/event/${id}/ecran`} className="rs-btn">Mode écran</Link>}
              {ended
                ? <Link to={`/event/${id}/report`} className="rs-btn rs-btn--brand">Voir le rapport</Link>
                : <Link to={`/event/${id}/live`} className="rs-btn rs-btn--brand">Voir les streams</Link>}
            </div>
          </div>
        </div>

        {event?.quotaPausedUntil && (
          <p className="rs-alert" style={{ margin: 0 }}>Quota YouTube atteint : relevés suspendus jusqu'à {time(event.quotaPausedUntil)}.</p>
        )}
        {a.record && <RecordBanner peak={peak} previous={previous} />}

        <section aria-label="Audience" className="rs-kpis">
          <div className="rs-kpi">
            <span className="rs-kpi__label">Spectateurs maintenant</span>
            <span className="rs-kpi__value"><AnimatedNumber value={state.total} /></span>
            <span className="rs-kpi__note">{a.trend ? <TrendPill trend={a.trend} /> : 'tous streams'}</span>
          </div>
          <div className="rs-kpi">
            <span className="rs-kpi__label">Pic</span>
            <span className="rs-kpi__value"><AnimatedNumber value={peak?.total ?? 0} /></span>
            <span className="rs-kpi__note">{peak ? `à ${time(peak.ts)}` : 'pas encore de relevé'}</span>
          </div>
          {previous ? (
            <div className="rs-kpi">
              <span className="rs-kpi__label" title={previous.name}>{previous.name}</span>
              {a.previousNow !== null ? (
                <>
                  <span className="rs-kpi__value">{num(a.previousNow)}</span>
                  <span className="rs-kpi__note">à la même minute{state.total && a.previousNow ? `, ${deltaPct(state.total, a.previousNow)} ici` : ''}</span>
                </>
              ) : (
                <>
                  <span className="rs-kpi__value">{num(previous.peak)}</span>
                  <span className="rs-kpi__note">{ended && peak ? `son pic, ${deltaPct(peak.total, previous.peak)} ici` : a.record ? 'son pic, battu ici' : 'pic à battre'}</span>
                </>
              )}
            </div>
          ) : (
            <div className="rs-kpi">
              <span className="rs-kpi__label">Premier stream</span>
              <span className="rs-kpi__value">{pct(streams[0]?.current ?? 0, state.total)}</span>
              <span className="rs-kpi__note">{streams[0]?.label || '–'}</span>
            </div>
          )}
          <div className="rs-kpi">
            <span className="rs-kpi__label">Streams en direct</span>
            <span className="rs-kpi__value">{a.onlineCount} sur {event?.streamCount ?? streams.length}</span>
            <span className="rs-kpi__note">suivis sur {streams.some(s => s.platform === 'twitch') ? 'YouTube et Twitch' : 'YouTube'}</span>
          </div>
        </section>

        {hasEngagement && (
          <section aria-label="Engagement" className="rs-strip">
            <div><span>J'aime</span><strong><AnimatedNumber value={eng.likes} format={v => (eng.likes === null ? '–' : num(v))} /></strong></div>
            <div><span>Commentaires</span><strong><AnimatedNumber value={eng.comments} format={v => (eng.comments === null ? '–' : num(v))} /></strong></div>
            <div><span>Vues des vidéos</span><strong><AnimatedNumber value={eng.views} format={v => (eng.views === null ? '–' : num(v))} /></strong></div>
          </section>
        )}

        <section className="rs-section">
          <h2 className="rs-h2" style={{ marginBottom: 20 }}>Spectateurs depuis le début</h2>
          <AreaChart points={history} height={280} markers={peak ? [{ ts: peak.ts, label: 'Pic' }] : []}
            compare={a.previousCurve} live={!ended}
            compareName={previous ? shortName(previous.name) : ''} currentName={shortName(event?.name) || 'Ce direct'} />
        </section>

        <section className="rs-section">
          <h2 className="rs-h2">Streams</h2>
          {streams.length === 0 ? <p className="rs-empty">Aucun relevé pour le moment.</p> : (
            <table className="rs-table">
              <thead>
                <tr>
                  <th scope="col">Stream</th><th scope="col" className="rs-hide-m">État</th>
                  <th scope="col" className="r">Spectateurs</th><th scope="col" className="r">Part</th>
                  <th scope="col" className="r rs-hide-m">J'aime</th>
                </tr>
              </thead>
              <tbody>
                {streams.map((s, i) => (
                  <tr key={s.id}>
                    <th scope="row" style={{ fontWeight: 600 }}>
                      <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                        <span className="rs-swatch" style={{ background: SERIES[i % SERIES.length] }} />{s.label}
                        {s.platform === 'twitch' && <span className="rs-sub" style={{ fontWeight: 400 }}>Twitch</span>}
                      </span>
                    </th>
                    <td className="rs-hide-m rs-nowrap">{s.online ? <span className="rs-live">En direct</span> : s.ended ? 'Terminé' : <span className="rs-sub">{s.platform === 'twitch' ? 'Hors ligne' : 'Pas démarré'}</span>}</td>
                    <td className="r strong">
                      {s.estimated && <span className="rs-approx" title="YouTube n'a pas donné ce chiffre au dernier relevé : dernière valeur connue">≈ </span>}
                      {num(s.current)}
                    </td>
                    <td className="r">{pct(s.current, state.total)}</td>
                    <td className="r rs-hide-m">{num(s.likes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {a.estimated && <p className="rs-sub" style={{ margin: 0 }}>≈ : YouTube n'a pas donné ce chiffre au dernier relevé, la dernière valeur connue est affichée.</p>}
        </section>

        {admin && (
          <section className="rs-section">
            <h2 className="rs-h2">Exports CSV</h2>
            <p className="rs-sub" style={{ margin: 0 }}>Relevés depuis le début du direct, séparateur « ; », lisibles dans Excel.</p>
            <div className="rs-actions">
              <a className="rs-btn" href={csvUrl(`/events/${id}/history.csv`)} download>Total</a>
              <a className="rs-btn" href={csvUrl(`/events/${id}/streams/history.csv`)} download>Tous les streams</a>
              {streams.map(s => (
                <a key={s.id} className="rs-btn rs-btn--sm" href={csvUrl(`/events/${id}/streams/${s.id}/history.csv`)} download>{s.label}</a>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
