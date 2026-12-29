import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { apiFieldErrors, errorMessageKey, isApiError } from '@/api/errors';
import { useAuth } from '@/auth/AuthProvider';
import { AppText, Banner, Button, Screen, TextField } from '@/components';
import type { TextFieldHandle } from '@/components/TextField';
import { LIMITS } from '@/config/limits';
import { translateMessage, useForm } from '@/hooks/useForm';
import { useI18n } from '@/i18n';
import type { RootStackParamList } from '@/navigation/types';
import { spacing } from '@/theme';
import { normalizePhone, registerSchema, validate } from '@/utils/validation';
import { AuthHeader } from './AuthHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'Register'>;

export function RegisterScreen({ navigation }: Props) {
  const { t, language } = useI18n();
  const { register } = useAuth();
  const form = useForm({ displayName: '', phone: '', email: '', password: '', confirmPassword: '' });
  const [busy, setBusy] = useState(false);
  const phoneRef = useRef<TextFieldHandle>(null);
  const emailRef = useRef<TextFieldHandle>(null);
  const passwordRef = useRef<TextFieldHandle>(null);
  const confirmRef = useRef<TextFieldHandle>(null);

  const submit = async () => {
    const result = validate(registerSchema, form.values);
    if (!result.ok) {
      form.setErrors(result.errors);
      return;
    }
    setBusy(true);
    form.setSubmitError(null);
    try {
      const { displayName, phone, email, password } = result.data;
      await register({ displayName, phone: normalizePhone(phone), password, language, ...(email ? { email } : {}) });
    } catch (error) {
      if (isApiError(error, 'DUPLICATE_RESOURCE')) {
        const fields = (error.details as { fields?: string[] } | undefined)?.fields ?? [];
        form.setErrors(fields.includes('email') ? { email: 'errors.duplicateAccount' } : { phone: 'errors.duplicateAccount' });
      } else {
        const fieldErrors = apiFieldErrors(error);
        if (Object.keys(fieldErrors).length > 0) form.setErrors(fieldErrors);
        else form.setSubmitError(error);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="register-screen">
      <AuthHeader title={t('auth.register.title')} subtitle={t('auth.register.subtitle')} />
      {form.submitError ? <Banner tone="danger" message={t(errorMessageKey(form.submitError))} testID="register-error" /> : null}
      <TextField
        testID="register-name"
        label={t('auth.register.name')}
        value={form.values.displayName}
        onChangeText={form.set('displayName')}
        error={translateMessage(t, form.errors.displayName)}
        autoComplete="name"
        textContentType="name"
        maxLength={LIMITS.displayNameMax}
        returnKeyType="next"
        onSubmitEditing={() => phoneRef.current?.focus()}
      />
      <TextField
        ref={phoneRef}
        testID="register-phone"
        label={t('auth.register.phone')}
        hint={t('auth.register.phoneHint')}
        value={form.values.phone}
        onChangeText={form.set('phone')}
        error={translateMessage(t, form.errors.phone)}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        returnKeyType="next"
        onSubmitEditing={() => emailRef.current?.focus()}
      />
      <TextField
        ref={emailRef}
        testID="register-email"
        label={t('auth.register.email')}
        optional
        value={form.values.email}
        onChangeText={form.set('email')}
        error={translateMessage(t, form.errors.email)}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        textContentType="emailAddress"
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
      />
      <TextField
        ref={passwordRef}
        testID="register-password"
        label={t('auth.register.password')}
        hint={t('auth.register.passwordHint')}
        value={form.values.password}
        onChangeText={form.set('password')}
        error={translateMessage(t, form.errors.password)}
        secureToggle
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="next"
        onSubmitEditing={() => confirmRef.current?.focus()}
      />
      <TextField
        ref={confirmRef}
        testID="register-confirm"
        label={t('auth.register.confirm')}
        value={form.values.confirmPassword}
        onChangeText={form.set('confirmPassword')}
        error={translateMessage(t, form.errors.confirmPassword)}
        secureToggle
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
      />
      <Banner tone="info" icon="eye-off" message={t('auth.register.privacy', { example: 'Citizen-9F3A1C0B27' })} />
      <Button label={t('auth.register.submit')} onPress={() => void submit()} loading={busy} testID="register-submit" />
      <View style={styles.row}>
        <AppText color="textMuted">{t('auth.register.haveAccount')}</AppText>
        <Button label={t('auth.register.signIn')} variant="ghost" onPress={() => navigation.navigate('Login')} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ row: { gap: spacing.xs } });
