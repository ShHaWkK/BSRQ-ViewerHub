import React from 'react';

// Indicateur de chargement, en ligne ou en plein écran (vérification de session, page en cours de chargement)
export default function Spinner({ size = 36, label = 'Chargement…', fullPage = false }) {
  const content = (
    <div role="status" aria-live="polite" className="rs-spinner">
      <svg width={size} height={size} viewBox="0 0 50 50" aria-hidden="true">
        <circle cx="25" cy="25" r="20" fill="none" stroke="var(--rs-line-2)" strokeWidth="4" />
        <path d="M25 5 a20 20 0 0 1 17.3 10" fill="none" stroke="var(--brand)" strokeWidth="4" strokeLinecap="round">
          <animateTransform attributeName="transform" type="rotate" from="0 25 25" to="360 25 25" dur="0.85s" repeatCount="indefinite" />
        </path>
      </svg>
      {label && <span className="rs-sub">{label}</span>}
    </div>
  );
  return fullPage ? <div className="rs rs-spinner--page">{content}</div> : content;
}
