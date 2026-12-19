import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { ToastProvider } from './components/ui';
import ProtectedRoute from './components/ProtectedRoute';
import SuperAdminRoute from './components/SuperAdminRoute';
import AppLayout from './layouts/AppLayout';
import SuperAdminLayout from './layouts/SuperAdminLayout';
import LoginPage from './pages/LoginPage';
import SignupPage from './pages/SignupPage';
import OlvidePage from './pages/OlvidePage';
import RestablecerPage from './pages/RestablecerPage';
import PoliticaPrivacidadPage from './pages/PoliticaPrivacidadPage';
import AvisoLavaderoPage from './pages/AvisoLavaderoPage';
import ReservarPage from './pages/ReservarPage';
import CalculadoraPage from './pages/CalculadoraPage';
import CalificarPage from './pages/CalificarPage';
import PaginaPublicaPage from './pages/PaginaPublicaPage';
import DashboardPage from './pages/DashboardPage';
import AppointmentsPage from './pages/AppointmentsPage';
import BoardPage from './pages/BoardPage';
import CustomersPage from './pages/CustomersPage';
import PaymentsPage from './pages/PaymentsPage';
import HistoryPage from './pages/HistoryPage';
import ReportsPage from './pages/ReportsPage';
import SettingsPage from './pages/SettingsPage';
import PagoResultadoPage from './pages/PagoResultadoPage';
import BillingPage from './pages/BillingPage';
import SuperAdminPage from './pages/SuperAdminPage';
import AccountPage from './pages/AccountPage';

function AppRoutes() {
  const { isAuthenticated, user } = useAuth();
  const homeByRole = user?.role === 'super_admin' ? '/admin' : '/';

  return (
    <Routes>
      {/* Públicas */}
      <Route path="/login"  element={isAuthenticated ? <Navigate to={homeByRole} replace /> : <LoginPage />} />
      <Route path="/signup" element={isAuthenticated ? <Navigate to={homeByRole} replace /> : <SignupPage />} />

      {/* Públicas, con o sin sesión: la política de Qlarity y el aviso de cada
          lavadero, que se le muestra o se le envía al cliente final. */}
      <Route path="/olvide" element={<OlvidePage />} />
      <Route path="/restablecer" element={<RestablecerPage />} />
      <Route path="/privacidad" element={<PoliticaPrivacidadPage />} />
      <Route path="/privacidad/:slug" element={<AvisoLavaderoPage />} />
      {/* La página de reservas de cada lavadero, para sus clientes. */}
      <Route path="/reservar/:slug" element={<ReservarPage />} />
      {/* Para dueños que están empezando: cuánto cobrar por un servicio. */}
      <Route path="/calculadora" element={<CalculadoraPage />} />
      {/* La encuesta que le llega al cliente por WhatsApp. */}
      <Route path="/calificar/:token" element={<CalificarPage />} />

      {/* App del tenant */}
      <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
        <Route index element={<DashboardPage />} />
        <Route path="board"        element={<BoardPage />} />
        <Route path="appointments" element={<AppointmentsPage />} />
        <Route path="customers"    element={<CustomersPage />} />
        <Route path="payments"     element={<PaymentsPage />} />
        <Route path="billing"      element={<BillingPage />} />
        <Route path="reports"      element={<ReportsPage />} />
        <Route path="history"      element={<HistoryPage />} />
        <Route path="settings"     element={<SettingsPage />} />
        <Route path="plan/pago"    element={<PagoResultadoPage />} />
        {/* Sin `adminOnly`: cambiar la contraseña propia lo tiene que poder
            hacer cualquiera, no sólo un admin. */}
        <Route path="cuenta"       element={<AccountPage />} />
      </Route>

      {/* Super admin */}
      <Route path="/admin" element={<SuperAdminRoute><SuperAdminLayout /></SuperAdminRoute>}>
        <Route index element={<SuperAdminPage />} />
        {/* También acá: el superadministrador no pasa por AppLayout, y es
            justamente la cuenta que más necesita poder rotar su contraseña. */}
        <Route path="cuenta" element={<AccountPage />} />
      </Route>

      {/* La página pública de cada lavadero, en la raíz. Las rutas fijas de
          arriba ganan siempre; por eso esos nombres no se dan a un lavadero
          (SLUGS_RESERVADOS en el backend). */}
      <Route path="/:slug" element={<PaginaPublicaPage />} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <AppRoutes />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}