import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { csvUrl, getHistory } from '../api.js';
import AppHeader from '../components/AppHeader.jsx';
import { dayMonth, duration, num, relativeDay, shortDate } from '../lib/format.js';

// Historique des lancements : chiffres cumulés, pic par lancement, comparaison, liste complète
export default function History() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [year, setYear] = useState('all');
  const [cmp, setCmp] = useState([null, null]);

  useEffect(() => {
    let mounted = true;
    getHistory()
      .then(d => {
        if (!mounted) return;
        setData(d);
        setCmp([d.launches[0]?.id ?? null, d.launches[1]?.id ?? null]);
      })
      .catch(() => mounted && setError('Impossible de charger l\'historique.'));
    return () => { mounted = false; };
  }, []);

  const launches = data?.launches || [];
  const years = useMemo(() => [...new Set(launches.map(l => new Date(l.startedAt || l.endedAt).getFullYear()))], [launches]);
  const shown = launches.filter(l =>
    (year === 'all' || new Date(l.startedAt || l.endedAt).getFullYear() === Number(year))
    && l.name.toLowerCase().includes(query.trim().toLowerCase()));
  // Barres du plus ancien au plus récent, le dernier en couleur de marque
  const bars = launches.slice(0, 8).reverse();
  const maxPeak = Math.max(1, ...bars.map(l => l.peak ?? 0));
  const [a, b] = cmp.map(id => launches.find(l => l.id === id));

  return (
    <div className="rs">
      <AppHeader />
      <main className="rs-main">
        <div className="rs-row">
          <div style={{ flex: '1 1 520px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h1 className="rs-h1">Historique des lancements</h1>
            <p className="rs-lead">Tous les directs suivis. Les vues des rediffusions sont relues sur YouTube automatiquement.</p>
          </div>
          {data && (
            <div className="rs-actions">
              <span className="rs-sub n">Dernière mise à jour : {relativeDay(data.totals.lastRefresh)}</span>
              <a className="rs-btn rs-btn--brand" href={csvUrl('/history.csv')}>Exporter en CSV</a>
            </div>
          )}
        </div>

        {error && <p className="rs-alert">{error}</p>}
        {!data && !error && <div className="rs-loading">Chargement…</div>}
        {data && launches.length === 0 && (
          <p className="rs-empty">Aucun lancement terminé pour le moment. Un direct apparaît ici dès sa fin, avec son rapport.</p>
        )}

        {data && launches.length > 0 && (
          <>
            <section aria-label="Chiffres cumulés" className="rs-kpis">
              <div className="rs-kpi"><span className="rs-kpi__label">Lancements suivis</span><span className="rs-kpi__value">{launches.length}</span>
                <span className="rs-kpi__note">depuis {shortDate(launches.at(-1).startedAt)}</span></div>
              <div className="rs-kpi"><span className="rs-kpi__label">Pic le plus haut</span><span className="rs-kpi__value">{num(data.totals.record?.peak)}</span>
                <span className="rs-kpi__note">{data.totals.record?.name}, {dayMonth(data.totals.record?.startedAt)}</span></div>
              <div className="rs-kpi"><span className="rs-kpi__label">Vues des rediffusions</span><span className="rs-kpi__value">{num(data.totals.views)}</span>
                <span className="rs-kpi__note">tous streams, tous lancements</span></div>
              <div className="rs-kpi"><span className="rs-kpi__label">Streams suivis</span><span className="rs-kpi__value">{num(data.totals.streams)}</span>
                <span className="rs-kpi__note">au total</span></div>
            </section>

            <section className="rs-grid-2">
              <div className="rs-section">
                <h2 className="rs-h2">Pic d'audience par lancement</h2>
                <div style={{ display: 'flex', alignItems: 'flex-end', height: 200, borderBottom: '1px solid var(--rs-axis)' }}>
                  {bars.map((l, i) => (
                    <div key={l.id} style={{ flex: 1, display: 'flex', justifyContent: 'center', height: '100%', alignItems: 'flex-end' }}>
                      <div title={`${l.name} : ${num(l.peak)}`} style={{
                        width: '44%', height: `${(l.peak / maxPeak) * 92}%`,
                        background: i === bars.length - 1 ? 'var(--brand)' : 'var(--rs-s4)',
                      }} />
                    </div>
                  ))}
                </div>
                <div className="rs-bars">
                  {bars.map(l => (
                    <div key={l.id}>
                      <span className="n" style={{ fontSize: 15, fontWeight: 600 }}>{l.imported ? <span className="rs-approx">inconnu</span> : num(l.peak)}</span>
                      <span className="rs-bars__name">{l.name}</span>
                    </div>
                  ))}
                </div>
              </div>

              {launches.length > 1 && (
                <div className="rs-section">
                  <h2 className="rs-h2">Comparer deux lancements</h2>
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10 }}>
                    {[0, 1].map(i => (
                      <select key={i} className="rs-field" aria-label={`Lancement ${i + 1}`} value={cmp[i] || ''}
                        onChange={e => setCmp(c => (i ? [c[0], e.target.value] : [e.target.value, c[1]]))}>
                        {launches.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                      </select>
                    ))}
                  </div>
                  {a && b && (
                    <table className="rs-table">
                      <thead><tr><th scope="col"><span className="rs-hide-m">Mesure</span></th><th scope="col" className="r">{a.name}</th><th scope="col" className="r">{b.name}</th></tr></thead>
                      <tbody>
                        {[
                          ['Pic', a.peak, b.peak],
                          ['Moyenne', a.avg, b.avg],
                          ['Durée', duration(a.durationMin), duration(b.durationMin)],
                          ['Streams', a.streamCount, b.streamCount],
                          ['Vues des rediffusions', a.views, b.views],
                          ['Likes', a.likes, b.likes],
                        ].map(([label, x, y]) => (
                          <tr key={label}>
                            <th scope="row" style={{ fontWeight: 400 }}>{label}</th>
                            <td className="r strong">{x == null ? <span className="rs-approx">inconnu</span> : typeof x === 'number' ? num(x) : x}</td>
                            <td className="r">{y == null ? <span className="rs-approx">inconnu</span> : typeof y === 'number' ? num(y) : y}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </section>

            <section className="rs-section">
              <div className="rs-row">
                <h2 className="rs-h2">Tous les lancements</h2>
                <div className="rs-actions">
                  <input className="rs-field" style={{ width: 260 }} type="search" placeholder="Rechercher un lancement"
                    aria-label="Rechercher un lancement" value={query} onChange={e => setQuery(e.target.value)} />
                  {years.length > 1 && (
                    <select className="rs-field" aria-label="Année" value={year} onChange={e => setYear(e.target.value)}>
                      <option value="all">Toutes les années</option>
                      {years.map(y => <option key={y} value={y}>{y}</option>)}
                    </select>
                  )}
                </div>
              </div>
              <table className="rs-table">
                <thead>
                  <tr>
                    <th scope="col" className="rs-hide-m">Date</th><th scope="col">Lancement</th>
                    <th scope="col" className="r rs-hide-m">Durée</th><th scope="col" className="r">Pic</th>
                    <th scope="col" className="r rs-hide-m">Moyenne</th><th scope="col" className="r rs-hide-m">Streams</th>
                    <th scope="col" className="r">Vues</th><th scope="col" className="r rs-hide-m"><span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Lien</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((l, i) => (
                    <tr key={l.id} className={i === 0 && !query ? 'is-current' : ''}>
                      <td className="rs-hide-m">{shortDate(l.startedAt)}</td>
                      <th scope="row" className="strong">
                        <Link to={`/event/${l.id}/report`} style={{ color: 'inherit', textDecoration: 'none' }}>{l.name}</Link>
                        <span className="sub rs-show-m">{shortDate(l.startedAt)}, {duration(l.durationMin)}</span>
                      </th>
                      <td className="r rs-hide-m">{duration(l.durationMin)}</td>
                      <td className="r strong" title={l.imported ? 'Importé après coup : pic inconnu' : undefined}>
                        {l.imported ? <span className="rs-approx">inconnu</span> : num(l.peak)}
                      </td>
                      <td className="r rs-hide-m">{num(l.avg)}</td>
                      <td className="r rs-hide-m">{l.streamsStarted} sur {l.streamCount}</td>
                      <td className="r strong">{num(l.views)}</td>
                      <td className="r rs-hide-m"><Link to={`/event/${l.id}/report`}>Rapport</Link></td>
                    </tr>
                  ))}
                  {shown.length === 0 && <tr><td colSpan="8" className="rs-sub">Aucun lancement ne correspond.</td></tr>}
                </tbody>
              </table>
              <p className="rs-sub" style={{ margin: 0, fontSize: 13 }}>
                Pic et moyenne : mesurés pendant le direct, ils ne changent plus ; inconnus pour un lancement importé après coup. Vues, likes et commentaires : relus sur YouTube, chaque heure la première semaine puis moins souvent.
              </p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
