/** Shapes returned by the SafeAlert API (see /api/docs). Hand-written, kept to what the police dashboard uses. */

export type Role = 'citizen' | 'government_admin' | 'government_verifier' | 'police_admin' | 'dispatcher' | 'police_officer';
export type Permission =
  | 'police_case:read' | 'police_case:triage' | 'police_case:assign' | 'police_case:close' | 'police_case:field_update' | 'police_case:note'
  | 'reporter:reveal_police' | 'officer:read_availability' | 'officer:update_own_duty' | 'officer:track' | 'police_dashboard:read'
  | 'station:read' | 'station:manage' | 'staff:manage' | 'audit:read'
  | (string & {});

export interface Me { id: string; role: Role; displayName: string; email?: string; mustChangePassword: boolean; permissions: Permission[] }
export interface LoginResult { user: Me; tokens: { accessToken: string; expiresIn: number } }

export type CaseStatus = 'new' | 'under_verification' | 'triaged' | 'assigned' | 'acknowledged' | 'en_route' | 'on_scene' | 'resolved' | 'closed' | 'reopened' | 'escalated' | 'rejected';
export type Priority = 'critical' | 'high' | 'medium' | 'low';
export type OutcomeCode = 'resolved_on_scene' | 'referred_to_other_agency' | 'no_action_needed' | 'false_report' | 'unable_to_locate' | 'other';
export interface GeoPoint { type: 'Point'; coordinates: [number, number] }
export interface Media { kind: 'image' | 'video' | 'audio'; publicId: string; secureUrl: string; format?: string; bytes?: number; durationSeconds?: number }
export interface TimelineEntry { id: string; type: string; author?: { role: Role; id?: string }; fromStatus?: string; toStatus?: string; note?: string; visibility: 'internal' | 'reporter'; createdAt: string }
export type AssignmentStatus = 'assigned' | 'acknowledged' | 'declined' | 'completed' | 'reassigned' | 'cancelled';
export interface CaseAssignment { id: string; officerId: string; officerName?: string; badgeNumber?: string; role: 'primary' | 'support'; status: AssignmentStatus; assignedAt: string; acknowledgedAt?: string; declinedReason?: string }

export interface PoliceCase {
  id: string;
  caseNumber: string;
  stationId: string;
  source: 'citizen_report' | 'sos' | 'government_request' | 'dispatcher_created';
  category: string;
  priority: Priority;
  status: CaseStatus;
  isSos: boolean;
  reporterPseudonym?: string;
  description: string;
  incidentLocation: GeoPoint;
  accuracyMeters?: number;
  locationSource: string;
  address?: string;
  media: Media[];
  ackDeadlineAt?: string;
  resolvedAt?: string;
  outcomeCode?: OutcomeCode;
  createdAt: string;
  updatedAt: string;
  assignments?: CaseAssignment[];
  timeline?: TimelineEntry[];
}
export interface MyAssignment { assignment: CaseAssignment; case: PoliceCase }

export interface Officer {
  id: string;
  displayName: string;
  badgeNumber: string;
  rank?: string;
  stationIds: string[];
  dutyStatus: 'on_duty' | 'off_duty' | 'on_leave';
  activeAssignments: number;
  available: boolean;
  lastLocation?: GeoPoint;
  lastLocationAt?: string;
}

export interface Tracking {
  caseId: string;
  caseNumber: string;
  caseStatus: CaseStatus;
  incidentLocation: GeoPoint;
  officers: { officerId: string; displayName: string; badgeNumber: string; role: 'primary' | 'support'; assignmentStatus: AssignmentStatus; dutyStatus: Officer['dutyStatus']; location?: GeoPoint; locationAt?: string; locationAgeSeconds?: number; stale: boolean }[];
  policy: string;
  retrievedAt: string;
}

export interface OfficerAssignment { id: string; role: 'primary' | 'support'; status: AssignmentStatus; assignedAt: string; acknowledgedAt?: string; completedAt?: string; declinedReason?: string; case: { id: string; caseNumber: string; category: string; priority: Priority; status: CaseStatus; isSos: boolean } }

export interface PoliceStats {
  cases: { total: number; pending: number; underVerification: number; verified: number; assigned: number; inProgress: number; resolved: number; completed: number; rejected: number; other: number; openSos: number; byStatus: Record<string, number> };
  casesPerDay: { date: string; count: number }[];
  officers: { total: number; onDuty: number; available: number };
  generatedAt: string;
}

export interface Station { id: string; name: string; code: string; districtCode: string; location: GeoPoint; status: string; phone?: string }
export interface Staff { id: string; role: Role; displayName: string; email: string; status: 'active' | 'disabled' | 'suspended'; mustChangePassword: boolean; lastLoginAt?: string; createdAt: string; police?: { stationIds: string[]; badgeNumber: string; rank?: string; dutyStatus: string } }
export interface RevealedContact { displayName: string; phone?: string; email?: string; language: 'ne' | 'en' }
export interface AuditEntry { id: string; action: string; actor?: { id: string; role: Role }; target?: { type: string; id: string }; summary?: string; outcome: 'success' | 'failure' | 'denied'; ip?: string; requestId?: string; createdAt: string }
