import type { IconName } from '@/components/Icon';
import type { TranslationKey } from '@/i18n';
import type { SafetyTopic } from '@/navigation/types';

/**
 * General guidance, written conservatively from widely published civil-protection advice.
 * It must be reviewed by the relevant authority (and the Nepali text by a native speaker)
 * before release; it never overrides instructions from local authorities.
 */

export interface SafetyTopicContent {
  id: SafetyTopic;
  titleKey: TranslationKey;
  icon: IconName;
  tips: TranslationKey[];
}

export const SAFETY_TOPICS: readonly SafetyTopicContent[] = [
  { id: 'flood', titleKey: 'safety.topic.flood', icon: 'water', tips: ['safety.tips.flood.1', 'safety.tips.flood.2', 'safety.tips.flood.3', 'safety.tips.flood.4', 'safety.tips.flood.5'] },
  { id: 'landslide', titleKey: 'safety.topic.landslide', icon: 'trending-down', tips: ['safety.tips.landslide.1', 'safety.tips.landslide.2', 'safety.tips.landslide.3', 'safety.tips.landslide.4'] },
  { id: 'earthquake', titleKey: 'safety.topic.earthquake', icon: 'pulse', tips: ['safety.tips.earthquake.1', 'safety.tips.earthquake.2', 'safety.tips.earthquake.3', 'safety.tips.earthquake.4'] },
  { id: 'fire', titleKey: 'safety.topic.fire', icon: 'flame', tips: ['safety.tips.fire.1', 'safety.tips.fire.2', 'safety.tips.fire.3', 'safety.tips.fire.4'] },
  { id: 'road', titleKey: 'safety.topic.road', icon: 'car', tips: ['safety.tips.road.1', 'safety.tips.road.2', 'safety.tips.road.3', 'safety.tips.road.4'] },
  { id: 'crime', titleKey: 'safety.topic.crime', icon: 'shield', tips: ['safety.tips.crime.1', 'safety.tips.crime.2', 'safety.tips.crime.3', 'safety.tips.crime.4'] },
  { id: 'other', titleKey: 'safety.topic.other', icon: 'thunderstorm', tips: ['safety.tips.other.1', 'safety.tips.other.2', 'safety.tips.other.3'] },
];

/** Backend hazard / category → guidance topic. */
export function topicForHazard(hazard: string | undefined): SafetyTopic {
  switch (hazard) {
    case 'flood':
    case 'landslide':
    case 'earthquake':
    case 'fire':
      return hazard;
    case 'road_blockage':
    case 'traffic_accident':
      return 'road';
    default:
      return 'other';
  }
}

export const topicContent = (id: SafetyTopic): SafetyTopicContent => SAFETY_TOPICS.find((topic) => topic.id === id) ?? SAFETY_TOPICS[SAFETY_TOPICS.length - 1]!;
