import React from 'react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, info: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    // Conserver les détails pour diagnostic en prod
    try {
      // eslint-disable-next-line no-console
      console.error('ErrorBoundary caught:', error, info);
      window.__lastError = { error: String(error && error.message || error), stack: String(error && error.stack || ''), componentStack: String(info && info.componentStack || '') };
    } catch {}
    this.setState({ info });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rs rs-spinner--page">
          <div className="rs-modal__box" role="alert">
            <h1 className="rs-h2">Un problème est survenu</h1>
            <p className="rs-sub" style={{ margin: 0 }}>La page n'a pas pu s'afficher. Rechargez-la ; si le problème continue, contactez votre interlocuteur BSRQ.</p>
            <div className="rs-modal__foot">
              <button type="button" className="rs-btn rs-btn--brand" onClick={() => window.location.reload()}>Recharger la page</button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

