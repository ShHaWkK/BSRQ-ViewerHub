import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  getEvent, addStream, removeStream, pauseEvent, startEvent, endEvent, reopenEvent,
  reactivateStream, updateStream, pauseStream, startStream, toggleStreamFavorite, getYoutubeTitle,
} from '../api.js';
import AppHeader from '../components/AppHeader.jsx';
import Modal from '../components/Modal.jsx';
import DiscoverPanel from '../components/DiscoverPanel.jsx';
import { num, time, longDate } from '../lib/format.js';

const REFRESH_MS = 10000;
const EMPTY_FORM = { urlOrId: '', label: '', customTitle: '' };

function streamState(s, live, ended) {
  if (s.is_disabled) return <span className="rs-alert">Désactivé ({s.failure_count || 0}/3 échecs)</span>;
  if (s.is_paused) return <span className="rs-badge">En pause</span>;
  if (ended) return <span className="rs-sub">Terminé</span>;
  if (live?.online) return <span className="rs-live">En direct</span>;
  if (live?.ended) return <span className="rs-sub">Terminé</span>;
  return <span className="rs-sub">Pas démarré</span>;
}

// Gestion d'un évènement : streams suivis, relevés, clôture du direct
export default function EventDetail() {
  const { id } = useParams();
  const location = useLocation();
  const [event, setEvent] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [edit, setEdit] = useState(null); // { s, label, customTitle, error, saving }
  const [del, setDel] = useState(null); // stream à supprimer
  const [confirmEnd, setConfirmEnd] = useState(false);
  const autoLabel = useRef('');

  const refresh = useCallback(async () => {
    try { setEvent(await getEvent(id)); } catch { setError('Évènement introuvable.'); }
  }, [id]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(t);
  }, [refresh]);

  // Titre YouTube ou nom de la chaîne Twitch proposé comme nom du stream, tant que l'utilisateur n'a pas écrit le sien
  useEffect(() => {
    const raw = form.urlOrId.trim();
    if (!raw) return undefined;
    const timer = setTimeout(async () => {
      try {
        const { title } = await getYoutubeTitle(encodeURIComponent(raw));
        if (title) {
          setForm(f => (f.label && f.label !== autoLabel.current ? f : { ...f, label: title }));
          autoLabel.current = title;
        }
      } catch { /* titre indisponible : l'utilisateur saisit le nom */ }
    }, 600);
    return () => clearTimeout(timer);
  }, [form.urlOrId]);

  // Exécute une action, affiche l'erreur éventuelle, puis recharge l'évènement
  const run = async (key, fn) => {
    setBusy(key);
    setError('');
    try { await fn(); await refresh(); } catch (e) { setError(e.message || 'Action impossible.'); }
    finally { setBusy(''); }
  };

  const onAdd = async (e) => {
    e.preventDefault();
    setFormError('');
    setBusy('add');
    try {
      await addStream(id, { urlOrId: form.urlOrId.trim(), label: form.label.trim(), customTitle: form.customTitle.trim() || undefined });
      setForm(EMPTY_FORM);
      autoLabel.current = '';
      await refresh();
    } catch (err) {
      setFormError(err.message || "Ajout impossible : vérifiez l'URL ou l'identifiant de la vidéo.");
    } finally {
      setBusy('');
    }
  };

  const onSaveEdit = async () => {
    setEdit(s => ({ ...s, saving: true, error: '' }));
    try {
      if (!edit.label.trim()) throw new Error('Le nom est requis.');
      await updateStream(id, edit.s.id, { label: edit.label.trim(), customTitle: edit.customTitle.trim() || null });
      setEdit(null);
      await refresh();
    } catch (err) {
      setEdit(s => ({ ...s, saving: false, error: err.message || 'Modification impossible.' }));
    }
  };

  if (error && !event) {
    return <div className="rs"><AppHeader admin /><main className="rs-main"><p className="rs-alert">{error}</p></main></div>;
  }
  if (!event) {
    return <div className="rs"><AppHeader admin /><main className="rs-main"><p className="rs-empty">Chargement…</p></main></div>;
  }

  const ended = event.status === 'ended';
  const live = event.state?.streams || {};
  const streams = [...(event.streams || [])].sort((a, b) => Number(b.is_favorite) - Number(a.is_favorite));

  return (
    <div className="rs">
      <AppHeader admin />
      <main className="rs-main">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Link to="/admin" className="rs-crumb">Évènements</Link>
          <div className="rs-row">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {ended ? <span className="rs-sub">Direct terminé</span>
                : event.is_paused ? <span className="rs-badge" style={{ alignSelf: 'flex-start' }}>Relevés en pause</span>
                  : event.startedAt ? <span className="rs-live">En direct</span> : <span className="rs-sub">En attente du direct</span>}
              <h1 className="rs-h1">{event.name}</h1>
              <p className="rs-lead">
                {event.startedAt ? `${longDate(event.startedAt)}, depuis ${time(event.startedAt)}` : 'Pas encore démarré'}
                {ended && event.endedAt ? ` jusqu'à ${time(event.endedAt)}` : ''}. Relevé toutes les {event.pollIntervalSec} s.
              </p>
            </div>
            <div className="rs-actions">
              <Link to={`/event/${id}/dashboard`} className="rs-btn rs-btn--brand">Ouvrir la régie</Link>
              <Link to={`/event/${id}/live`} className="rs-btn">Streams</Link>
              {(ended || event.startedAt) && <Link to={`/event/${id}/report`} className="rs-btn">Rapport</Link>}
            </div>
          </div>
        </div>

        <section className="rs-kpis" aria-label="Résumé">
          <div className="rs-kpi"><span className="rs-kpi__label">{ended ? 'Pic' : 'Spectateurs maintenant'}</span>
            <span className="rs-kpi__value">{num(ended ? event.peak ?? 0 : event.total ?? 0)}</span>
            <span className="rs-kpi__note">{ended && event.peakAt ? `à ${time(event.peakAt)}` : 'tous streams'}</span></div>
          <div className="rs-kpi"><span className="rs-kpi__label">Streams suivis</span>
            <span className="rs-kpi__value">{streams.length}</span>
            <span className="rs-kpi__note">{ended ? 'détail dans le rapport' : `${Object.values(live).filter(s => s.online).length} en direct`}</span></div>
          <div className="rs-kpi"><span className="rs-kpi__label">Relevés</span>
            <span className="rs-kpi__value" style={{ fontSize: 24, paddingTop: 10 }}>{event.is_paused ? 'En pause' : ended ? 'Arrêtés' : 'Actifs'}</span>
            <div style={{ paddingTop: 6 }}>
              {!ended && (
                <button type="button" className="rs-btn rs-btn--sm" disabled={busy === 'pause'}
                  onClick={() => run('pause', () => (event.is_paused ? startEvent(id) : pauseEvent(id)))}>
                  {event.is_paused ? 'Reprendre' : 'Mettre en pause'}
                </button>
              )}
            </div></div>
          <div className="rs-kpi"><span className="rs-kpi__label">Direct</span>
            <span className="rs-kpi__value" style={{ fontSize: 24, paddingTop: 10 }}>{ended ? 'Clos' : 'Ouvert'}</span>
            <div style={{ paddingTop: 6 }}>
              <button type="button" className="rs-btn rs-btn--sm" disabled={busy === 'end'}
                onClick={() => (ended ? run('end', () => reopenEvent(id)) : setConfirmEnd(true))}>
                {ended ? 'Rouvrir le direct' : 'Clore le direct'}
              </button>
            </div></div>
        </section>

        {event.quotaPausedUntil && <p className="rs-alert" style={{ margin: 0 }}>Quota YouTube atteint : relevés suspendus jusqu'à {time(event.quotaPausedUntil)}.</p>}
        {error && <p className="rs-alert" style={{ margin: 0 }}>{error}</p>}

        <section className="rs-section">
          <h2 className="rs-h2">Ajouter un stream</h2>
          <form className="rs-form rs-form--3" onSubmit={onAdd}>
            <label className="rs-label">Lien YouTube ou Twitch
              <input className="rs-field" value={form.urlOrId} required placeholder="youtube.com/watch?v=… ou twitch.tv/chaîne"
                onChange={e => setForm({ ...form, urlOrId: e.target.value })} />
            </label>
            <label className="rs-label">Nom affiché
              <input className="rs-field" value={form.label} required placeholder="Ex. Arianespace FR"
                onChange={e => setForm({ ...form, label: e.target.value })} />
            </label>
            <label className="rs-label">Titre personnalisé (facultatif)
              <input className="rs-field" value={form.customTitle} onChange={e => setForm({ ...form, customTitle: e.target.value })} />
            </label>
            <button type="submit" className="rs-btn rs-btn--brand" disabled={busy === 'add' || !form.urlOrId.trim() || !form.label.trim()}>
              {busy === 'add' ? 'Ajout…' : 'Ajouter'}
            </button>
          </form>
          {formError && <p className="rs-alert" style={{ margin: 0 }}>{formError}</p>}
        </section>

        {!ended && <DiscoverPanel eventId={id} discovering={!!location.state?.discovering} onAdded={refresh} />}

        <section className="rs-section">
          <h2 className="rs-h2">Streams suivis</h2>
          {streams.length === 0 ? <p className="rs-empty">Aucun stream. Ajoutez le premier ci-dessus.</p> : (
            <table className="rs-table">
              <thead>
                <tr>
                  <th scope="col">Stream</th>
                  <th scope="col" className="rs-hide-m">État</th>
                  <th scope="col" className="r rs-hide-m">Spectateurs</th>
                  <th scope="col" className="r">Actions</th>
                </tr>
              </thead>
              <tbody>
                {streams.map(s => (
                  <tr key={s.id} className={s.is_favorite ? 'is-current' : ''}>
                    <th scope="row">
                      <span style={{ fontWeight: 600 }}>{s.custom_title || s.label}</span>
                      {s.is_favorite && <span className="rs-badge rs-badge--admin" style={{ marginLeft: 10 }}>Principal</span>}
                      <span className="sub">
                        {s.custom_title ? `${s.label}, ` : ''}
                        {s.platform === 'twitch'
                          ? <>Twitch, <a href={`https://www.twitch.tv/${s.video_id}`} target="_blank" rel="noreferrer">{s.video_id}</a></>
                          : <a href={`https://www.youtube.com/watch?v=${s.video_id}`} target="_blank" rel="noreferrer">{s.video_id}</a>}
                      </span>
                    </th>
                    <td className="rs-hide-m rs-nowrap">{streamState(s, live[s.id], ended)}</td>
                    <td className="r rs-hide-m strong">{ended ? '–' : num(live[s.id]?.current ?? 0)}</td>
                    <td>
                      <div className="rs-cell-actions">
                        {!s.is_favorite && (
                          <button type="button" className="rs-btn rs-btn--sm" title="Stream affiché en grand sur la page Streams"
                            onClick={() => run(`fav-${s.id}`, async () => {
                              // Un seul stream principal à la fois
                              for (const o of streams.filter(x => x.is_favorite)) await toggleStreamFavorite(id, o.id, false);
                              await toggleStreamFavorite(id, s.id, true);
                            })}>Mettre en principal</button>
                        )}
                        {s.is_disabled
                          ? <button type="button" className="rs-btn rs-btn--sm" onClick={() => run(`re-${s.id}`, () => reactivateStream(id, s.id))}>Réactiver</button>
                          : <button type="button" className="rs-btn rs-btn--sm"
                            onClick={() => run(`p-${s.id}`, () => (s.is_paused ? startStream(id, s.id) : pauseStream(id, s.id)))}>
                            {s.is_paused ? 'Reprendre' : 'Pause'}
                          </button>}
                        <button type="button" className="rs-btn rs-btn--sm"
                          onClick={() => setEdit({ s, label: s.label || '', customTitle: s.custom_title || '', error: '', saving: false })}>Modifier</button>
                        <button type="button" className="rs-btn rs-btn--sm rs-btn--danger" onClick={() => setDel(s)}>Retirer</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="rs-sub" style={{ margin: 0 }}>Un stream YouTube est désactivé après 3 relevés sans réponse de YouTube pour cette vidéo. Une panne réseau ou un quota atteint ne le désactive pas. Une chaîne Twitch hors ligne reste suivie : elle compte dès qu'elle passe en direct.</p>
        </section>
      </main>

      <Modal isOpen={!!edit} title="Modifier le stream" onClose={() => setEdit(null)} onConfirm={onSaveEdit}
        confirmText="Enregistrer" isSubmitting={edit?.saving}>
        {edit && (
          <>
            <label className="rs-label">Nom affiché
              <input className="rs-field" value={edit.label} onChange={e => setEdit({ ...edit, label: e.target.value })} />
            </label>
            <label className="rs-label">Titre personnalisé (facultatif)
              <input className="rs-field" value={edit.customTitle} onChange={e => setEdit({ ...edit, customTitle: e.target.value })} />
            </label>
            {edit.error && <p className="rs-alert" style={{ margin: 0 }}>{edit.error}</p>}
          </>
        )}
      </Modal>

      <Modal isOpen={!!del} title="Retirer le stream" onClose={() => setDel(null)} danger confirmText="Retirer"
        onConfirm={async () => { const s = del; setDel(null); await run(`del-${s.id}`, () => removeStream(id, s.id)); }}>
        {del && <p style={{ margin: 0 }}>« {del.label} » ne sera plus suivi et ses relevés seront supprimés.</p>}
      </Modal>

      <Modal isOpen={confirmEnd} title="Clore le direct" onClose={() => setConfirmEnd(false)} confirmText="Clore le direct"
        onConfirm={async () => { setConfirmEnd(false); await run('end', () => endEvent(id)); }}>
        <p style={{ margin: 0 }}>Les relevés s'arrêtent, le pic et la moyenne sont figés. Les vues des rediffusions continueront d'être mises à jour. Vous pourrez rouvrir le direct en cas d'erreur.</p>
      </Modal>
    </div>
  );
}
