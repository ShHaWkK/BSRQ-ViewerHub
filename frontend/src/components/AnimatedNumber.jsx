import React, { useEffect, useRef, useState } from 'react';
import { num } from '../lib/format.js';

// Nombre qui défile jusqu'à sa nouvelle valeur. Sans animation si l'utilisateur les a réduites.
// Les lecteurs d'écran ne lisent que la valeur finale.
export default function AnimatedNumber({ value, duration = 900, format = num }) {
  const target = Number(value) || 0;
  const [shown, setShown] = useState(target);
  const current = useRef(target);

  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const from = current.current;
    if (reduce || document.hidden || from === target) {
      current.current = target;
      setShown(target);
      return undefined;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / duration);
      const v = from + (target - from) * (1 - (1 - k) ** 3);
      current.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  return (
    <>
      <span aria-hidden="true">{format(shown)}</span>
      <span className="rs-sr">{format(target)}</span>
    </>
  );
}
