// =================================================================
// ARCHIVO 2: /src/App.tsx (ACTUALIZADO)
// Propósito: Usar el nuevo hook para gestionar la conexión WebSocket.
// =================================================================
import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { type RootState } from './app/store';
import { settingsAPI } from './features/settings/api/settingsAPI';
import LoginPage from './features/auth/LoginPage';
import type { User } from './types/auth';
import { useWebSockets } from './hooks/useWebSockets'; // <-- 1. IMPORTAR EL HOOK

// Carga diferida por ruta (code splitting): cada pantalla se descarga solo
// cuando se visita, así la primera carga trae el texto y lo esencial; las
// imágenes y los módulos pesados (Excel, gráficos) llegan después o nunca.
const AdminDashboard = lazy(() => import('./features/admin/AdminDashboard'));
const WaiterDashboard = lazy(() => import('./features/waiter/WaiterDashboard'));
const CashierDashboard = lazy(() => import('./features/cashier/CashierDashboard'));
const CashierOrderSearchPage = lazy(() => import('./features/cashier/CashierOrderSearchPage'));
const CashierWaiterSearchPage = lazy(() => import('./features/cashier/CashierWaiterSearchPage'));
const CashierMetricsPage = lazy(() => import('./features/cashier/components/cashierDashboardMobile/pages/CashierMetricsPage'));
const CashierInvoiceHistoryPage = lazy(() => import('./features/cashier/components/cashierDashboardMobile/pages/CashierInvoiceHistoryPage'));
const InventoryReceiptPage = lazy(() => import('./features/inventory/InventoryReceiptPage'));
const InventoryReceiptHistoryPage = lazy(() => import('./features/inventory/InventoryReceiptHistoryPage'));
const ManagedStockPage = lazy(() => import('./features/inventory/ManagedStockPage'));
const ReceptionWizardPage = lazy(() => import('./features/inventory/receptions/ReceptionWizardPage'));
const ReceptionFormDesigner = lazy(() => import('./features/inventory/receptions/ReceptionFormDesigner'));
const StockBagsPage = lazy(() => import('./features/inventory/receptions/StockBagsPage'));
const ManagerDashboard = lazy(() => import('./features/manager/ManagerDashboard'));
const CashierMenuToolsPage = lazy(() => import('./features/cashier/CashierMenuToolsPage'));
const CashierPrinterToolsPage = lazy(() => import('./features/cashier/CashierPrinterToolsPage'));
import StaffCallAlert from './features/shared/staffCalls/components/StaffCallAlert';

// Componente para gestionar la conexión WebSocket global
const WebSocketManager: React.FC = () => {
  useWebSockets(); // <-- 2. USAR EL HOOK
  return null; // Este componente no renderiza nada
};

const DashboardRedirect: React.FC<{ user: User | null }> = ({ user }) => {
  switch (user?.role) {
    case 'admin': return <AdminDashboard />;
    case 'gerente': return <ManagerDashboard />;
    case 'cajero': return <CashierDashboard />;
    case 'mesero': return <WaiterDashboard />;
    default: return <Navigate to="/login" />;
  }
};

const ProtectedRoute: React.FC<{ user: User | null; children?: React.ReactNode }> = ({ user, children }) => {
  if (!user) { return <Navigate to="/login" replace />; }
  return children ? <>{children}</> : <DashboardRedirect user={user} />;
};

const App: React.FC = () => {
  const { user } = useSelector((state: RootState) => state.auth);

  const fetchAndApplySettings = async () => {
    try {
      const settings = await settingsAPI.getSettings();
      const logoSetting = settings.find(s => s.key === 'logo');
      const nameSetting = settings.find(s => s.key === 'app_name');

      if (nameSetting && nameSetting.value) {
        document.title = nameSetting.value;
      }
      if (logoSetting && logoSetting.value) {
        let logoUrl = logoSetting.value;
        if (!logoUrl.startsWith('http')) {
          const API_URL = import.meta.env.VITE_API_URL || '/api';
          const base = API_URL.startsWith('http') ? API_URL : `${window.location.origin}${API_URL}`;
          logoUrl = logoUrl.startsWith('/uploads/') ? logoUrl.replace('/uploads/', '/api/static/') : logoUrl;
          logoUrl = `${base.replace('/api', '')}${logoUrl}`;
        }
        
        let link = document.querySelector("link[rel~='icon']") as HTMLLinkElement;
        if (!link) {
          link = document.createElement('link');
          link.rel = 'icon';
          document.head.appendChild(link);
        }
        link.href = `${logoUrl}?v=${localStorage.getItem('app_asset_version') || '1'}`;
      }
    } catch (err) {
      console.error("Error loading logo for favicon:", err);
    }
  };

  useEffect(() => {
    // Configurar settings globales
    fetchAndApplySettings();
    window.addEventListener('app-logo-updated', fetchAndApplySettings);
    window.addEventListener('app-name-updated', fetchAndApplySettings);
    return () => {
      window.removeEventListener('app-logo-updated', fetchAndApplySettings);
      window.removeEventListener('app-name-updated', fetchAndApplySettings);
    };
  }, []);

  return (
    <Router>
      {/* 3. Activa el gestor de WebSockets solo si hay un usuario logueado */}
      {user && <WebSocketManager />}
      {/* Alerta global de llamados del personal (siempre escucha: sonido + vibración) */}
      {user && <StaffCallAlert />}
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
            Cargando…
          </div>
        }
      >
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/dashboard" element={<ProtectedRoute user={user} />} />
        <Route path="/cashier/search/:orderId" element={<ProtectedRoute user={user}><CashierOrderSearchPage /></ProtectedRoute>} />
        <Route path="/cashier/search/waiter/:waiterName" element={<ProtectedRoute user={user}><CashierWaiterSearchPage /></ProtectedRoute>} />
        <Route path="/cashier/history" element={<ProtectedRoute user={user}><CashierInvoiceHistoryPage /></ProtectedRoute>} />
        <Route path="/cashier/metrics" element={<ProtectedRoute user={user}><CashierMetricsPage /></ProtectedRoute>} />
        <Route path="/cashier/take-order" element={<ProtectedRoute user={user}><WaiterDashboard /></ProtectedRoute>} />
        <Route path="/inventory/receipts/new" element={<ProtectedRoute user={user}><InventoryReceiptPage /></ProtectedRoute>} />
        <Route path="/inventory/receptions" element={<ProtectedRoute user={user}><ReceptionWizardPage /></ProtectedRoute>} />
        <Route path="/inventory/receptions/designer" element={<ProtectedRoute user={user}><ReceptionFormDesigner /></ProtectedRoute>} />
        <Route path="/inventory/bags" element={<ProtectedRoute user={user}><StockBagsPage /></ProtectedRoute>} />
        <Route path="/inventory/receipts/history" element={<ProtectedRoute user={user}><InventoryReceiptHistoryPage /></ProtectedRoute>} />
        <Route path="/inventory/managed-stock" element={<ProtectedRoute user={user}><ManagedStockPage /></ProtectedRoute>} />
        <Route path="/cashier/menu-tools" element={
          <ProtectedRoute user={user}>
            {user?.role === 'cajero' || user?.role === 'admin' || user?.role === 'gerente'
              ? <CashierMenuToolsPage />
              : <Navigate to="/dashboard" replace />}
          </ProtectedRoute>
        } />
        <Route path="/cashier/printers" element={
          <ProtectedRoute user={user}>
            {user?.role === 'cajero' || user?.role === 'admin' || user?.role === 'gerente'
              ? <CashierPrinterToolsPage />
              : <Navigate to="/dashboard" replace />}
          </ProtectedRoute>
        } />
        <Route path="*" element={<Navigate to={user ? "/dashboard" : "/login"} replace />} />
      </Routes>
      </Suspense>
    </Router>
  );
};

export default App;
