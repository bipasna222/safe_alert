import { descriptionSchema, isValidPhone, loginSchema, normalizePhone, registerSchema, resetSchema, validate } from './validation';

describe('phone numbers (mirrors the backend)', () => {
  it.each([
    ['9841234567', '+9779841234567'],
    ['984-123-4567', '+9779841234567'],
    ['+977 984 1234567', '+9779841234567'],
    ['00977 9841234567', '+9779841234567'],
  ])('%s → %s', (raw, normalized) => {
    expect(normalizePhone(raw)).toBe(normalized);
    expect(isValidPhone(raw)).toBe(true);
  });
  it('rejects numbers without a country code that are not Nepali mobiles', () => {
    expect(isValidPhone('014123456')).toBe(false);
    expect(isValidPhone('abc')).toBe(false);
  });
});

describe('forms', () => {
  const valid = { displayName: 'Sita Sharma', phone: '9841234567', email: '', password: 'longenough', confirmPassword: 'longenough' };

  it('accepts a valid registration with an empty optional email', () => {
    expect(validate(registerSchema, valid).ok).toBe(true);
  });

  it('reports one translation key per invalid field', () => {
    const result = validate(registerSchema, { ...valid, displayName: 'S', phone: '12', email: 'nope', password: 'short', confirmPassword: 'x' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual({
      displayName: 'errors.nameShort',
      phone: 'errors.phoneInvalid',
      email: 'errors.emailInvalid',
      password: 'errors.passwordShort',
      confirmPassword: 'errors.passwordMismatch',
    });
  });

  it('flags mismatched confirmation on the confirm field', () => {
    const result = validate(registerSchema, { ...valid, confirmPassword: 'different1' });
    expect(result).toEqual({ ok: false, errors: { confirmPassword: 'errors.passwordMismatch' } });
  });

  it('requires a 6-digit reset code', () => {
    const result = validate(resetSchema, { identifier: '9841234567', code: '12a456', newPassword: 'longenough', confirmPassword: 'longenough' });
    expect(result).toEqual({ ok: false, errors: { code: 'errors.codeInvalid' } });
  });

  it('trims the login identifier', () => {
    const result = validate(loginSchema, { identifier: '  user@example.com ', password: 'x' });
    expect(result.ok && result.data.identifier).toBe('user@example.com');
  });

  it('uses the backend minimum description length per report kind', () => {
    expect(descriptionSchema('police').safeParse('abc').success).toBe(true);
    expect(descriptionSchema('disaster').safeParse('abcd').success).toBe(false);
    expect(descriptionSchema('disaster').safeParse('  abcde  ').success).toBe(true);
    expect(descriptionSchema('disaster').safeParse('x'.repeat(2001)).success).toBe(false);
  });
});
