import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import Spinner from './Spinner.jsx';

export default function ProtectedRoute({ children, aud = 'admin' }) {
  const [state, setState] = useState('pending');
  const location = useLocation();
  const [redirectUrl, setRedirectUrl] = useState('');

  useEffect(() => {
    let mounted = true;
    // Un admin a aussi accès aux pages client
    const auds = aud === 'client' ? ['client', 'admin'] : [aud];
    const attempt = async () => {
      // Nouvel essai seulement si le serveur ne répond pas ; un refus (401) est définitif
      for (const wait of [0, 350, 1000]) {
        if (wait) await new Promise(r => setTimeout(r, wait));
        try {
          for (const a of auds) {
            const res = await fetch(`/api/auth/check?aud=${encodeURIComponent(a)}`, { credentials: 'include' });
            if (!mounted) return;
            if (res.ok) { setState('ok'); return; }
          }
          break;
        } catch { /* serveur injoignable : on réessaie */ }
        if (!mounted) return;
      }
      if (mounted) setState('nope');
    };
    attempt();
    return () => { mounted = false; };
  }, [aud]);

  useEffect(() => {
    if (state !== 'nope') return;
    const redirect = `${location.pathname}${location.search || ''}`;
    const loginUrl = aud === 'admin'
      ? `/admin?redirect=${encodeURIComponent(redirect)}`
      : `/login?aud=${encodeURIComponent(aud)}&redirect=${encodeURIComponent(redirect)}`;
    setRedirectUrl(loginUrl);
    try { window.location.replace(loginUrl); } catch { window.location.href = loginUrl; }
  }, [state, aud, location.pathname, location.search]);

  if (state === 'pending') return <Spinner fullPage label="Vérification…" />;
  if (state === 'nope') return <Spinner fullPage label="Redirection…" />;
  return children;
}
