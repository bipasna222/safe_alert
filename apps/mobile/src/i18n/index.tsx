import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { prefs } from '@/utils/storage';
import { en, type TranslationKey } from './en';
import { ne } from './ne';

export type Language = 'en' | 'ne';
export type { TranslationKey };
export type TranslateVars = Record<string, string | number>;
export type Translate = (key: TranslationKey, vars?: TranslateVars) => string;

const dictionaries: Record<Language, Record<TranslationKey, string>> = { en, ne };

export function translate(language: Language, key: TranslationKey, vars?: TranslateVars): string {
  const template = dictionaries[language][key] ?? en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

/** Narrow an unknown server string to a translation key with a safe fallback. */
export function keyOr(candidate: string, fallback: TranslationKey): TranslationKey {
  return (candidate in en ? candidate : fallback) as TranslationKey;
}

interface I18nValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: Translate;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children, initialLanguage }: { children: ReactNode; initialLanguage?: Language }) {
  const [language, setLanguageState] = useState<Language>(initialLanguage ?? 'en');

  useEffect(() => {
    if (initialLanguage) return;
    let active = true;
    void prefs.getLanguage().then((stored) => {
      if (active && stored) setLanguageState(stored);
    });
    return () => {
      active = false;
    };
  }, [initialLanguage]);

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
    void prefs.setLanguage(next);
  }, []);

  const t = useCallback<Translate>((key, vars) => translate(language, key, vars), [language]);
  const value = useMemo(() => ({ language, setLanguage, t }), [language, setLanguage, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside <I18nProvider>');
  return value;
}

export const useT = (): Translate => useI18n().t;
