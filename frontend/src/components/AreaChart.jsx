import React, { useMemo } from 'react';
import { num, time } from '../lib/format.js';

const W = 1000;

// Courbe d'audience en SVG : aire en couleur de marque, repères verticaux, axe des heures
export default function AreaChart({ points, height = 240, markers = [], now = null, label = 'Spectateurs' }) {
  const geo = useMemo(() => {
    const pts = (points || []).filter(p => p && p.ts != null).map(p => ({ t: new Date(p.ts).getTime(), v: Number(p.total) || 0 }));
    if (pts.length < 2) return null;
    const t0 = pts[0].t;
    const t1 = Math.max(pts.at(-1).t, now ? new Date(now).getTime() : 0);
    const max = Math.max(...pts.map(p => p.v), 1) * 1.1;
    const x = (t) => ((t - t0) / Math.max(1, t1 - t0)) * W;
    const y = (v) => height - (v / max) * (height - 8);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
    const area = `${line} L${x(pts.at(-1).t).toFixed(1)},${height} L0,${height} Z`;
    const ticks = Array.from({ length: 5 }, (_, i) => t0 + ((t1 - t0) * i) / 4);
    const marks = markers
      .map(m => ({ ...m, x: x(new Date(m.ts).getTime()) }))
      .filter(m => m.x >= 0 && m.x <= W);
    const peak = pts.reduce((a, b) => (b.v > a.v ? b : a));
    return { line, area, ticks, marks, peak, x, y };
  }, [points, height, markers, now]);

  if (!geo) {
    return <div className="rs-empty" style={{ height }}>Pas encore assez de relevés pour tracer la courbe.</div>;
  }

  return (
    <div>
      <div style={{ position: 'relative' }}>
        <svg className="rs-chart" viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" style={{ height }}
          role="img" aria-label={`${label} : pic de ${num(geo.peak.v)} à ${time(geo.peak.t)}`}>
          {[0.25, 0.5, 0.75].map(f => (
            <path key={f} d={`M0,${(height * f).toFixed(1)} H${W}`} stroke="#16223F" vectorEffect="non-scaling-stroke" />
          ))}
          <path d={geo.area} style={{ fill: 'var(--brand)', opacity: 0.9 }} />
          <path d={geo.line} fill="none" style={{ stroke: 'var(--brand)' }} strokeWidth="2" vectorEffect="non-scaling-stroke" />
          {geo.marks.map(m => (
            <path key={m.label} d={`M${m.x.toFixed(1)},0 V${height}`} stroke="#C9D4E6" strokeDasharray="2 4"
              vectorEffect="non-scaling-stroke" opacity="0.7" />
          ))}
          <path d={`M0,${height - 0.5} H${W}`} stroke="var(--rs-axis)" vectorEffect="non-scaling-stroke" />
        </svg>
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
        {geo.ticks.map(t => <span key={t}>{time(t)}</span>)}
      </div>
    </div>
  );
}
