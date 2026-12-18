import React, { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import AppHeader from '../components/AppHeader.jsx';
import AreaChart from '../components/AreaChart.jsx';
import useLiveEvent from '../hooks/useLiveEvent.js';
import { SERIES, num, pct, time } from '../lib/format.js';
import { csvUrl } from '../api.js';

const CONNECTION = {
  connecting: 'Connexion…',
  live: 'Mise à jour en continu',
  reconnecting: 'Connexion coupée, nouvel essai…',
  ended: 'Direct terminé',
};

// Régie : audience en direct d'un évènement (en mode admin : retour à la gestion et exports CSV)
export default function ClientDashboard({ admin = false }) {
  const { id } = useParams();
  const { event, state, history, connection, error } = useLiveEvent(id);

  // Pic : relevés reçus, plus la valeur affichée maintenant si elle est plus haute
  const peak = useMemo(() => {
    const best = history.reduce((b, p) => (p.total > (b?.total ?? -1) ? p : b), null);
    return state.total > (best?.total ?? 0) ? { ts: new Date().toISOString(), total: state.total } : best;
  }, [history, state.total]);
  const streams = useMemo(() => {
    const list = Object.values(state.streams || {});
    return list.sort((a, b) => b.current - a.current);
  }, [state]);
  const onlineCount = streams.filter(s => s.online).length;
  const ended = event?.status === 'ended' || connection === 'ended';

  if (error) {
    return <div className="rs"><AppHeader admin={admin} /><main className="rs-main"><p className="rs-alert">{error}</p></main></div>;
  }

  return (
    <div className="rs">
      <AppHeader admin={admin} right={<span className="rs-hide-m n">{CONNECTION[connection]}</span>} />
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
            </div>
            <div className="rs-actions">
              {ended
                ? <Link to={`/event/${id}/report`} className="rs-btn rs-btn--brand">Voir le rapport</Link>
                : <Link to={`/event/${id}/live`} className="rs-btn rs-btn--brand">Voir les streams</Link>}
            </div>
          </div>
        </div>

        {event?.quotaPausedUntil && (
          <p className="rs-alert" style={{ margin: 0 }}>Quota YouTube atteint : relevés suspendus jusqu'à {time(event.quotaPausedUntil)}.</p>
        )}

        <section aria-label="Audience" className="rs-kpis">
          <div className="rs-kpi"><span className="rs-kpi__label">Spectateurs maintenant</span><span className="rs-kpi__value">{num(state.total)}</span>
            <span className="rs-kpi__note">tous streams</span></div>
          <div className="rs-kpi"><span className="rs-kpi__label">Pic</span><span className="rs-kpi__value">{num(peak?.total ?? 0)}</span>
            <span className="rs-kpi__note">{peak ? `à ${time(peak.ts)}` : 'pas encore de relevé'}</span></div>
          <div className="rs-kpi"><span className="rs-kpi__label">Streams en direct</span><span className="rs-kpi__value">{onlineCount} sur {event?.streamCount ?? streams.length}</span>
            <span className="rs-kpi__note">suivis sur YouTube</span></div>
          <div className="rs-kpi"><span className="rs-kpi__label">Premier stream</span><span className="rs-kpi__value">{pct(streams[0]?.current ?? 0, state.total)}</span>
            <span className="rs-kpi__note">{streams[0]?.label || '–'}</span></div>
        </section>

        <section className="rs-section">
          <h2 className="rs-h2" style={{ marginBottom: 20 }}>Spectateurs depuis le début</h2>
          <AreaChart points={history} height={280} markers={peak ? [{ ts: peak.ts, label: 'Pic' }] : []} />
        </section>

        <section className="rs-section">
          <h2 className="rs-h2">Streams</h2>
          {streams.length === 0 ? <p className="rs-empty">Aucun relevé pour le moment.</p> : (
            <table className="rs-table">
              <thead><tr><th scope="col">Stream</th><th scope="col" className="rs-hide-m">État</th><th scope="col" className="r">Spectateurs</th><th scope="col" className="r">Part</th></tr></thead>
              <tbody>
                {streams.map((s, i) => (
                  <tr key={s.id}>
                    <th scope="row" style={{ fontWeight: 600 }}>
                      <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                        <span className="rs-swatch" style={{ background: SERIES[i % SERIES.length] }} />{s.label}
                      </span>
                    </th>
                    <td className="rs-hide-m rs-nowrap">{s.online ? <span className="rs-live">En direct</span> : s.ended ? 'Terminé' : <span className="rs-sub">Pas démarré</span>}</td>
                    <td className="r strong">{num(s.current)}</td>
                    <td className="r">{pct(s.current, state.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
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
