import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { prefs } from '@/utils/storage';

interface OnboardingValue {
  /** `null` while still reading storage. */
  onboarded: boolean | null;
  complete: () => void;
}

const OnboardingContext = createContext<OnboardingValue | null>(null);

export function OnboardingProvider({ children }: { children: ReactNode }) {
  const [onboarded, setOnboarded] = useState<boolean | null>(null);

  useEffect(() => {
    void prefs
      .hasOnboarded()
      .then(setOnboarded)
      .catch(() => setOnboarded(false));
  }, []);

  const complete = useCallback(() => {
    setOnboarded(true);
    void prefs.setOnboarded();
  }, []);

  const value = useMemo(() => ({ onboarded, complete }), [onboarded, complete]);
  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>;
}

export function useOnboarding(): OnboardingValue {
  const value = useContext(OnboardingContext);
  if (!value) throw new Error('useOnboarding must be used inside <OnboardingProvider>');
  return value;
}
