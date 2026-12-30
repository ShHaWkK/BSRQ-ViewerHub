import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getReport, refreshStats } from '../api.js';
import AppHeader from '../components/AppHeader.jsx';
import AreaChart from '../components/AreaChart.jsx';
import logo from '../assets/bsrq.png';
import { SERIES, duration, longDate, num, pct, relativeDay, signed, time } from '../lib/format.js';

function ReplayChart({ series }) {
  if (series.length < 2) return null;
  const max = Math.max(...series.map(p => p.views)) * 1.1;
  const last = series.at(-1).day || 1;
  const pts = series.map(p => `${((p.day / last) * 1000).toFixed(1)},${(200 - (p.views / max) * 188).toFixed(1)}`);
  const line = `M${pts.join(' L')}`;
  return (
    <div>
      <svg className="rs-chart" viewBox="0 0 1000 200" preserveAspectRatio="none" style={{ height: 110 }}
        role="img" aria-label={`Vues cumulées : ${num(series[0].views)} à la fin du direct, ${num(series.at(-1).views)} ${last} jours après`}>
        <path d={`${line} L1000,200 L0,200 Z`} style={{ fill: 'var(--brand)', opacity: 0.25 }} />
        <path d={line} fill="none" style={{ stroke: 'var(--brand)' }} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <path d="M0,199.5 H1000" stroke="var(--rs-axis)" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="rs-axis"><span style={{ left: 0 }}>Fin du direct</span><span style={{ right: 0 }}>+{last} jour{last > 1 ? 's' : ''}</span></div>
    </div>
  );
}

// Rapport d'un lancement : chiffres du direct (figés) et rediffusions (mises à jour)
export default function Report() {
  const { id } = useParams();
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let mounted = true;
    getReport(id).then(r => mounted && setReport(r)).catch(() => mounted && setError('Rapport introuvable.'));
    return () => { mounted = false; };
  }, [id]);

  const onRefresh = async () => {
    setRefreshing(true);
    try { setReport(await refreshStats(id)); } catch { setError('Mise à jour impossible pour le moment. Réessayez plus tard.'); }
    finally { setRefreshing(false); }
  };

  const onCopy = async () => {
    try { await navigator.clipboard.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* presse-papiers refusé */ }
  };

  if (!report) {
    return (
      <div className="rs"><AppHeader />
        <main className="rs-main">{error ? <p className="rs-alert">{error}</p> : <div className="rs-loading">Chargement…</div>}</main>
      </div>
    );
  }

  const { event: ev, streams, replay, curve } = report;
  const ended = ev.status === 'ended';
  const started = streams.filter(s => s.startedAt).length;
  // Stream principal : celui marqué favori, sinon celui qui a eu le plus de spectateurs
  const ordered = [...streams].sort((x, y) => (y.atEventPeak ?? y.peak) - (x.atEventPeak ?? x.peak));
  const main = streams.find(s => s.isMain) || ordered[0];
  const color = new Map(ordered.map((s, i) => [s.id, SERIES[i % SERIES.length]]));
  const atPeakTotal = streams.reduce((acc, s) => acc + (s.atEventPeak ?? 0), 0);

  return (
    <div className="rs">
      <AppHeader />
      <main className="rs-main">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="rs-print-logo"><img src={logo} alt="Road to Stats, BSRQ et Arianespace" /></div>
          <Link to="/history" className="rs-crumb">Historique des lancements</Link>
          <div className="rs-row">
            <div style={{ flex: '1 1 520px', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span className="rs-sub">{ended ? 'Rapport du direct, terminé' : <span className="rs-live">Direct en cours</span>}</span>
              <h1 className="rs-h1">{ev.name}</h1>
              <p className="rs-lead">
                {longDate(ev.startedAt)}, de {time(ev.startedAt)} à {ended ? time(ev.endedAt) : 'maintenant'}.
                {' '}{started} stream{started > 1 ? 's' : ''} suivi{started > 1 ? 's' : ''} sur {streams.length} prévu{streams.length > 1 ? 's' : ''}.
              </p>
            </div>
            <div className="rs-actions">
              <button type="button" className="rs-btn rs-btn--brand" onClick={() => window.print()}>Télécharger en PDF</button>
              <button type="button" className="rs-btn" onClick={onCopy}>{copied ? 'Lien copié' : 'Copier le lien'}</button>
            </div>
          </div>
        </div>

        {ev.imported && (
          <p className="rs-sub" style={{ margin: 0 }}>
            Lancement importé depuis YouTube après le direct : vues, j'aime et commentaires sont connus, mais pas le pic ni la courbe des spectateurs,
            que YouTube ne garde pas.
          </p>
        )}
        <section aria-label="Chiffres du direct" className="rs-kpis">
          <div className="rs-kpi"><span className="rs-kpi__label">Pic</span><span className="rs-kpi__value">{ev.imported ? 'inconnu' : num(ev.peak)}</span>
            <span className="rs-kpi__note">{ev.imported ? 'non mesuré' : `spectateurs à ${time(ev.peakAt)}`}</span></div>
          <div className="rs-kpi"><span className="rs-kpi__label">Moyenne</span><span className="rs-kpi__value">{num(ev.avg)}</span>
            <span className="rs-kpi__note">spectateurs sur {duration(ev.durationMin)}</span></div>
          <div className="rs-kpi"><span className="rs-kpi__label">Durée</span><span className="rs-kpi__value">{duration(ev.durationMin)}</span>
            <span className="rs-kpi__note">du premier au dernier stream</span></div>
          {ev.imported ? (
            <div className="rs-kpi"><span className="rs-kpi__label">Vues</span>
              <span className="rs-kpi__value">{num(streams.reduce((acc, s) => acc + (s.views ?? 0), 0))}</span>
              <span className="rs-kpi__note">sur {streams.length} vidéo{streams.length > 1 ? 's' : ''}</span></div>
          ) : (
            <div className="rs-kpi"><span className="rs-kpi__label">{main?.isMain ? 'Stream principal au pic' : 'Premier stream au pic'}</span>
              <span className="rs-kpi__value">{pct(main?.atEventPeak ?? 0, atPeakTotal)}</span>
              <span className="rs-kpi__note">{main?.label}</span></div>
          )}
        </section>

        {!ev.imported && (
          <section className="rs-section">
            <h2 className="rs-h2" style={{ marginBottom: 20 }}>Spectateurs pendant le direct</h2>
            <AreaChart points={curve} height={260} markers={ev.peakAt ? [{ ts: ev.peakAt, label: 'Pic' }] : []} />
          </section>
        )}

        {ended && (
          <section aria-labelledby="rd" className="rs-section" style={{ borderTop: '1px solid var(--rs-line-3)', paddingTop: 22, gap: 18 }}>
            <div className="rs-row">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <h2 id="rd" className="rs-h2">Après le direct, rediffusions</h2>
                <span className="rs-sub n">Mis à jour {relativeDay(ev.statsRefreshedAt)}, depuis YouTube</span>
              </div>
              <button type="button" className="rs-btn" onClick={onRefresh} disabled={refreshing}>{refreshing ? 'Mise à jour…' : 'Mettre à jour'}</button>
            </div>
            {error && <p className="rs-alert" style={{ margin: 0 }}>{error}</p>}
            <div className="rs-grid-replay">
              <div className="n" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span className="rs-sub">Vues, tous streams</span>
                  <span style={{ fontSize: 44, fontWeight: 600, lineHeight: 1.1 }}>{num(replay.views)}</span>
                  <span style={{ fontSize: 14, color: 'var(--rs-text-2)' }}>{replay.growth != null ? `${signed(replay.growth)} depuis la fin du direct` : 'Vues à la fin du direct non relevées'}</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', borderTop: '1px solid var(--rs-line)', paddingTop: 12 }}>
                  <div style={{ display: 'flex', flexDirection: 'column' }}><span className="rs-sub">Likes</span><span style={{ fontSize: 26, fontWeight: 600 }}>{num(replay.likes)}</span></div>
                  <div style={{ display: 'flex', flexDirection: 'column', paddingLeft: 16, borderLeft: '1px solid var(--rs-line)' }}><span className="rs-sub">Commentaires</span><span style={{ fontSize: 26, fontWeight: 600 }}>{num(replay.comments)}</span></div>
                </div>
                <ReplayChart series={replay.series} />
              </div>
              <table className="rs-table">
                <thead>
                  <tr>
                    <th scope="col">Stream</th><th scope="col" className="r rs-hide-m">Vues à la fin</th>
                    <th scope="col" className="r">Vues</th><th scope="col" className="r">Évolution</th>
                    <th scope="col" className="r rs-hide-m">Likes</th><th scope="col" className="r rs-hide-m">Comm.</th>
                  </tr>
                </thead>
                <tbody>
                  {ordered.map(s => (
                    <tr key={s.id}>
                      <th scope="row" style={{ fontWeight: 600 }}>
                        <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                          <span className="rs-swatch" style={{ background: color.get(s.id) }} />{s.label}
                        </span>
                      </th>
                      <td className="r rs-hide-m" style={{ color: 'var(--rs-muted)' }}>{s.viewsAtEnd != null ? num(s.viewsAtEnd) : '–'}</td>
                      <td className="r strong">{num(s.views)}</td>
                      <td className="r">{s.views != null && s.viewsAtEnd != null ? signed(s.views - s.viewsAtEnd) : '–'}</td>
                      <td className="r rs-hide-m">{s.likes == null ? 'masqués' : num(s.likes)}</td>
                      <td className="r rs-hide-m">{s.comments == null ? 'fermés' : num(s.comments)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {!ev.imported && (<section className="rs-section">
          <h2 className="rs-h2">Streams au pic{ev.peakAt ? ` de ${time(ev.peakAt)}` : ''}</h2>
          <table className="rs-table">
            <thead><tr><th scope="col">Stream</th><th scope="col" className="r">Spectateurs</th><th scope="col" className="r">Part</th><th scope="col" className="r rs-hide-m">Son pic</th></tr></thead>
            <tbody>
              {ordered.map(s => (
                <tr key={s.id}>
                  <th scope="row" className="strong">{s.label}{s.channel && s.channel !== s.label && <span className="sub">{s.channel}</span>}</th>
                  <td className="r">{s.startedAt ? num(s.atEventPeak) : <span className="rs-alert">Pas démarré</span>}</td>
                  <td className="r">{s.startedAt ? pct(s.atEventPeak ?? 0, atPeakTotal) : '–'}</td>
                  <td className="r rs-hide-m">{num(s.peak)}</td>
                </tr>
              ))}
              <tr><th scope="row" className="strong">Total</th><td className="r strong">{num(atPeakTotal)}</td><td className="r">100 %</td><td className="rs-hide-m" /></tr>
            </tbody>
          </table>
        </section>)}

        <p className="rs-sub" style={{ margin: 0, fontSize: 12, borderTop: '1px solid var(--rs-line)', paddingTop: 16 }}>
          Audience simultanée mesurée sur YouTube pendant le direct. Vues, likes et commentaires : compteurs publics de YouTube, relus après le direct.
        </p>
      </main>
    </div>
  );
}
