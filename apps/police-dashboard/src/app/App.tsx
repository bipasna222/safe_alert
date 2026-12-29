import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useMemo, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ApiError } from '../api/client';
import type { Permission } from '../api/types';
import { AuthProvider, useAuth } from '../auth/AuthContext';
import { Layout } from '../components/Layout';
import { Card, Spinner } from '../components/ui';
import { ToastProvider } from '../components/ui/Toast';
import { AuditPage } from '../pages/AuditPage';
import { CaseDetailPage } from '../pages/CaseDetailPage';
import { CasesPage } from '../pages/CasesPage';
import { DashboardPage } from '../pages/DashboardPage';
import { ChangePasswordPage, LoginPage } from '../pages/LoginPage';
import { MyAssignmentsPage } from '../pages/MyAssignmentsPage';
import { OfficerDetailPage, OfficersPage } from '../pages/OfficersPage';
import { StaffPage } from '../pages/StaffPage';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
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
  return <Card title="Not available"><p className="text-sm text-slate-700">Your role does not have access to this page.</p></Card>;
}

/** Officers land on their assignments; dispatchers and admins on the dashboard. */
function Home() {
  const { can } = useAuth();
  if (can('police_dashboard:read')) return <DashboardPage />;
  if (can('police_case:field_update')) return <Navigate to="/my" replace />;
  return <Card title="Not available"><p className="text-sm">Your role has no pages in this dashboard.</p></Card>;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<Home />} />
        <Route path="cases" element={<RequirePermission permission="police_dashboard:read"><CasesPage /></RequirePermission>} />
        <Route path="cases/:id" element={<RequirePermission permission="police_case:read"><CaseDetailPage /></RequirePermission>} />
        <Route path="my" element={<RequirePermission permission="police_case:field_update"><MyAssignmentsPage /></RequirePermission>} />
        <Route path="officers" element={<RequirePermission permission="officer:read_availability"><OfficersPage /></RequirePermission>} />
        <Route path="officers/:id" element={<RequirePermission permission="officer:read_availability"><OfficerDetailPage /></RequirePermission>} />
        <Route path="staff" element={<RequirePermission permission="staff:manage"><StaffPage /></RequirePermission>} />
        <Route path="audit" element={<RequirePermission permission="audit:read"><AuditPage /></RequirePermission>} />
        <Route path="*" element={<Card title="Page not found"><p className="text-sm">That page does not exist.</p></Card>} />
      </Route>
    </Routes>
  );
}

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
