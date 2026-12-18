import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getEvents, getHistory } from '../api.js';
import AppHeader from '../components/AppHeader.jsx';
import { longDate, num, shortDate, time } from '../lib/format.js';

// Accueil client : directs en cours, évènements à venir, derniers lancements terminés
export default function ClientHome() {
  const [events, setEvents] = useState(null);
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    Promise.all([getEvents(), getHistory()])
      .then(([evs, hist]) => { if (mounted) { setEvents(evs); setHistory(hist); } })
      .catch(() => mounted && setError('Impossible de charger les évènements.'));
    return () => { mounted = false; };
  }, []);

  const open = (events || []).filter(e => e.status !== 'ended');
  const live = open.filter(e => e.startedAt && !e.is_paused);
  const upcoming = open.filter(e => !live.includes(e));
  const ended = history?.launches || [];

  return (
    <div className="rs">
      <AppHeader right={<span className="rs-hide-m">{longDate(new Date())}</span>} />
      <main className="rs-main">
        <h1 className="rs-h1">Évènements</h1>
        {error && <p className="rs-alert">{error}</p>}
        {!events && !error && <div className="rs-loading">Chargement…</div>}

        {events && (
          <>
            <section className="rs-section" aria-labelledby="g-live">
              <h2 id="g-live" className="rs-h2"><span className="rs-live">En direct</span></h2>
              {live.length === 0 && <p className="rs-empty">Aucun direct en cours.</p>}
              {live.map(ev => (
                <div key={ev.id} className="rs-panel" style={{ padding: 24, display: 'flex', gap: 32, alignItems: 'center', flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 260px' }}>
                    <div style={{ fontSize: 22, fontWeight: 600 }}>{ev.name}</div>
                    <div className="rs-sub">Commencé à {time(ev.startedAt)}, {ev.streamCount} streams suivis</div>
                  </div>
                  <div className="n" style={{ display: 'flex', flexDirection: 'column' }}>
                    <span className="rs-sub">Spectateurs</span>
                    <span style={{ fontSize: 32, fontWeight: 600 }}>{num(ev.total)}</span>
                  </div>
                  <div className="rs-actions">
                    <Link to={`/event/${ev.id}/stats`} className="rs-btn rs-btn--brand">Ouvrir la régie</Link>
                    <Link to={`/event/${ev.id}/live`} className="rs-btn">Voir les streams</Link>
                  </div>
                </div>
              ))}
            </section>

            <section className="rs-section" aria-labelledby="g-next">
              <h2 id="g-next" className="rs-h2">À venir</h2>
              {upcoming.length === 0 ? <p className="rs-empty">Aucun évènement programmé.</p> : (
                <table className="rs-table">
                  <thead><tr><th scope="col">Évènement</th><th scope="col">État</th><th scope="col" className="r">Streams</th><th scope="col" className="r"><span className="rs-hide-m">Lien</span></th></tr></thead>
                  <tbody>
                    {upcoming.map(ev => (
                      <tr key={ev.id}>
                        <th scope="row" className="strong">{ev.name}</th>
                        <td>{ev.is_paused ? 'En pause' : 'En attente du direct'}</td>
                        <td className={`r ${ev.streamCount ? '' : 'rs-alert'}`}>{ev.streamCount || 'Aucun stream'}</td>
                        <td className="r"><Link to={`/event/${ev.id}/stats`}>Régie</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="rs-section" aria-labelledby="g-done">
              <h2 id="g-done" className="rs-h2">Terminés</h2>
              {ended.length === 0 ? (
                <p className="rs-empty">Aucun lancement terminé pour le moment. Le rapport d'un direct apparaît ici à sa fin.</p>
              ) : (
                <>
                  <table className="rs-table">
                    <thead>
                      <tr>
                        <th scope="col">Évènement</th><th scope="col" className="rs-hide-m">Date</th>
                        <th scope="col" className="r">Pic</th><th scope="col" className="r">Vues rediffusion</th>
                        <th scope="col" className="r rs-hide-m"><span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Lien</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {ended.slice(0, 3).map(l => (
                        <tr key={l.id}>
                          <th scope="row" className="strong">
                            <Link to={`/event/${l.id}/report`} style={{ color: 'inherit', textDecoration: 'none' }}>{l.name}</Link>
                            <span className="sub rs-show-m">{shortDate(l.startedAt)}</span>
                          </th>
                          <td className="rs-hide-m">{shortDate(l.startedAt)}</td>
                          <td className="r">{num(l.peak)}</td>
                          <td className="r">{num(l.views)}</td>
                          <td className="r rs-hide-m"><Link to={`/event/${l.id}/report`}>Rapport</Link></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <Link to="/history" style={{ fontSize: 15 }}>Voir tout l'historique des lancements</Link>
                </>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
