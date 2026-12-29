/** Shapes returned by the SafeAlert API (see /api/docs). Hand-written, kept to what the dashboard uses. */

export type Role = 'citizen' | 'government_admin' | 'government_verifier' | 'police_admin' | 'dispatcher' | 'police_officer';
export type Permission =
  | 'disaster_report:review' | 'disaster_report:verify' | 'reporter:reveal_government'
  | 'dashboard:read' | 'zone:read' | 'zone:draft' | 'zone:approve' | 'alert:read' | 'alert:issue'
  | 'audit:read' | 'staff:manage' | 'station:manage'
  | (string & {});

export interface Me {
  id: string;
  role: Role;
  displayName: string;
  email?: string;
  mustChangePassword: boolean;
  permissions: Permission[];
}
export interface LoginResult { user: Me; tokens: { accessToken: string; expiresIn: number } }

export interface Stats {
  reports: { total: number; pending: number; verified: number; rejected: number; resolved: number; duplicate: number; cancelled: number; byStatus: Record<string, number> };
  reportsPerDay: { date: string; count: number }[];
  zones: { active: number; pendingApproval: number; drafts: number };
  alerts: { active: number; last24Hours: number };
  generatedAt: string;
}

export type ReportStatus = 'submitted' | 'under_review' | 'needs_info' | 'verified' | 'rejected' | 'duplicate' | 'forwarded' | 'cancelled' | 'resolved';
export interface Media { kind: 'image' | 'video' | 'audio'; publicId: string; secureUrl: string; format?: string; bytes?: number; durationSeconds?: number }
export interface GeoPoint { type: 'Point'; coordinates: [number, number] }
export interface TimelineEntry { id: string; type: string; author?: { role: Role; id?: string }; fromStatus?: string; toStatus?: string; note?: string; visibility: 'internal' | 'reporter'; createdAt: string }
export interface GovReport {
  id: string;
  category: string;
  description: string;
  selfSeverity?: string;
  incidentLocation: GeoPoint;
  accuracyMeters?: number;
  locationSource: string;
  address?: string;
  media: Media[];
  status: ReportStatus;
  reporterPseudonym: string;
  reviewedAt?: string;
  reviewNote?: string;
  rejectionReason?: string;
  duplicateOf?: string;
  createdAt: string;
  updatedAt: string;
  timeline?: TimelineEntry[];
}
export interface RevealedContact { displayName: string; phone?: string; email?: string; language: 'ne' | 'en' }

export type ZoneStatus = 'draft' | 'pending_approval' | 'approved' | 'lifted' | 'expired' | 'superseded';
export type Severity = 'low' | 'moderate' | 'high' | 'severe';
export interface PolygonGeometry { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown[] }
export interface Person { id: string; name: string; role: string }
export interface Zone {
  id: string;
  lineage: string;
  version: number;
  supersedes?: string;
  title: string;
  description?: string;
  hazardType: string;
  severity: Severity;
  geometry?: PolygonGeometry;
  areaKm2: number;
  status: ZoneStatus;
  effectiveStatus: ZoneStatus;
  validFrom?: string;
  validUntil?: string;
  draftedBy?: Person;
  submittedAt?: string;
  approvedBy?: Person;
  approvedAt?: string;
  returnComment?: string;
  liftedAt?: string;
  liftReason?: string;
  evidenceReports: string[];
  createdAt: string;
  updatedAt: string;
}

export type AlertLevel = 'critical' | 'advisory' | 'info';
export interface Localized { en: string; ne?: string }
export interface AlertRecord {
  id: string;
  kind: 'alert' | 'update' | 'cancellation';
  level: AlertLevel;
  status: 'active' | 'cancelled' | 'expired';
  zone: { id: string; title: string; hazardType: string; severity: Severity };
  title: Localized;
  body: Localized;
  instructions?: Localized;
  informDistrictCodes: string[];
  issuedBy: { id: string; name: string };
  issuedAt: string;
  expiresAt: string;
  relatedAlert?: string;
  cancellation?: { type: 'all_clear' | 'correction'; reason: string; by: { id: string; name: string }; at: string };
  audience: { inside: number; outside: number };
  updates?: number;
}
export interface Alert extends AlertRecord {
  delivery?: { recipients: number; inside: number; outside: number; read: number; channel: 'in_app'; push: 'not_implemented' };
  history?: AlertRecord[];
}

export interface AuditEntry {
  id: string;
  action: string;
  actor?: { id: string; role: Role };
  target?: { type: string; id: string };
  summary?: string;
  outcome: 'success' | 'failure' | 'denied';
  ip?: string;
  requestId?: string;
  createdAt: string;
}
