import type { IconName } from '@/components/Icon';
import type { Tone } from '@/components/Banner';
import type { ReportKind } from '@/api';
import { keyOr, type TranslationKey } from '@/i18n';

/**
 * Presentation of the backend's citizen-facing statuses (citizenVocabulary.ts). Unknown values
 * (added on the server later) render as a neutral "Update" rather than breaking.
 */

interface StatusStyle {
  tone: Tone;
  icon: IconName;
}

const STYLES: Record<string, StatusStyle> = {
  received: { tone: 'info', icon: 'mail-open' },
  under_review: { tone: 'info', icon: 'search' },
  more_information_needed: { tone: 'warning', icon: 'help-circle' },
  verified: { tone: 'success', icon: 'checkmark-circle' },
  not_accepted: { tone: 'danger', icon: 'close-circle' },
  merged_with_existing_report: { tone: 'neutral', icon: 'git-merge' },
  forwarded: { tone: 'neutral', icon: 'arrow-redo' },
  cancelled: { tone: 'neutral', icon: 'ban' },
  responder_assigned: { tone: 'info', icon: 'person' },
  responder_on_the_way: { tone: 'info', icon: 'navigate' },
  responder_on_scene: { tone: 'warning', icon: 'location' },
  resolved: { tone: 'success', icon: 'checkmark-circle' },
  closed: { tone: 'neutral', icon: 'lock-closed' },
};

export function statusStyle(status: string): StatusStyle {
  return STYLES[status] ?? { tone: 'neutral', icon: 'ellipse' };
}

export const statusLabelKey = (status: string): TranslationKey => keyOr(`status.${status}`, 'status.unknown');
export const statusDescriptionKey = (status: string): TranslationKey => keyOr(`status.desc.${status}`, 'status.desc.unknown');

/** The usual path of a report. Side exits (cancelled, not accepted…) are shown as the final state. */
export const HAPPY_PATH: Record<ReportKind, readonly string[]> = {
  disaster: ['received', 'under_review', 'verified'],
  police: ['received', 'responder_assigned', 'responder_on_the_way', 'responder_on_scene', 'resolved', 'closed'],
};

export interface ProgressStep {
  status: string;
  state: 'done' | 'current' | 'upcoming';
}

export function progressSteps(kind: ReportKind, status: string): ProgressStep[] {
  const path = HAPPY_PATH[kind];
  // "More information needed" happens during review.
  const effective = kind === 'disaster' && status === 'more_information_needed' ? 'under_review' : status;
  const index = path.indexOf(effective);
  if (index === -1) {
    // Off the happy path: everything up to "received" happened, then the side exit.
    return [
      { status: path[0] ?? 'received', state: 'done' },
      { status, state: 'current' },
    ];
  }
  return path.map((step, i) => ({
    status: step,
    state: i < index ? 'done' : i === index ? (isTerminal(kind, status) ? 'done' : 'current') : 'upcoming',
  }));
}

const TERMINAL: Record<ReportKind, ReadonlySet<string>> = {
  disaster: new Set(['verified', 'not_accepted', 'merged_with_existing_report', 'forwarded', 'cancelled']),
  police: new Set(['closed', 'not_accepted']),
};

/** No further change is expected, so the screen stops polling. */
export const isTerminal = (kind: ReportKind, status: string): boolean => TERMINAL[kind].has(status);
