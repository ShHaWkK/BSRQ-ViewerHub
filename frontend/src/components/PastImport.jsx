import React, { useEffect, useState } from 'react';
import { getDiscoverConfig, importPastLives, searchPastLives } from '../api.js';
import { num, shortDate, time } from '../lib/format.js';

const dayKey = (d) => (d ? new Date(d).toISOString().slice(0, 10) : 'sans-date');

// Directs d'un même jour = un même lancement, diffusé par plusieurs chaînes
function groupByDay(candidates) {
  const groups = new Map();
  for (const c of candidates) {
    const key = dayKey(c.startedAt);
    if (!groups.has(key)) groups.set(key, { key, date: c.startedAt, name: c.title, items: [] });
    groups.get(key).items.push(c);
  }
  return [...groups.values()].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
}

// Remplir l'historique avec des lancements passés trouvés sur YouTube
export default function PastImport({ onImported }) {
  const [config, setConfig] = useState(null);
  const [query, setQuery] = useState('');
  const [useAi, setUseAi] = useState(true);
  const [groups, setGroups] = useState(null); // [{ key, date, name, items, picked:Set }]
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { getDiscoverConfig().then(setConfig).catch(() => {}); }, []);

  const search = async (e) => {
    e?.preventDefault();
    if (!query.trim()) return;
    setBusy('search');
    setError('');
    try {
      const { config: cfg, result } = await searchPastLives({ query: query.trim(), useAi });
      setConfig(cfg);
      setInfo(`Recherche « ${result.query} »${result.ai ? ' choisie par Claude' : ''} : ${result.candidates.length} direct${result.candidates.length > 1 ? 's' : ''} terminé${result.candidates.length > 1 ? 's' : ''}.${result.note ? ` ${result.note}` : ''}`);
      setGroups(groupByDay(result.candidates).map(g => ({ ...g, picked: new Set(g.items.filter(c => !c.added).map(c => c.id)) })));
    } catch (err) {
      setError(err.message);
    } finally { setBusy(''); }
  };

  const toggle = (g, id) => setGroups(list => list.map(x => {
    if (x.key !== g.key) return x;
    const picked = new Set(x.picked);
    if (picked.has(id)) picked.delete(id); else picked.add(id);
    return { ...x, picked };
  }));

  const chosen = (groups || []).filter(g => g.picked.size);

  const doImport = async () => {
    setBusy('import');
    setError('');
    try {
      const { created } = await importPastLives(chosen.map(g => ({ name: g.name.trim(), videoIds: [...g.picked] })));
      setInfo(`${created.length} lancement${created.length > 1 ? 's' : ''} ajouté${created.length > 1 ? 's' : ''} à l'historique.`);
      setGroups(list => list.map(g => ({
        ...g, picked: new Set(), items: g.items.map(c => (g.picked.has(c.id) ? { ...c, added: true } : c)),
      })));
      onImported?.(created);
    } catch (err) {
      setError(err.message);
    } finally { setBusy(''); }
  };

  return (
    <section className="rs-section" aria-label="Remplir l'historique">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <h2 className="rs-h2">Remplir l'historique avec les lancements passés</h2>
        <p className="rs-sub" style={{ margin: 0 }}>
          Recherche des directs terminés sur YouTube. Les directs d'un même jour sont regroupés en un lancement ;
          vous pouvez le renommer et décocher ce qui n'en fait pas partie.
        </p>
      </div>
      <form className="rs-form" style={{ gridTemplateColumns: 'minmax(0, 2fr) auto auto' }} onSubmit={search}>
        <label className="rs-label">Recherche
          <input className="rs-field" value={query} placeholder="Ex. Ariane 6 lancement, Vega C VV27"
            onChange={e => setQuery(e.target.value)} />
        </label>
        {config?.ai ? (
          <label className="rs-label" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 44 }}>
            <input type="checkbox" checked={useAi} onChange={e => setUseAi(e.target.checked)} />
            Avec Claude
          </label>
        ) : <span />}
        <button type="submit" className="rs-btn rs-btn--brand" disabled={busy === 'search' || !query.trim() || config?.blocked}>
          {busy === 'search' ? 'Recherche…' : groups ? 'Refaire une recherche' : 'Rechercher'}
        </button>
      </form>
      <p className="rs-sub" style={{ margin: 0 }}>
        Une recherche coûte {config ? num(config.cost) : '101'} unités de quota YouTube{config ? ` (reste ${num(config.remaining)} aujourd'hui)` : ''}.
        Pour un direct passé, YouTube donne encore les vues, j'aime et commentaires, mais plus la courbe des spectateurs ni le pic :
        ils restent « inconnus » dans l'historique.
      </p>
      {error && <p className="rs-alert" style={{ margin: 0 }}>{error}</p>}
      {info && <p className="rs-sub" style={{ margin: 0 }}>{info}</p>}

      {groups && groups.length > 0 && (
        <>
          {groups.map(g => (
            <div key={g.key} className="rs-panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="rs-row" style={{ alignItems: 'end', gap: 12 }}>
                <label className="rs-label" style={{ flex: 1 }}>Lancement du {g.date ? shortDate(g.date) : '?'}
                  <input className="rs-field" value={g.name}
                    onChange={e => setGroups(list => list.map(x => (x.key === g.key ? { ...x, name: e.target.value } : x)))} />
                </label>
              </div>
              {g.items.map(c => (
                <label key={c.id} style={{ display: 'flex', gap: 12, alignItems: 'center', fontSize: 14 }}>
                  <input type="checkbox" disabled={c.added} checked={c.added || g.picked.has(c.id)} onChange={() => toggle(g, c.id)} />
                  <img src={c.thumbnail} alt="" width={80} height={45} style={{ objectFit: 'cover', flex: 'none', background: 'var(--rs-video)' }} />
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <a href={c.url} target="_blank" rel="noreferrer">{c.title}</a>
                    <span className="rs-sub" style={{ display: 'block' }}>
                      {c.channel}, {time(c.startedAt)}, {num(c.views)} vues{c.reason ? ` · ${c.reason}` : ''}
                    </span>
                  </span>
                  {c.added && <span className="rs-badge rs-badge--admin">Dans l'historique</span>}
                </label>
              ))}
            </div>
          ))}
          <div>
            <button type="button" className="rs-btn rs-btn--brand" disabled={!chosen.length || busy === 'import'} onClick={doImport}>
              {busy === 'import' ? 'Import…' : `Importer ${chosen.length} lancement${chosen.length > 1 ? 's' : ''}`}
            </button>
          </div>
        </>
      )}
      {groups && groups.length === 0 && <p className="rs-empty">Aucun direct terminé trouvé.</p>}
    </section>
  );
}
