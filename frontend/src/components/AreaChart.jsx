import React, { useMemo } from 'react';
import { num, time } from '../lib/format.js';

const W = 1000;

// Pas « rond » (1, 2, 2,5 ou 5 × 10^n) pour une échelle lisible
function niceStep(raw) {
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const f = raw / pow;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * pow;
}

// Courbe d'audience en SVG : aire en couleur de marque, repères verticaux, axe des heures.
// compare : autre courbe ({ ts, total }) en pointillé sur la même période (lancement précédent).
export default function AreaChart({ points, height = 240, markers = [], now = null, label = 'Spectateurs', compare = [], compareLabel = '' }) {
  const geo = useMemo(() => {
    const pts = (points || []).filter(p => p && p.ts != null).map(p => ({ t: new Date(p.ts).getTime(), v: Number(p.total) || 0 }));
    if (pts.length < 2) return null;
    const t0 = pts[0].t;
    const t1 = Math.max(pts.at(-1).t, now ? new Date(now).getTime() : 0);
    const ref = (compare || []).map(p => ({ t: new Date(p.ts).getTime(), v: Number(p.total) || 0 }))
      .filter(p => p.t >= t0 && p.t <= t1);
    const top = Math.max(...pts.map(p => p.v), ...ref.map(p => p.v), 1);
    const step = niceStep(top / 3);
    const max = Math.ceil((top * 1.08) / step) * step;
    const grid = [];
    for (let v = step; v < max; v += step) grid.push(v);
    const x = (t) => ((t - t0) / Math.max(1, t1 - t0)) * W;
    const y = (v) => height - (v / max) * (height - 8);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
    const area = `${line} L${x(pts.at(-1).t).toFixed(1)},${height} L0,${height} Z`;
    const refLine = ref.length > 1 ? ref.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ') : null;
    // Heures de l'axe : 5 repères au plus, sans libellé répété sur un direct court
    const ticks = [];
    for (let i = 0; i <= 4; i++) {
      const t = t0 + ((t1 - t0) * i) / 4;
      if (ticks.length && time(t) === time(ticks.at(-1))) {
        if (i === 4 && ticks.length > 1) ticks[ticks.length - 1] = t; // la fin de la courbe garde son heure
      } else ticks.push(t);
    }
    const marks = markers
      .map(m => ({ ...m, x: x(new Date(m.ts).getTime()) }))
      .filter(m => m.x >= 0 && m.x <= W);
    const peak = pts.reduce((a, b) => (b.v > a.v ? b : a));
    return { line, area, refLine, ticks, marks, peak, x, y, grid };
  }, [points, height, markers, now, compare]);

  if (!geo) {
    return <div className="rs-empty" style={{ height }}>Pas encore assez de relevés pour tracer la courbe.</div>;
  }

  return (
    <div>
      <div style={{ position: 'relative' }}>
        <svg className="rs-chart" viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" style={{ height }}
          role="img" aria-label={`${label} : pic de ${num(geo.peak.v)} à ${time(geo.peak.t)}`}>
          <path d={geo.area} style={{ fill: 'var(--brand)', opacity: 0.9 }} />
          {geo.grid.map(v => (
            <path key={v} d={`M0,${geo.y(v).toFixed(1)} H${W}`} stroke="#fff" strokeOpacity="0.12" vectorEffect="non-scaling-stroke" />
          ))}
          <path d={geo.line} fill="none" style={{ stroke: 'var(--brand)' }} strokeWidth="2" vectorEffect="non-scaling-stroke" />
          {geo.refLine && (
            <path d={geo.refLine} fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="2" strokeDasharray="6 5"
              vectorEffect="non-scaling-stroke" />
          )}
          {geo.marks.map(m => (
            <path key={m.label} d={`M${m.x.toFixed(1)},0 V${height}`} stroke="#C9D4E6" strokeDasharray="2 4"
              vectorEffect="non-scaling-stroke" opacity="0.7" />
          ))}
          <path d={`M0,${height - 0.5} H${W}`} stroke="var(--rs-axis)" vectorEffect="non-scaling-stroke" />
        </svg>
        {geo.grid.map(v => (
          <span key={v} className="rs-ylabel n" style={{ top: geo.y(v) - 17 }}>{num(v)}</span>
        ))}
        {geo.marks.map(m => (
          <span key={m.label} style={{
            position: 'absolute', top: -20, left: `${(m.x / W) * 100}%`, fontSize: 12, color: 'var(--rs-text-2)', whiteSpace: 'nowrap',
            // Près du bord droit, l'étiquette passe à gauche du repère
            transform: m.x > W * 0.9 ? 'translateX(-100%)' : 'none', padding: '0 4px',
          }}>
            {m.label}
          </span>
        ))}
      </div>
      <div className="rs-axis" style={{ marginTop: 8 }}>
        {geo.ticks.map((t, i) => {
          const pos = geo.x(t) / W;
          // Le premier repère s'aligne à gauche, le dernier à droite, les autres sont centrés
          const shift = pos < 0.02 ? '0' : pos > 0.98 ? '-100%' : '-50%';
          return <span key={i} style={{ left: `${pos * 100}%`, transform: `translateX(${shift})` }}>{time(t)}</span>;
        })}
      </div>
      {geo.refLine && compareLabel && (
        <div className="rs-legend">
          <span><i className="rs-legend__area" />Ce direct</span>
          <span><i className="rs-legend__dash" />{compareLabel}</span>
        </div>
      )}
    </div>
  );
}
