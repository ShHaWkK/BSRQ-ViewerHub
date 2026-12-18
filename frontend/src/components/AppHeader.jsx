import React from 'react';
import { Link, NavLink } from 'react-router-dom';
import logo from '../assets/road-to-stats.png';
import LogoutButton from './LogoutButton.jsx';

// En-tête commun : logo, navigation, déconnexion (variante admin avec ses propres liens)
export default function AppHeader({ right, admin = false }) {
  const home = admin ? '/admin' : '/events';
  return (
    <header className="rs-header">
      <div className="rs-header__in">
        <Link to={home} className="rs-header__logo" aria-label="Road to Stats, accueil">
          <img src={logo} alt="Road to Stats et Arianespace" />
        </Link>
        <nav className="rs-nav" aria-label="Navigation principale">
          <NavLink to={home} className={({ isActive }) => (isActive ? 'is-active' : '')}>Évènements</NavLink>
          <NavLink to="/history" className={({ isActive }) => (isActive ? 'is-active' : '')}>Historique</NavLink>
        </nav>
        <div className="rs-header__right">
          {right}
          {admin && <span className="rs-badge rs-badge--admin rs-hide-m">Admin</span>}
          <LogoutButton className="rs-link-btn" redirect={admin ? '/login?aud=admin' : '/login?aud=client'}>
            <span className="rs-hide-m">Se déconnecter</span><span className="rs-show-m">Quitter</span>
          </LogoutButton>
        </div>
      </div>
    </header>
  );
}
