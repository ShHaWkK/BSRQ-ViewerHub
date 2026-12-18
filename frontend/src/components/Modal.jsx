import React, { useEffect, useRef } from 'react';

export default function Modal({
  isOpen,
  title,
  children,
  onClose,
  onConfirm,
  confirmText = 'Valider',
  isSubmitting = false,
  disableConfirm = false,
  ariaDescribedBy,
  danger = false,
}) {
  const contentRef = useRef(null);
  const titleId = 'modal-title';

  useEffect(() => {
    if (!isOpen) return;
    const contentEl = contentRef.current;
    if (!contentEl) return;

    const focusableSelectors = [
      'a[href]', 'button:not([disabled])', 'textarea', 'input', 'select',
      '[tabindex]:not([tabindex="-1"])'
    ];
    const getFocusable = () => Array.from(contentEl.querySelectorAll(focusableSelectors.join(','))).filter(el => !el.hasAttribute('disabled'));
    const focusables = getFocusable();
    (focusables[0] || contentEl).focus();

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose?.();
        return;
      }
      if (e.key === 'Tab') {
        const nodes = getFocusable();
        if (!nodes.length) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };
    contentEl.addEventListener('keydown', onKeyDown);
    return () => contentEl.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;
  return (
    <div className="rs-modal" onMouseDown={e => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className="rs-modal__box" role="dialog" aria-modal="true" aria-labelledby={titleId}
        aria-describedby={ariaDescribedBy} tabIndex={-1} ref={contentRef}>
        <h2 id={titleId} className="rs-h2">{title}</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>
        <div className="rs-modal__foot">
          <button type="button" onClick={onClose} className="rs-btn">Annuler</button>
          <button type="button" onClick={onConfirm} className={`rs-btn ${danger ? 'rs-btn--danger' : 'rs-btn--brand'}`}
            disabled={isSubmitting || disableConfirm}>
            {isSubmitting ? 'En cours…' : confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
