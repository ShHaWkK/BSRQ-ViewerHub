import React, { useCallback, useEffect, useState } from 'react';
import { addStream, getDiscovery, runDiscovery } from '../api.js';
import { num, time, shortDate } from '../lib/format.js';

const STATUS = {
  live: <span className="rs-live">En direct</span>,
  upcoming: <span className="rs-badge">Programmé</span>,
  ended: <span className="rs-sub">Terminé</span>,
  video: <span className="rs-sub">Vidéo</span>,
};

function when(c) {
  if (c.status === 'upcoming' && c.scheduledAt) return `prévu le ${shortDate(c.scheduledAt)} à ${time(c.scheduledAt)}`;
  if (c.startedAt) return `depuis ${time(c.startedAt)}`;
  return '';
}

// Directs trouvés sur YouTube et Twitch à partir du nom de l'évènement, ajoutables en un clic.
// discovering : la recherche a été lancée à la création, le résultat arrive dans quelques secondes.
export default function DiscoverPanel({ eventId, discovering = false, onAdded }) {
  const [data, setData] = useState(null); // { config, result }
  const [hint, setHint] = useState('');
  const [useAi, setUseAi] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(discovering);

  const load = useCallback(async () => {
    try {
      const d = await getDiscovery(eventId);
      setData(d);
      return d;
    } catch (e) {
      setError(e.message);
      return null;
    }
  }, [eventId]);

  useEffect(() => { load(); }, [load]);
  // Le résultat de la recherche lancée à la création est arrivé : fin de l'attente
  useEffect(() => { if (data?.result) setWaiting(false); }, [data]);

  // Recherche lancée à la création : on relit jusqu'à ce qu'elle arrive (30 s au plus)
  useEffect(() => {
    if (!waiting) return undefined;
    let tries = 0;
    const t = setInterval(async () => {
      tries += 1;
      const d = await load();
      if (d?.result || tries >= 10) { setWaiting(false); clearInterval(t); }
    }, 3000);
    return () => clearInterval(t);
  }, [waiting, load]);

  const search = async () => {
    setBusy('search');
    setError('');
    try { setData(await runDiscovery(eventId, { hint: hint.trim(), useAi })); } catch (e) { setError(e.message); }
    finally { setBusy(''); }
  };

  const add = async (c) => {
    setBusy(c.key);
    setError('');
    try {
      await addStream(eventId, { urlOrId: c.url, label: c.channel || c.title });
      setData(d => ({ ...d, result: { ...d.result, candidates: d.result.candidates.map(x => (x.key === c.key ? { ...x, added: true } : x)) } }));
      onAdded?.();
    } catch (e) {
      setError(e.message || 'Ajout impossible.');
    } finally { setBusy(''); }
  };

  const config = data?.config;
  const result = data?.result;
  const candidates = result?.candidates || [];
  const toAdd = candidates.filter(c => !c.added && (c.status === 'live' || c.status === 'upcoming'));

  return (
    <section className="rs-section" aria-label="Découvrir les directs">
      <div className="rs-row" style={{ alignItems: 'end' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <h2 className="rs-h2">Découvrir les directs</h2>
          <p className="rs-sub" style={{ margin: 0 }}>
            Road to Stats cherche sur YouTube{config?.twitch ? ' et Twitch' : ''} les directs qui portent le nom de l'évènement.
          </p>
        </div>
      </div>

      <div className="rs-form" style={{ gridTemplateColumns: 'minmax(0, 2fr) auto auto' }}>
        <label className="rs-label">Précision (facultatif)
          <input className="rs-field" value={hint} placeholder="Ex. VA273, Kourou, Ariane 6"
            onChange={e => setHint(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') search(); }} />
        </label>
        {config?.ai ? (
          <label className="rs-label" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 44 }}>
            <input type="checkbox" checked={useAi} onChange={e => setUseAi(e.target.checked)} />
            Avec Claude
          </label>
        ) : <span />}
        <button type="button" className="rs-btn rs-btn--brand" onClick={search}
          disabled={busy === 'search' || waiting || config?.blocked}>
          {busy === 'search' || waiting ? 'Recherche…' : result ? 'Refaire une recherche' : 'Rechercher les directs'}
        </button>
      </div>

      <p className="rs-sub" style={{ margin: 0 }}>
        Une recherche coûte {config ? num(config.cost) : '101'} unités de quota YouTube
        {config ? ` (reste ${num(config.remaining)} aujourd'hui)` : ''}, Twitch est gratuit. Le résultat est gardé : le relire ne coûte rien.
        {config?.ai
          ? ' Avec Claude, les mots-clés sont choisis à partir du nom et de la recherche précédente, puis les résultats sont classés par pertinence.'
          : ' Recherche avec Claude : définir ANTHROPIC_API_KEY sur le serveur.'}
        {config?.blocked && <span className="rs-alert"> Quota insuffisant aujourd'hui pour une recherche.</span>}
      </p>

      {error && <p className="rs-alert" style={{ margin: 0 }}>{error}</p>}

      {result && (
        <>
          <p className="rs-sub" style={{ margin: 0 }}>
            Recherche « {result.query} »{result.ai ? ' choisie par Claude' : ''}, le {shortDate(result.at)} à {time(result.at)} :
            {' '}{candidates.length} résultat{candidates.length > 1 ? 's' : ''}
            {result.hidden ? `, ${result.hidden} hors sujet masqué${result.hidden > 1 ? 's' : ''}` : ''}.
            {result.note && <> {result.note}</>}
          </p>
          {candidates.length === 0 ? <p className="rs-empty">Aucun direct trouvé. Ajoutez une précision puis refaites la recherche.</p> : (
            <table className="rs-table">
              <thead>
                <tr>
                  <th scope="col">Direct</th>
                  <th scope="col" className="rs-hide-m">État</th>
                  <th scope="col" className="r rs-hide-m">Spectateurs</th>
                  <th scope="col" className="r rs-hide-m">Pertinence</th>
                  <th scope="col" className="r">
                    {toAdd.length > 1 && (
                      <button type="button" className="rs-btn rs-btn--sm" disabled={!!busy}
                        onClick={async () => { for (const c of toAdd) await add(c); }}>Tout ajouter ({toAdd.length})</button>
                    )}
                  </th>
                </tr>
              </thead>
              <tbody>
                {candidates.map(c => (
                  <tr key={c.key}>
                    <th scope="row">
                      <div style={{ display: 'flex', gap: 12, alignItems: 'center', minWidth: 0 }}>
                        {c.thumbnail
                          ? <img src={c.thumbnail} alt="" width={96} height={54} style={{ objectFit: 'cover', flex: 'none', background: 'var(--rs-video)' }} />
                          : <span className="rs-badge" style={{ width: 96, textAlign: 'center', flex: 'none' }}>Twitch</span>}
                        <div style={{ minWidth: 0 }}>
                          <a href={c.url} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }}>{c.title}</a>
                          <span className="sub">
                            {c.channel}{c.platform === 'twitch' ? ' sur Twitch' : ''}{when(c) ? `, ${when(c)}` : ''}
                            {c.reason && <> · {c.reason}</>}
                          </span>
                        </div>
                      </div>
                    </th>
                    <td className="rs-hide-m rs-nowrap">{STATUS[c.status] || STATUS.video}</td>
                    <td className="r rs-hide-m strong">{c.viewers != null ? num(c.viewers) : '–'}</td>
                    <td className="r rs-hide-m">{num(c.relevance)}</td>
                    <td className="r">
                      {c.added
                        ? <span className="rs-badge rs-badge--admin">Suivi</span>
                        : <button type="button" className="rs-btn rs-btn--sm" disabled={!!busy} onClick={() => add(c)}>
                          {busy === c.key ? 'Ajout…' : 'Ajouter'}
                        </button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {!result && waiting && <p className="rs-sub" style={{ margin: 0 }}>Recherche des directs en cours…</p>}
    </section>
  );
}
