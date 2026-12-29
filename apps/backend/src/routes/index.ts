import type { AppContext } from '../context.js';
import { createRouteLimiters } from '../middleware/rateLimiter.js';
import { createAlertsService } from '../modules/alerts/alerts.service.js';
import { alertsRoutes } from '../modules/alerts/alerts.routes.js';
import { createStatsService } from '../modules/government/stats.service.js';
import { statsRoutes } from '../modules/government/stats.routes.js';
import { createAuthService } from '../modules/auth/auth.service.js';
import { auditRoutes } from '../modules/audit/audit.routes.js';
import { authRoutes } from '../modules/auth/auth.routes.js';
import { healthRoutes, type HealthDependencies } from '../modules/health/health.routes.js';
import { createGovReportsService } from '../modules/government/govReports.service.js';
import { govReportsRoutes } from '../modules/government/govReports.routes.js';
import { createReportsService } from '../modules/reports/reports.service.js';
import { reportsRoutes } from '../modules/reports/reports.routes.js';
import { createCasesService } from '../modules/police/cases.service.js';
import { casesRoutes } from '../modules/police/cases.routes.js';
import { stationsRoutes } from '../modules/police/stations.routes.js';
import { createPoliceOperationsService } from '../modules/police/operations.service.js';
import { policeOperationsRoutes } from '../modules/police/operations.routes.js';
import { createStaffService } from '../modules/staff/staff.service.js';
import { staffRoutes } from '../modules/staff/staff.routes.js';
import { notificationsRoutes } from '../modules/notifications/notifications.routes.js';
import { createLocationService } from '../modules/users/location.service.js';
import { locationRoutes } from '../modules/users/location.routes.js';
import { createProfileService } from '../modules/users/profile.service.js';
import { profileRoutes } from '../modules/users/profile.routes.js';
import { createZonesAdminService } from '../modules/zones/zonesAdmin.service.js';
import { zonesAdminRoutes } from '../modules/zones/zonesAdmin.routes.js';
import { zonesRoutes } from '../modules/zones/zones.routes.js';
import { RouteRegistry } from '../openapi/registry.js';

/**
 * Declares every API endpoint. Adding a feature = create its `*Routes()` and register it
 * here; it is then validated, protected, documented and covered by the generated security
 * tests automatically.
 */
export function buildRegistry(ctx: AppContext, deps: HealthDependencies): RouteRegistry {
  const registry = new RouteRegistry();
  const limiters = createRouteLimiters(ctx.config);

  const auth = createAuthService(ctx);
  const profile = createProfileService(ctx);

  registry.addAll(healthRoutes(deps));
  registry.addAll(
    authRoutes(auth, limiters, {
      secure: ctx.config.isProduction,
      staffRefreshTtlSeconds: ctx.config.auth.refreshTtlStaffSeconds,
    }),
  );
  registry.addAll(profileRoutes(profile));
  registry.addAll(stationsRoutes());
  registry.addAll(staffRoutes(createStaffService(ctx)));
  registry.addAll(auditRoutes());
  registry.addAll(reportsRoutes(createReportsService(ctx), limiters));
  registry.addAll(govReportsRoutes(createGovReportsService(ctx)));
  registry.addAll(casesRoutes(createCasesService(ctx), ctx.realtime));
  registry.addAll(policeOperationsRoutes(createPoliceOperationsService(ctx)));
  registry.addAll(locationRoutes(createLocationService(ctx)));
  registry.addAll(alertsRoutes(createAlertsService(ctx)));
  registry.addAll(statsRoutes(createStatsService(ctx)));
  registry.addAll(notificationsRoutes());
  registry.addAll(zonesRoutes());
  registry.addAll(zonesAdminRoutes(createZonesAdminService(ctx)));

  return registry;
}
