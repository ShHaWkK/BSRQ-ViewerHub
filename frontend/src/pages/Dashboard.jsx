import React from 'react';
import ClientDashboard from './ClientDashboard.jsx';

// Régie côté admin : même vue que le client, avec le retour à la gestion et les exports CSV
export default function Dashboard() {
  return <ClientDashboard admin />;
}
