import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useState } from 'react';
import { api } from '@/api';
import { apiFieldErrors, errorMessageKey } from '@/api/errors';
import { Banner, Button, Screen, TextField, useToast } from '@/components';
import { translateMessage, useForm } from '@/hooks/useForm';
import { useT } from '@/i18n';
import type { RootStackParamList } from '@/navigation/types';
import { changePasswordSchema, validate } from '@/utils/validation';

export function ChangePasswordScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'ChangePassword'>) {
  const t = useT();
  const toast = useToast();
  const form = useForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const result = validate(changePasswordSchema, form.values);
    if (!result.ok) {
      form.setErrors(result.errors);
      return;
    }
    setBusy(true);
    form.setSubmitError(null);
    try {
      await api.auth.changePassword(result.data.currentPassword, result.data.newPassword);
      toast.show(t('profile.changePassword.done'), { tone: 'success' });
      navigation.goBack();
    } catch (error) {
      const fields = apiFieldErrors(error);
      if (Object.keys(fields).length > 0) form.setErrors(fields);
      else form.setSubmitError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      testID="change-password-screen"
      footer={<Button label={t('profile.changePassword.submit')} onPress={() => void submit()} loading={busy} testID="change-password-submit" />}
    >
      {form.submitError ? <Banner tone="danger" message={t(errorMessageKey(form.submitError))} /> : null}
      <TextField
        testID="current-password"
        label={t('profile.changePassword.current')}
        value={form.values.currentPassword}
        onChangeText={form.set('currentPassword')}
        error={translateMessage(t, form.errors.currentPassword)}
        secureToggle
        autoCapitalize="none"
        autoComplete="current-password"
        textContentType="password"
      />
      <TextField
        testID="new-password"
        label={t('profile.changePassword.new')}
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
        testID="confirm-password"
        label={t('auth.register.confirm')}
        value={form.values.confirmPassword}
        onChangeText={form.set('confirmPassword')}
        error={translateMessage(t, form.errors.confirmPassword)}
        secureToggle
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
      />
    </Screen>
  );
}
