import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Login from '../pages/Login.jsx';
import Admin from '../pages/Admin.jsx';
import Spinner from './Spinner.jsx';
import { safeRedirect } from '../lib/redirect.js';

// /admin : la page d'administration si la session admin est valide, sinon la connexion admin
export default function AdminGate() {
  const [adminOk, setAdminOk] = useState(null);
  const [params] = useSearchParams();

  useEffect(() => {
    let mounted = true;
    fetch('/api/auth/check?aud=admin', { credentials: 'include' })
      .then(res => { if (mounted) setAdminOk(res.ok); })
      .catch(() => { if (mounted) setAdminOk(false); });
    return () => { mounted = false; };
  }, []);

  if (adminOk === null) return <Spinner fullPage label="Vérification…" />;
  if (adminOk) return <Admin />;
  return <Login forceAud="admin" forceRedirect={safeRedirect(params.get('redirect'), '/admin')} />;
}
