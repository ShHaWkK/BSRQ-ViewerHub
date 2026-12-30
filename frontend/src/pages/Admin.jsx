import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getEvents, createEvent, updateEvent, deleteEvent, generateMagicLink } from '../api.js';
import AppHeader from '../components/AppHeader.jsx';
import Modal from '../components/Modal.jsx';
import QuotaStatus from '../components/QuotaStatus.jsx';
import PastImport from '../components/PastImport.jsx';
import { num, shortDate } from '../lib/format.js';

const MIN_INTERVAL = 5; // le serveur refuse moins de 5 s
const MONTH_SEC = 30 * 24 * 60 * 60;

function status(ev) {
  if (ev.status === 'ended') return <span className="rs-sub">Terminé</span>;
  if (ev.is_paused) return <span className="rs-badge">Relevés en pause</span>;
  if (ev.startedAt) return <span className="rs-live">En direct</span>;
  return <span className="rs-sub">En attente</span>;
}

// En cours d'abord, puis du plus récent au plus ancien
function byRecency(a, b) {
  const rank = ev => (ev.status === 'ended' ? 1 : 0);
  const at = ev => new Date(ev.startedAt || ev.created_at || 0).getTime() || Infinity;
  return rank(a) - rank(b) || at(b) - at(a);
}

function checkInterval(value) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < MIN_INTERVAL) throw new Error(`L'intervalle doit être d'au moins ${MIN_INTERVAL} secondes.`);
  return n;
}

// Administration : création des évènements, liens d'accès, modification et suppression
export default function Admin() {
  const [events, setEvents] = useState(null);
  const [form, setForm] = useState({ name: '', interval: '10', discover: true });
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [linkMonths, setLinkMonths] = useState('2');
  const [edit, setEdit] = useState(null); // { ev, name, interval, error, saving }
  const [del, setDel] = useState(null); // { ev, error, saving }

  useEffect(() => {
    getEvents().then(setEvents).catch(e => { setEvents([]); setError(e.message || 'Impossible de charger les évènements.'); });
  }, []);

  const notify = (msg) => { setToast(msg); setTimeout(() => setToast(''), 3000); };

  const onCreate = async (e) => {
    e.preventDefault();
    setError('');
    setCreating(true);
    try {
      const ev = await createEvent({ name: form.name.trim(), pollIntervalSec: checkInterval(form.interval), discover: form.discover });
      setEvents(list => [ev, ...(list || [])]);
      setForm({ ...form, name: '' });
      // Page de l'évènement : les directs trouvés y arrivent en quelques secondes
      if (ev.discovering) navigate(`/admin/event/${ev.id}`, { state: { discovering: true } });
      else notify(`« ${ev.name} » créé. Ajoutez-lui ses streams.`);
    } catch (err) {
      setError(err.message || "Création impossible.");
    } finally {
      setCreating(false);
    }
  };

  const copyLink = async (ev, aud) => {
    try {
      const url = aud === 'client'
        ? await generateMagicLink(`/event/${ev.id}/stats`, Number(linkMonths) * MONTH_SEC, 'client')
        : await generateMagicLink(`/event/${ev.id}/dashboard`);
      await navigator.clipboard.writeText(url);
      notify(aud === 'client' ? `Lien client copié (valable ${linkMonths} mois).` : 'Lien admin copié.');
    } catch {
      notify('Impossible de créer le lien.');
    }
  };

  const onSaveEdit = async () => {
    setEdit(s => ({ ...s, saving: true, error: '' }));
    try {
      if (!edit.name.trim()) throw new Error('Le nom est requis.');
      const updated = await updateEvent(edit.ev.id, { name: edit.name.trim(), pollIntervalSec: checkInterval(edit.interval) });
      setEvents(list => list.map(x => (x.id === edit.ev.id ? { ...x, ...updated } : x)));
      setEdit(null);
      notify('Évènement modifié.');
    } catch (err) {
      setEdit(s => ({ ...s, saving: false, error: err.message || 'Modification impossible.' }));
    }
  };

  const onConfirmDelete = async () => {
    setDel(s => ({ ...s, saving: true, error: '' }));
    try {
      await deleteEvent(del.ev.id);
      setEvents(list => list.filter(x => x.id !== del.ev.id));
      setDel(null);
      notify('Évènement supprimé.');
    } catch (err) {
      setDel(s => ({ ...s, saving: false, error: err.message || 'Suppression impossible.' }));
    }
  };

  return (
    <div className="rs">
      <AppHeader admin />
      <main className="rs-main">
        <div className="rs-row">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <h1 className="rs-h1">Évènements</h1>
            <p className="rs-lead">Créez un évènement, ajoutez ses streams YouTube ou Twitch, puis partagez la régie au client.</p>
          </div>
        </div>

        <QuotaStatus />

        <section className="rs-section">
          <h2 className="rs-h2">Nouvel évènement</h2>
          <form className="rs-form" onSubmit={onCreate}>
            <label className="rs-label">Nom
              <input className="rs-field" value={form.name} required placeholder="Ex. Arianespace, vol VA273"
                onChange={e => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="rs-label">Relevé toutes les (secondes)
              <input className="rs-field" type="number" min={MIN_INTERVAL} value={form.interval}
                onChange={e => setForm({ ...form, interval: e.target.value })} />
            </label>
            <button type="submit" className="rs-btn rs-btn--brand" disabled={creating || !form.name.trim()}>
              {creating ? 'Création…' : "Créer l'évènement"}
            </button>
          </form>
          <label className="rs-sub" style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
            <input type="checkbox" checked={form.discover} onChange={e => setForm({ ...form, discover: e.target.checked })} />
            Chercher tout de suite les directs de cet évènement sur YouTube (101 unités de quota)
          </label>
          {error && <p className="rs-alert" style={{ margin: 0 }}>{error}</p>}
        </section>

        <section className="rs-section">
          <div className="rs-row" style={{ alignItems: 'center' }}>
            <h2 className="rs-h2">Tous les évènements{events ? ` (${events.length})` : ''}</h2>
            <label className="rs-label" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              Liens client valables
              <select className="rs-field" style={{ width: 'auto', height: 36 }} value={linkMonths} onChange={e => setLinkMonths(e.target.value)}>
                {['1', '2', '3', '6'].map(m => <option key={m} value={m}>{m} mois</option>)}
              </select>
            </label>
          </div>
          {events === null ? <p className="rs-empty">Chargement…</p>
            : events.length === 0 ? <p className="rs-empty">Aucun évènement. Créez le premier ci-dessus.</p> : (
              <table className="rs-table">
                <thead>
                  <tr>
                    <th scope="col">Évènement</th>
                    <th scope="col" className="rs-hide-m">État</th>
                    <th scope="col" className="r rs-hide-m">Streams</th>
                    <th scope="col" className="r rs-hide-m">Spectateurs</th>
                    <th scope="col" className="r">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {[...events].sort(byRecency).map(ev => (
                    <tr key={ev.id}>
                      <th scope="row">
                        <Link to={`/admin/event/${ev.id}`} style={{ fontWeight: 600 }}>{ev.name}</Link>
                        <span className="sub">
                          {ev.startedAt ? shortDate(ev.startedAt) : 'Pas encore démarré'}, relevé toutes les {ev.pollIntervalSec} s
                        </span>
                      </th>
                      <td className="rs-hide-m">{status(ev)}</td>
                      <td className="r rs-hide-m">{ev.streamCount ?? 0}</td>
                      <td className="r rs-hide-m strong">{ev.status === 'ended' ? num(ev.peak ?? 0) : num(ev.total ?? 0)}
                        <span className="sub">{ev.status === 'ended' ? 'pic' : 'maintenant'}</span></td>
                      <td>
                        <div className="rs-cell-actions">
                          <Link to={`/admin/event/${ev.id}`} className="rs-btn rs-btn--sm rs-btn--brand">Gérer</Link>
                          <button type="button" className="rs-btn rs-btn--sm" onClick={() => copyLink(ev, 'client')}>Lien client</button>
                          <button type="button" className="rs-btn rs-btn--sm" onClick={() => copyLink(ev, 'admin')}>Lien admin</button>
                          <button type="button" className="rs-btn rs-btn--sm"
                            onClick={() => setEdit({ ev, name: ev.name, interval: String(ev.pollIntervalSec), error: '', saving: false })}>Modifier</button>
                          <button type="button" className="rs-btn rs-btn--sm rs-btn--danger" onClick={() => setDel({ ev, error: '', saving: false })}>Supprimer</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </section>

        <PastImport onImported={(created) => notify(`${created.length} lancement${created.length > 1 ? 's' : ''} ajouté${created.length > 1 ? 's' : ''} à l'historique.`)} />
      </main>

      <Modal isOpen={!!edit} title="Modifier l'évènement" onClose={() => setEdit(null)} onConfirm={onSaveEdit}
        confirmText="Enregistrer" isSubmitting={edit?.saving}>
        {edit && (
          <>
            <label className="rs-label">Nom
              <input className="rs-field" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} />
            </label>
            <label className="rs-label">Relevé toutes les (secondes)
              <input className="rs-field" type="number" min={MIN_INTERVAL} value={edit.interval}
                onChange={e => setEdit({ ...edit, interval: e.target.value })} />
            </label>
            {Number(edit.interval) > 60 && <p className="rs-sub" style={{ margin: 0 }}>Au-delà d'une minute, la courbe sera moins précise.</p>}
            {edit.error && <p className="rs-alert" style={{ margin: 0 }}>{edit.error}</p>}
          </>
        )}
      </Modal>

      <Modal isOpen={!!del} title="Supprimer l'évènement" onClose={() => setDel(null)} onConfirm={onConfirmDelete}
        confirmText="Supprimer" danger isSubmitting={del?.saving}>
        {del && (
          <>
            <p style={{ margin: 0 }}>« {del.ev.name} » et tous ses relevés seront supprimés définitivement, historique compris.</p>
            {del.error && <p className="rs-alert" style={{ margin: 0 }}>{del.error}</p>}
          </>
        )}
      </Modal>

      {toast && <div className="rs-toast" role="status">{toast}</div>}
    </div>
  );
}
