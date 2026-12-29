import type { IconName } from '@/components/Icon';
import type { DisasterCategory, PoliceCategory, ReportKind } from '@/api';
import type { TranslationKey } from '@/i18n';

/**
 * The categories citizens choose from, and the backend category each one is sent as.
 *
 * The backend vocabulary (disasterReport.model.ts, policeCase.model.ts) is wider than what the
 * app offers; the mapping lives here so it is visible and testable in one place.
 *
 * ROBBERY: the backend has no `robbery` category. It is sent as `assault` (violent crime), not
 * `theft`, so a robbery is never triaged as a property-only offence. If the backend adds
 * `robbery`, change `apiCategory` below — nothing else needs to move.
 */

export interface CategoryOption<C extends string> {
  id: string;
  apiCategory: C;
  labelKey: TranslationKey;
  descriptionKey: TranslationKey;
  icon: IconName;
}

export const DISASTER_OPTIONS: readonly CategoryOption<DisasterCategory>[] = [
  { id: 'flood', apiCategory: 'flood', labelKey: 'category.flood', descriptionKey: 'category.desc.flood', icon: 'water' },
  { id: 'landslide', apiCategory: 'landslide', labelKey: 'category.landslide', descriptionKey: 'category.desc.landslide', icon: 'trending-down' },
  { id: 'earthquake', apiCategory: 'earthquake', labelKey: 'category.earthquake', descriptionKey: 'category.desc.earthquake', icon: 'pulse' },
  { id: 'fire', apiCategory: 'fire', labelKey: 'category.fire', descriptionKey: 'category.desc.fire', icon: 'flame' },
  { id: 'otherNatural', apiCategory: 'other', labelKey: 'category.otherNatural', descriptionKey: 'category.desc.otherNatural', icon: 'thunderstorm' },
];

export const POLICE_OPTIONS: readonly CategoryOption<PoliceCategory>[] = [
  { id: 'roadAccident', apiCategory: 'traffic_accident', labelKey: 'category.traffic_accident', descriptionKey: 'category.desc.traffic_accident', icon: 'car' },
  { id: 'theft', apiCategory: 'theft', labelKey: 'category.theft', descriptionKey: 'category.desc.theft', icon: 'bag-remove' },
  { id: 'robbery', apiCategory: 'assault', labelKey: 'category.robbery', descriptionKey: 'category.desc.assault', icon: 'hand-left' },
  { id: 'harassment', apiCategory: 'harassment', labelKey: 'category.harassment', descriptionKey: 'category.desc.harassment', icon: 'megaphone' },
  { id: 'otherEmergency', apiCategory: 'other', labelKey: 'category.otherEmergency', descriptionKey: 'category.desc.otherEmergency', icon: 'shield' },
];

export const optionsFor = (kind: ReportKind) => (kind === 'disaster' ? DISASTER_OPTIONS : POLICE_OPTIONS);

export function findOption(kind: ReportKind, id: string | null): CategoryOption<string> | undefined {
  return id ? (optionsFor(kind) as readonly CategoryOption<string>[]).find((option) => option.id === id) : undefined;
}

const SERVER_LABELS: Partial<Record<string, TranslationKey>> = {
  flood: 'category.flood',
  landslide: 'category.landslide',
  earthquake: 'category.earthquake',
  fire: 'category.fire',
  storm_lightning: 'category.storm_lightning',
  avalanche: 'category.avalanche',
  building_collapse: 'category.building_collapse',
  road_blockage: 'category.road_blockage',
  traffic_accident: 'category.traffic_accident',
  theft: 'category.theft',
  // Robbery is filed as `assault`, so the history shows the honest umbrella label.
  assault: 'category.assault',
  harassment: 'category.harassment',
  domestic_violence: 'category.domestic_violence',
  medical_emergency: 'category.medical_emergency',
  missing_person: 'category.missing_person',
  suspicious_activity: 'category.suspicious_activity',
  disaster_support: 'category.disaster_support',
};

/** Label for a category as stored on the server (including values this app never sends). */
export function categoryLabelKey(kind: ReportKind, apiCategory: string): TranslationKey {
  if (apiCategory === 'other') return kind === 'disaster' ? 'category.otherNatural' : 'category.otherEmergency';
  return SERVER_LABELS[apiCategory] ?? 'category.other';
}

export function categoryIcon(kind: ReportKind, apiCategory: string): IconName {
  const match = (optionsFor(kind) as readonly CategoryOption<string>[]).find((option) => option.apiCategory === apiCategory);
  return match?.icon ?? (kind === 'disaster' ? 'alert-circle' : 'shield');
}
