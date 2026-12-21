import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import ClientDashboard from './pages/ClientDashboard.jsx';
import LiveViewer from './pages/LiveViewer.jsx';
import Login from './pages/Login.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import ClientHome from './pages/ClientHome.jsx';
import History from './pages/History.jsx';
import Report from './pages/Report.jsx';
import ScreenMode from './pages/ScreenMode.jsx';
import './theme.css';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Spinner from './components/Spinner.jsx';

// Pages admin chargées à la demande : le client ne télécharge pas Chart.js
const AdminGate = lazy(() => import('./components/AdminGate.jsx'));
const EventDetail = lazy(() => import('./pages/EventDetail.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));

function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <Suspense fallback={<Spinner fullPage label="Chargement…" />}>
        <Routes>
          <Route path="/" element={<ProtectedRoute aud="client"><ClientHome /></ProtectedRoute>} />
          <Route path="/events" element={<ProtectedRoute aud="client"><ClientHome /></ProtectedRoute>} />
          <Route path="/login" element={<Login />} />
          <Route path="/admin" element={<AdminGate />} />
          <Route path="/admin/event/:id" element={<ProtectedRoute aud="admin"><EventDetail /></ProtectedRoute>} />
          <Route path="/event/:id/dashboard" element={<ProtectedRoute aud="admin"><Dashboard /></ProtectedRoute>} />
          <Route path="/event/:id/stats" element={<ProtectedRoute aud="client"><ClientDashboard /></ProtectedRoute>} />
          <Route path="/event/:id/live" element={<ProtectedRoute aud="client"><LiveViewer /></ProtectedRoute>} />
          <Route path="/event/:id/ecran" element={<ProtectedRoute aud="client"><ScreenMode /></ProtectedRoute>} />
          <Route path="/event/:id/report" element={<ProtectedRoute aud="client"><Report /></ProtectedRoute>} />
          <Route path="/history" element={<ProtectedRoute aud="client"><History /></ProtectedRoute>} />
          <Route path="*" element={<Navigate to="/events" replace />} />
        </Routes>
        </Suspense>
      </ErrorBoundary>
    </BrowserRouter>
  );
}

const root = createRoot(document.getElementById('root'));
root.render(<App />);
