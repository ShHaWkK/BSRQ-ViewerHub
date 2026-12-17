import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import logo from '../assets/road-to-stats.png';
import { safeRedirect } from '../lib/redirect.js';

// Connexion par mot de passe, côté client ou administrateur
export default function Login({ forceAud, forceRedirect }) {
  const [params] = useSearchParams();
  const [aud, setAud] = useState(((forceAud || params.get('aud') || 'client')).toLowerCase() === 'admin' ? 'admin' : 'client');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const fallback = aud === 'client' ? '/events' : '/admin';
  const target = safeRedirect(forceRedirect || params.get('redirect'), fallback);

  // Lien magique : le serveur pose le cookie puis redirige
  useEffect(() => {
    const token = params.get('token');
    if (token) {
      window.location.replace(`/api/auth/magic?token=${encodeURIComponent(token)}&redirect=${encodeURIComponent(target)}`);
    }
  }, [params, target]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, aud }),
        credentials: 'include',
      });
      if (res.status === 429) setError('Trop d\'essais. Réessayez dans quelques minutes.');
      else if (!res.ok) setError('Mot de passe incorrect.');
      else window.location.replace(target);
    } catch {
      setError('Serveur injoignable. Vérifiez votre connexion.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rs rs-login">
      <div className="rs-login__brand">
        <img src={logo} alt="Road to Stats et Arianespace" />
        <svg className="rs-login__curve" viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true"
          style={{ position: 'absolute', left: 0, right: 0, bottom: 210, width: '100%', height: '40%', opacity: 0.22 }}>
          <path d="M0,190 C120,185 160,170 220,120 C270,75 300,30 340,28 C400,25 450,80 600,95 L600,200 L0,200 Z" style={{ fill: 'var(--brand)' }} />
        </svg>
        <div style={{ position: 'relative' }}>
          <h1 style={{ margin: '0 0 8px', fontSize: 30, fontWeight: 600 }}>Suivi d'audience des directs</h1>
          <p className="rs-lead">Spectateurs en direct, rapports et historique des lancements, mis à jour depuis YouTube.</p>
        </div>
      </div>

      <div className="rs-login__form">
        <form className="rs-login__box" onSubmit={submit}>
          <h2 style={{ margin: 0, fontSize: 28, fontWeight: 600 }}>Connexion</h2>
          {!forceAud && (
            <div className="rs-tabs" role="tablist" aria-label="Type de compte">
              <button type="button" role="tab" aria-selected={aud === 'client'} onClick={() => setAud('client')}>Client</button>
              <button type="button" role="tab" aria-selected={aud === 'admin'} onClick={() => setAud('admin')}>Administrateur</button>
            </div>
          )}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: 14, color: 'var(--rs-text-2)' }}>Mot de passe</span>
            <span className="rs-input-row">
              <input type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)}
                autoComplete="current-password" autoFocus required />
              <button type="button" onClick={() => setShow(s => !s)} aria-pressed={show}>{show ? 'Masquer' : 'Afficher'}</button>
            </span>
          </label>
          {error && <p className="rs-alert" role="alert" style={{ margin: 0 }}>{error}</p>}
          <button type="submit" className="rs-btn rs-btn--brand rs-btn--block" style={{ height: 52, fontSize: 16 }} disabled={loading || !password}>
            {loading ? 'Connexion…' : 'Se connecter'}
          </button>
          <p className="rs-sub" style={{ margin: 0 }}>Mot de passe oublié : contactez votre interlocuteur BSRQ.</p>
        </form>
      </div>
    </div>
  );
}
