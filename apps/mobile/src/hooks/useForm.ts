import { useCallback, useState } from 'react';
import type { Translate, TranslationKey } from '@/i18n';
import { en } from '@/i18n/en';
import type { FieldErrors } from '@/utils/validation';

/** Minimal controlled-form state: values, per-field errors and the last submit error. */
export function useForm<T extends Record<string, string>>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const [errors, setErrors] = useState<FieldErrors<Extract<keyof T, string>>>({});
  const [submitError, setSubmitError] = useState<unknown>(null);

  const set = useCallback(
    (field: Extract<keyof T, string>) => (value: string) => {
      setValues((current) => ({ ...current, [field]: value }));
      setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
    },
    [],
  );

  return { values, setValues, set, errors, setErrors, submitError, setSubmitError };
}

/** Field errors are translation keys, or server text when the server had something more specific. */
export function translateMessage(t: Translate, message: string | undefined): string | undefined {
  if (!message) return undefined;
  return message in en ? t(message as TranslationKey) : message;
}
