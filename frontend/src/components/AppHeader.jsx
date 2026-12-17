import React from 'react';
import { Link, NavLink } from 'react-router-dom';
import logo from '../assets/road-to-stats.png';
import LogoutButton from './LogoutButton.jsx';

// En-tête commun des pages client : logo, navigation, déconnexion
export default function AppHeader({ right }) {
  return (
    <header className="rs-header">
      <div className="rs-header__in">
        <Link to="/events" className="rs-header__logo" aria-label="Road to Stats, accueil">
          <img src={logo} alt="Road to Stats et Arianespace" />
        </Link>
        <nav className="rs-nav" aria-label="Navigation principale">
          <NavLink to="/events" className={({ isActive }) => (isActive ? 'is-active' : '')}>Évènements</NavLink>
          <NavLink to="/history" className={({ isActive }) => (isActive ? 'is-active' : '')}>Historique</NavLink>
        </nav>
        <div className="rs-header__right">
          {right}
          <LogoutButton className="rs-link-btn" redirect="/login?aud=client">
            <span className="rs-hide-m">Se déconnecter</span><span className="rs-show-m">Quitter</span>
          </LogoutButton>
        </div>
      </div>
    </header>
  );
}
