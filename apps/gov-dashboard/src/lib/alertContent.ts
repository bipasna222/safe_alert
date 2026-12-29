/** Alert message content: pure rules shared by the composer, the update form and tests. */
import type { Alert, AlertLevel, AlertRecord, Localized } from '../api/types';

export interface Content { level: AlertLevel; titleEn: string; titleNe: string; bodyEn: string; bodyNe: string; instrEn: string; instrNe: string }
export const emptyContent: Content = { level: 'advisory', titleEn: '', titleNe: '', bodyEn: '', bodyNe: '', instrEn: '', instrNe: '' };
export const loc = (en: string, ne: string): Localized => ({ en: en.trim(), ...(ne.trim() ? { ne: ne.trim() } : {}) });
export const len = (s: string, min: number, max: number) => s.trim().length === 0 || (s.trim().length >= min && s.trim().length <= max);

/** Field-level problems, mirroring the API's rules (it re-checks everything). */
export function contentProblems(c: Content): Partial<Record<keyof Content, string>> {
  const p: Partial<Record<keyof Content, string>> = {};
  if (c.titleEn.trim().length < 2) p.titleEn = 'An English headline is required (2–120 characters).';
  else if (!len(c.titleEn, 2, 120)) p.titleEn = '2–120 characters.';
  if (!len(c.titleNe, 2, 120)) p.titleNe = '2–120 characters.';
  if (c.bodyEn.trim().length < 2) p.bodyEn = 'An English message is required (2–500 characters).';
  else if (!len(c.bodyEn, 2, 500)) p.bodyEn = '2–500 characters.';
  if (!len(c.bodyNe, 2, 500)) p.bodyNe = '2–500 characters.';
  if (!len(c.instrEn, 2, 1000)) p.instrEn = '2–1000 characters.';
  if (!len(c.instrNe, 2, 1000)) p.instrNe = '2–1000 characters.';
  if (!c.instrEn.trim() && c.instrNe.trim()) p.instrEn = 'Add English instructions too.';
  return p;
}

/**
 * The content now in force: the latest update, else the original. The server builds an update
 * from the ORIGINAL plus the fields sent, so the dashboard always sends the complete content
 * (see `updateBody`) — otherwise a later update would silently undo an earlier one.
 */
export function currentContent(alert: Alert): Content {
  const updates = (alert.history ?? []).filter((h) => h.kind === 'update');
  const r: AlertRecord = updates[updates.length - 1] ?? alert;
  return { level: r.level, titleEn: r.title.en, titleNe: r.title.ne ?? '', bodyEn: r.body.en, bodyNe: r.body.ne ?? '', instrEn: r.instructions?.en ?? '', instrNe: r.instructions?.ne ?? '' };
}

export const sameContent = (a: Content, b: Content) => JSON.stringify(a) === JSON.stringify(b);

/** Full replacement content for `POST /gov/alerts/:id/update`. */
export function updateBody(draft: Content, current: Content) {
  return {
    ...(draft.level !== current.level ? { level: draft.level } : {}),
    title: loc(draft.titleEn, draft.titleNe),
    body: loc(draft.bodyEn, draft.bodyNe),
    ...(draft.instrEn.trim() ? { instructions: loc(draft.instrEn, draft.instrNe) } : {}),
    ...(draft.level === 'critical' ? { confirm: true } : {}),
  };
}

