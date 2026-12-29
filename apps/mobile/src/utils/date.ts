import type { Language } from '@/i18n';

const LOCALES: Record<Language, string> = { en: 'en-GB', ne: 'ne-NP' };

function format(date: Date, language: Language, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat(LOCALES[language], options).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-GB', options).format(date);
  }
}

/** "29 Dec 2026, 10:15" in the user's language. Returns "" for an unparseable value. */
export function formatDateTime(iso: string, language: Language): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return format(date, language, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatDate(iso: string, language: Language): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return format(date, language, { day: 'numeric', month: 'short', year: 'numeric' });
}

export type RelativeUnit = { unit: 'justNow' } | { unit: 'minutes' | 'hours' | 'days'; value: number };

/** Coarse "x ago" bucket; the caller turns it into translated text. */
export function relativeBucket(iso: string, now: Date = new Date()): RelativeUnit | null {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;
  const seconds = Math.max(0, Math.round((now.getTime() - then) / 1000));
  if (seconds < 60) return { unit: 'justNow' };
  if (seconds < 3600) return { unit: 'minutes', value: Math.floor(seconds / 60) };
  if (seconds < 86_400) return { unit: 'hours', value: Math.floor(seconds / 3600) };
  return { unit: 'days', value: Math.floor(seconds / 86_400) };
}
