import React, { useMemo } from 'react';
import { num, time } from '../lib/format.js';

const W = 1000;
const MIN = 60_000;

// Pas « rond » (1, 2, 2,5 ou 5 × 10^n) pour une échelle lisible
function niceStep(raw) {
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const f = raw / pow;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * pow;
}

// Valeur d'une courbe à un instant, par interpolation entre ses deux points voisins
function valueAt(pts, t) {
  if (!pts.length || t < pts[0].t || t > pts.at(-1).t) return null;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].t >= t) {
      const a = pts[i - 1]; const b = pts[i];
      return a.v + ((b.v - a.v) * (t - a.t)) / Math.max(1, b.t - a.t);
    }
  }
  return pts.at(-1).v;
}

const toPts = (list) => (list || []).filter(p => p && p.ts != null)
  .map(p => ({ t: new Date(p.ts).getTime(), v: Number(p.total) || 0 }));

// Courbe d'audience en SVG : aire en couleur de marque, repères verticaux, axe des heures.
// compare : courbe du lancement précédent ({ ts, total }), recalée sur le début de ce direct,
// tracée en pointillé et nommée (compareName). En direct (live), elle continue un peu au-delà
// de maintenant pour montrer comment l'audience du lancement précédent a évolué ensuite,
// et les deux valeurs du moment sont affichées côte à côte.
export default function AreaChart({
  points, height = 240, markers = [], now = null, label = 'Spectateurs',
  compare = [], compareName = '', currentName = 'Ce direct', live = false,
}) {
  const geo = useMemo(() => {
    const pts = toPts(points);
    if (pts.length < 2) return null;
    const t0 = pts[0].t;
    const tNow = Math.max(pts.at(-1).t, now ? new Date(now).getTime() : 0);
    const refAll = toPts(compare);

    // Fenêtre : en direct, un peu d'avance sur maintenant si le lancement précédent a duré plus longtemps
    let tEnd = tNow;
    if (live && refAll.length && refAll.at(-1).t > tNow) {
      const ahead = Math.max(5 * MIN, (tNow - t0) * 0.25);
      tEnd = Math.min(refAll.at(-1).t, tNow + ahead);
    }
    const inRange = refAll.filter(p => p.t >= t0 && p.t <= tEnd);
    const refNow = valueAt(refAll, tNow);

    const top = Math.max(...pts.map(p => p.v), ...inRange.map(p => p.v), 1);
    const step = niceStep(top / 3);
    const max = Math.ceil((top * 1.08) / step) * step;
    const grid = [];
    for (let v = step; v < max; v += step) grid.push(v);
    const x = (t) => ((t - t0) / Math.max(1, tEnd - t0)) * W;
    const y = (v) => height - (v / max) * (height - 8);
    const path = (list) => list.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');

    const line = path(pts);
    const area = `${line} L${x(pts.at(-1).t).toFixed(1)},${height} L${x(t0).toFixed(1)},${height} Z`;

    // Lancement précédent : partie déjà comparable (jusqu'à maintenant), puis la suite, plus pâle
    const past = inRange.filter(p => p.t <= tNow);
    const future = inRange.filter(p => p.t > tNow);
    if (refNow !== null) {
      past.push({ t: tNow, v: refNow });
      if (future.length) future.unshift({ t: tNow, v: refNow });
    }
    const refPast = past.length > 1 ? path(past) : null;
    const refFuture = future.length > 1 ? path(future) : null;
    const refEnd = inRange.length ? (future.at(-1) || past.at(-1)) : null;

    // Heures de l'axe : 5 repères au plus, sans libellé répété sur un direct court
    const ticks = [];
    for (let i = 0; i <= 4; i++) {
      const t = t0 + ((tEnd - t0) * i) / 4;
      if (ticks.length && time(t) === time(ticks.at(-1))) {
        if (i === 4 && ticks.length > 1) ticks[ticks.length - 1] = t; // la fin de la courbe garde son heure
      } else ticks.push(t);
    }
    const marks = markers
      .map(m => ({ ...m, x: x(new Date(m.ts).getTime()) }))
      .filter(m => m.x >= 0 && m.x <= W);
    const peak = pts.reduce((a, b) => (b.v > a.v ? b : a));

    // Valeurs du moment : ce direct et le lancement précédent, étiquettes écartées si trop proches
    let nowLabels = null;
    if (live && refNow !== null) {
      const xNow = x(tNow);
      let yCur = y(pts.at(-1).v);
      let yRef = y(refNow);
      if (Math.abs(yCur - yRef) < 26) {
        const mid = (yCur + yRef) / 2;
        const up = yCur <= yRef;
        yCur = mid + (up ? -13 : 13);
        yRef = mid + (up ? 13 : -13);
      }
      nowLabels = {
        x: xNow, cur: pts.at(-1).v, ref: refNow,
        dotCur: y(pts.at(-1).v), dotRef: y(refNow), yCur, yRef,
      };
    }

    return { line, area, refPast, refFuture, refEnd, ticks, marks, peak, x, y, grid, nowLabels, tNow, tEnd };
  }, [points, height, markers, now, compare, live]);

  if (!geo) {
    return <div className="rs-empty" style={{ height }}>Pas encore assez de relevés pour tracer la courbe.</div>;
  }

  const hasRef = !!(geo.refPast || geo.refFuture);
  const nl = geo.nowLabels;
  // Étiquette à droite du point, ou à gauche près du bord droit
  const side = (xv) => (xv > W * 0.72 ? { right: `${100 - (xv / W) * 100}%`, paddingRight: 12 } : { left: `${(xv / W) * 100}%`, paddingLeft: 12 });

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
          {geo.refPast && (
            <path d={geo.refPast} fill="none" className="rs-ref" strokeWidth="2.5" strokeDasharray="7 5" vectorEffect="non-scaling-stroke" />
          )}
          {geo.refFuture && (
            <path d={geo.refFuture} fill="none" className="rs-ref" strokeWidth="2" strokeDasharray="3 5" opacity="0.75" vectorEffect="non-scaling-stroke" />
          )}
          {geo.tEnd > geo.tNow && (
            <path d={`M${geo.x(geo.tNow).toFixed(1)},0 V${height}`} stroke="#C9D4E6" strokeOpacity="0.35" vectorEffect="non-scaling-stroke" />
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

        {/* Points « maintenant » et leurs valeurs */}
        {nl && (
          <>
            <span className="rs-dot rs-dot--cur" style={{ left: `${(nl.x / W) * 100}%`, top: nl.dotCur }} />
            <span className="rs-dot rs-dot--ref" style={{ left: `${(nl.x / W) * 100}%`, top: nl.dotRef }} />
            <span className="rs-callout rs-callout--cur n" style={{ ...side(nl.x), top: nl.yCur - 11 }}>
              {currentName} <strong>{num(nl.cur)}</strong>
            </span>
            <span className="rs-callout rs-callout--ref n" style={{ ...side(nl.x), top: nl.yRef - 11 }}>
              {compareName} <strong>{num(nl.ref)}</strong>
            </span>
          </>
        )}
        {/* Nom du lancement précédent au bout de sa courbe (quand les valeurs du moment ne le disent pas déjà) */}
        {hasRef && compareName && geo.refEnd && (!nl || geo.refFuture) && (
          <span className={`rs-callout rs-callout--ref${nl ? ' rs-hide-m' : ''}`} style={{
            ...(geo.x(geo.refEnd.t) > W * 0.85
              ? { right: `${100 - (geo.x(geo.refEnd.t) / W) * 100}%` }
              : { left: `${(geo.x(geo.refEnd.t) / W) * 100}%`, paddingLeft: 8 }),
            top: geo.y(geo.refEnd.v) - 26,
          }}>
            {compareName}{geo.refFuture ? ', la suite' : ''}
          </span>
        )}
      </div>
      <div className="rs-axis" style={{ marginTop: 8 }}>
        {geo.ticks.map((t, i) => {
          const pos = geo.x(t) / W;
          // Le premier repère s'aligne à gauche, le dernier à droite, les autres sont centrés
          const shift = pos < 0.02 ? '0' : pos > 0.98 ? '-100%' : '-50%';
          return <span key={i} style={{ left: `${pos * 100}%`, transform: `translateX(${shift})` }}>{time(t)}</span>;
        })}
      </div>
      {hasRef && compareName && (
        <div className="rs-legend">
          <span><i className="rs-legend__area" />{currentName}</span>
          <span><i className="rs-legend__dash" />{compareName}, vol précédent, au même moment de son direct</span>
        </div>
      )}
    </div>
  );
}
