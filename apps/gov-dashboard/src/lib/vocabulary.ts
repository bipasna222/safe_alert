/** Enumerations shared with the API (apps/backend: disasterReport.model, affectedArea.model, alert.model). */
export const CATEGORIES = ['flood', 'landslide', 'earthquake', 'fire', 'storm_lightning', 'avalanche', 'building_collapse', 'road_blockage', 'other'] as const;
export const REPORT_STATUSES = ['submitted', 'under_review', 'needs_info', 'verified', 'rejected', 'duplicate', 'forwarded', 'resolved', 'cancelled'] as const;
export const SEVERITIES = ['low', 'moderate', 'high', 'severe'] as const;
export const ZONE_FILTERS = ['active', 'draft', 'pending_approval', 'approved', 'lifted', 'superseded'] as const;
export const ALERT_LEVELS = ['critical', 'advisory', 'info'] as const;
