import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useState } from 'react';
import { apiFieldErrors, errorMessageKey } from '@/api/errors';
import { api } from '@/api';
import { Banner, Button, Screen, TextField, useToast } from '@/components';
import { translateMessage, useForm } from '@/hooks/useForm';
import { useT } from '@/i18n';
import type { RootStackParamList } from '@/navigation/types';
import { forgotSchema, resetSchema, validate } from '@/utils/validation';
import { AuthHeader } from './AuthHeader';

export function ForgotPasswordScreen({ navigation, route }: NativeStackScreenProps<RootStackParamList, 'ForgotPassword'>) {
  const t = useT();
  const form = useForm({ identifier: route.params?.identifier ?? '' });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async () => {
    const result = validate(forgotSchema, form.values);
    if (!result.ok) {
      form.setErrors(result.errors);
      return;
    }
    setBusy(true);
    form.setSubmitError(null);
    try {
      await api.auth.forgotPassword(result.data.identifier);
      setSent(true);
    } catch (error) {
      form.setSubmitError(error);
    } finally {
      setBusy(false);
    }
  };

  const toReset = () => navigation.navigate('ResetPassword', { identifier: form.values.identifier });

  return (
    <Screen testID="forgot-screen">
      <AuthHeader title={t('auth.forgot.title')} subtitle={t('auth.forgot.subtitle')} />
      {form.submitError ? <Banner tone="danger" message={t(errorMessageKey(form.submitError))} /> : null}
      {sent ? <Banner tone="success" message={t('auth.forgot.sent')} testID="forgot-sent" /> : null}
      <TextField
        testID="forgot-identifier"
        label={t('auth.login.identifier')}
        value={form.values.identifier}
        onChangeText={form.set('identifier')}
        error={translateMessage(t, form.errors.identifier)}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
      />
      {sent ? (
        <Button label={t('common.continue')} onPress={toReset} testID="forgot-continue" />
      ) : (
        <>
          <Button label={t('auth.forgot.submit')} onPress={() => void submit()} loading={busy} testID="forgot-submit" />
          <Button label={t('auth.forgot.haveCode')} variant="ghost" onPress={toReset} />
        </>
      )}
    </Screen>
  );
}

export function ResetPasswordScreen({ navigation, route }: NativeStackScreenProps<RootStackParamList, 'ResetPassword'>) {
  const t = useT();
  const toast = useToast();
  const form = useForm({ identifier: route.params?.identifier ?? '', code: '', newPassword: '', confirmPassword: '' });
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const result = validate(resetSchema, form.values);
    if (!result.ok) {
      form.setErrors(result.errors);
      return;
    }
    setBusy(true);
    form.setSubmitError(null);
    try {
      await api.auth.resetPassword(result.data.identifier, result.data.code, result.data.newPassword);
      toast.show(t('auth.reset.done'), { tone: 'success' });
      navigation.navigate('Login');
    } catch (error) {
      const fieldErrors = apiFieldErrors(error);
      if (Object.keys(fieldErrors).length > 0) form.setErrors(fieldErrors);
      else form.setSubmitError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="reset-screen">
      <AuthHeader title={t('auth.reset.title')} />
      {form.submitError ? <Banner tone="danger" message={t(errorMessageKey(form.submitError))} /> : null}
      <TextField
        label={t('auth.login.identifier')}
        value={form.values.identifier}
        onChangeText={form.set('identifier')}
        error={translateMessage(t, form.errors.identifier)}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <TextField
        testID="reset-code"
        label={t('auth.reset.code')}
        value={form.values.code}
        onChangeText={form.set('code')}
        error={translateMessage(t, form.errors.code)}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
      />
      <TextField
        label={t('auth.reset.newPassword')}
        hint={t('auth.register.passwordHint')}
        value={form.values.newPassword}
        onChangeText={form.set('newPassword')}
        error={translateMessage(t, form.errors.newPassword)}
        secureToggle
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
      />
      <TextField
        label={t('auth.register.confirm')}
        value={form.values.confirmPassword}
        onChangeText={form.set('confirmPassword')}
        error={translateMessage(t, form.errors.confirmPassword)}
        secureToggle
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
      />
      <Button label={t('auth.reset.submit')} onPress={() => void submit()} loading={busy} testID="reset-submit" />
    </Screen>
  );
}
