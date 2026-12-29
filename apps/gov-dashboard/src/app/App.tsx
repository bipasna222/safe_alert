import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useMemo, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ApiError } from '../api/client';
import type { Permission } from '../api/types';
import { AuthProvider, useAuth } from '../auth/AuthContext';
import { Layout } from '../components/Layout';
import { Card, Spinner } from '../components/ui';
import { ToastProvider } from '../components/ui/Toast';
import { AlertDetailPage, AlertsPage } from '../pages/AlertsPage';
import { AuditPage } from '../pages/AuditPage';
import { DashboardPage } from '../pages/DashboardPage';
import { ChangePasswordPage, LoginPage } from '../pages/LoginPage';
import { MapPage } from '../pages/MapPage';
import { ReportDetailPage, ReportsPage } from '../pages/ReportsPage';
import { ZonePage, ZonesPage } from '../pages/ZonesPage';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        // A refused or missing request will not succeed on retry; only transient failures do.
        retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
        refetchOnWindowFocus: false,
      },
    },
  });
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <Spinner label="Restoring your session…" />;
  if (status === 'anonymous' || !user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (user.mustChangePassword) return <ChangePasswordPage />;
  return <>{children}</>;
}

/** Hides pages the role may not use. (The API refuses them too; this just avoids dead ends.) */
export function RequirePermission({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { can } = useAuth();
  if (can(permission)) return <>{children}</>;
  return (
    <Card title="Not available">
      <p className="text-sm text-slate-700">Your role does not have access to this page.</p>
    </Card>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<RequirePermission permission="dashboard:read"><DashboardPage /></RequirePermission>} />
        <Route path="reports" element={<RequirePermission permission="disaster_report:review"><ReportsPage /></RequirePermission>} />
        <Route path="reports/:id" element={<RequirePermission permission="disaster_report:review"><ReportDetailPage /></RequirePermission>} />
        <Route path="map" element={<RequirePermission permission="disaster_report:review"><MapPage /></RequirePermission>} />
        <Route path="zones" element={<RequirePermission permission="zone:read"><ZonesPage /></RequirePermission>} />
        <Route path="zones/new" element={<RequirePermission permission="zone:draft"><ZonePage /></RequirePermission>} />
        <Route path="zones/:id" element={<RequirePermission permission="zone:read"><ZonePage /></RequirePermission>} />
        <Route path="alerts" element={<RequirePermission permission="alert:read"><AlertsPage /></RequirePermission>} />
        <Route path="alerts/:id" element={<RequirePermission permission="alert:read"><AlertDetailPage /></RequirePermission>} />
        <Route path="audit" element={<RequirePermission permission="audit:read"><AuditPage /></RequirePermission>} />
        <Route path="*" element={<Card title="Page not found"><p className="text-sm">That page does not exist.</p></Card>} />
      </Route>
    </Routes>
  );
}

/** Providers shared by the real app and the tests. */
export function Providers({ children, client }: { children: ReactNode; client?: QueryClient }) {
  const queryClient = useMemo(() => client ?? createQueryClient(), [client]);
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>{children}</AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
