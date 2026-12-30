import React, { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import AppHeader from '../components/AppHeader.jsx';
import useLiveEvent from '../hooks/useLiveEvent.js';
import { num, pct } from '../lib/format.js';

// Mur de streams : un stream en grand, les autres en vignettes. Un seul son à la fois.
export default function LiveViewer() {
  const { id } = useParams();
  const { event, state } = useLiveEvent(id);
  const [mainId, setMainId] = useState(null);

  const streams = useMemo(() => {
    const live = state.streams || {};
    return (event?.streams || [])
      .filter(s => !s.is_disabled)
      .map(s => ({ ...s, label: s.custom_title || s.label, current: live[s.id]?.current ?? 0, online: !!live[s.id]?.online }))
      .sort((a, b) => b.current - a.current);
  }, [event, state]);

  const main = streams.find(s => s.id === mainId) || streams.find(s => s.is_favorite) || streams[0];
  const others = streams.filter(s => s !== main);
  const embed = (s, muted) => (s.platform === 'twitch'
    // Twitch exige le domaine qui intègre le lecteur (parent)
    ? `https://player.twitch.tv/?channel=${encodeURIComponent(s.video_id)}&parent=${window.location.hostname}&autoplay=true&muted=${muted}`
    : `https://www.youtube.com/embed/${s.video_id}?autoplay=1&mute=${muted ? 1 : 0}&playsinline=1`);

  return (
    <div className="rs">
      <AppHeader />
      <main className="rs-main">
        <div className="rs-row">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <Link to={`/event/${id}/stats`} className="rs-crumb">Régie</Link>
            <h1 className="rs-h1">Streams</h1>
          </div>
          <div className="n" style={{ textAlign: 'right' }}>
            <div className="rs-sub">Spectateurs</div>
            <div style={{ fontSize: 40, fontWeight: 600, lineHeight: 1.1 }}>{num(state.total)}</div>
          </div>
        </div>

        {!main && <p className="rs-empty">Aucun stream pour cet évènement.</p>}

        {main && (
          <section style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)', gap: 24 }} className="rs-wall">
            <div className="rs-panel">
              <div className="rs-video">
                <iframe key={main.id} src={embed(main, false)} title={main.label} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen />
              </div>
              <div style={{ padding: '14px 16px', display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 17, display: 'flex', gap: 12, alignItems: 'center' }}>
                    {main.label}
                    {main.online && <span className="rs-live" style={{ fontSize: 13 }}>En direct</span>}
                  </div>
                  <div className="rs-sub n">{num(main.current)} spectateurs, {pct(main.current, state.total)} du total</div>
                </div>
                <span className="rs-sub">Son activé</span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {others.map(s => (
                <div key={s.id} className="rs-panel" style={{ display: 'grid', gridTemplateColumns: '128px 1fr', gap: 12, padding: 8, alignItems: 'center' }}>
                  <div className="rs-video">
                    <iframe src={embed(s, true)} title={s.label} allow="autoplay; encrypted-media" tabIndex={-1} />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                    <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</span>
                    {s.online
                      ? <span className="rs-live n" style={{ fontSize: 13, fontWeight: 500 }}>{num(s.current)} spect.</span>
                      : <span className="rs-sub">Hors ligne</span>}
                    <button type="button" className="rs-btn" style={{ height: 34, alignSelf: 'flex-start' }} onClick={() => setMainId(s.id)}>Écouter</button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
