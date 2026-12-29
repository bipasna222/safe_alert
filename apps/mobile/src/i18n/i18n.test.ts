import { en, type TranslationKey } from './en';
import { keyOr, translate } from './index';
import { ne } from './ne';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe('translations', () => {
  it('Nepali has exactly the English keys', () => {
    expect(Object.keys(ne).sort()).toEqual(Object.keys(en).sort());
  });

  it.each(Object.keys(en) as TranslationKey[])('%s keeps the same placeholders in Nepali', (key) => {
    expect(placeholders(ne[key])).toEqual(placeholders(en[key]));
    expect(ne[key].trim()).not.toBe('');
  });

  it('fills placeholders and falls back for unknown dynamic keys', () => {
    expect(translate('en', 'common.call', { number: '100' })).toBe('Call 100');
    expect(translate('ne', 'common.call', { number: '100' })).toBe('100 मा फोन गर्नुहोस्');
    expect(keyOr('status.verified', 'status.unknown')).toBe('status.verified');
    expect(keyOr('status.something_new', 'status.unknown')).toBe('status.unknown');
  });
});
