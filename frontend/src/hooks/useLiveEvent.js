import { useEffect, useRef, useState } from 'react';
import { getEvent } from '../api.js';

const API = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');
const MAX_POINTS = 5000;

// Suivi en direct d'un évènement : SSE, reconnexion progressive, relevé de secours si SSE coupé.
// Renvoie l'évènement, l'état courant, la courbe du total et l'état de la connexion.
export default function useLiveEvent(id) {
  const [event, setEvent] = useState(null);
  const [state, setState] = useState({ total: 0, streams: {} });
  const [history, setHistory] = useState([]);
  const [connection, setConnection] = useState('connecting'); // connecting | live | reconnecting | ended
  const [error, setError] = useState('');
  const pending = useRef([]);

  useEffect(() => {
    let cancelled = false;
    let es = null;
    let retry = 0;
    let retryTimer = null;
    let flushTimer = null;
    let pollTimer = null;

    getEvent(id)
      .then(ev => { if (!cancelled) { setEvent(ev); setState(ev.state || { total: 0, streams: {} }); } })
      .catch(() => { if (!cancelled) setError('Évènement introuvable'); });

    // Regroupe les points reçus pour ne redessiner qu'une fois toutes les 300 ms
    const flush = () => {
      flushTimer = null;
      const pts = pending.current;
      pending.current = [];
      if (pts.length) setHistory(h => [...h, ...pts].slice(-MAX_POINTS));
    };

    const stopPoll = () => { clearInterval(pollTimer); pollTimer = null; };
    // Secours : relevé toutes les 10 s tant que le SSE est coupé
    const startPoll = () => {
      if (pollTimer) return;
      pollTimer = setInterval(async () => {
        if (document.hidden) return;
        try {
          const ev = await getEvent(id);
          if (cancelled) return;
          setEvent(ev);
          setState(ev.state);
          pending.current.push({ ts: new Date().toISOString(), total: ev.state.total });
          flush();
        } catch { /* réessai au prochain tour */ }
      }, 10_000);
    };

    const connect = () => {
      if (cancelled) return;
      es = new EventSource(`${API}/events/${id}/stream`, { withCredentials: true });
      es.onopen = () => { retry = 0; stopPoll(); setConnection(c => (c === 'ended' ? c : 'live')); };
      es.onmessage = (msg) => {
        let data;
        try { data = JSON.parse(msg.data); } catch { return; }
        if (data.type === 'init') {
          setHistory((data.data.history || []).map(r => ({ ts: r.ts, total: Number(r.total) })));
          setState(data.data.state);
          if (data.data.event) setEvent(prev => ({ ...prev, ...data.data.event }));
        } else if (data.type === 'tick') {
          setState({ total: data.data.total, streams: Object.fromEntries(data.data.streams.map(s => [s.id, s])) });
          pending.current.push({ ts: data.data.ts, total: data.data.total });
          if (!flushTimer) flushTimer = setTimeout(flush, 300);
        } else if (data.type === 'status') {
          setEvent(prev => ({ ...prev, ...data.data }));
        } else if (data.type === 'ended') {
          setEvent(prev => ({ ...prev, ...data.data }));
          setConnection('ended');
          es.close();
        }
      };
      es.onerror = () => {
        es.close();
        if (cancelled) return;
        setConnection(c => (c === 'ended' ? c : 'reconnecting'));
        startPoll();
        // 1 s, 2 s, 4 s… jusqu'à 30 s
        retryTimer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** retry++));
      };
    };
    connect();

    return () => {
      cancelled = true;
      es?.close();
      clearTimeout(retryTimer);
      clearTimeout(flushTimer);
      stopPoll();
    };
  }, [id]);

  return { event, state, history, connection, error };
}
