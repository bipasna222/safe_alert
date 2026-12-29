import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { errorMessageKey } from '@/api/errors';
import { useAuth } from '@/auth/AuthProvider';
import { AppText, Banner, Button, EmergencyCallCard, Screen, TextField } from '@/components';
import type { TextFieldHandle } from '@/components/TextField';
import { translateMessage, useForm } from '@/hooks/useForm';
import { useT } from '@/i18n';
import type { RootStackParamList } from '@/navigation/types';
import { spacing } from '@/theme';
import { loginSchema, validate } from '@/utils/validation';
import { AuthHeader } from './AuthHeader';

type Props = NativeStackScreenProps<RootStackParamList, 'Login'>;

export function LoginScreen({ navigation }: Props) {
  const t = useT();
  const { signIn, notice, clearNotice } = useAuth();
  const form = useForm({ identifier: '', password: '' });
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<TextFieldHandle>(null);

  // The "session ended" notice is shown once, then forgotten.
  useEffect(() => () => clearNotice(), [clearNotice]);

  const submit = async () => {
    const result = validate(loginSchema, form.values);
    if (!result.ok) {
      form.setErrors(result.errors);
      return;
    }
    setBusy(true);
    form.setSubmitError(null);
    try {
      await signIn(result.data.identifier, result.data.password);
    } catch (error) {
      form.setSubmitError(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="login-screen" edges={['top', 'bottom', 'left', 'right']}>
      <AuthHeader title={t('auth.login.title')} subtitle={t('auth.login.subtitle')} />
      {notice === 'sessionExpired' ? <Banner tone="warning" message={t('errors.sessionExpired')} testID="session-expired-banner" /> : null}
      {form.submitError ? <Banner tone="danger" message={t(errorMessageKey(form.submitError))} testID="login-error" /> : null}
      <TextField
        testID="login-identifier"
        label={t('auth.login.identifier')}
        value={form.values.identifier}
        onChangeText={form.set('identifier')}
        error={translateMessage(t, form.errors.identifier)}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        textContentType="username"
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
      />
      <TextField
        ref={passwordRef}
        testID="login-password"
        label={t('auth.login.password')}
        value={form.values.password}
        onChangeText={form.set('password')}
        error={translateMessage(t, form.errors.password)}
        secureToggle
        autoCapitalize="none"
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
      />
      <Button label={t('auth.login.submit')} onPress={() => void submit()} loading={busy} testID="login-submit" />
      <Button
        label={t('auth.login.forgot')}
        variant="ghost"
        onPress={() => navigation.navigate('ForgotPassword', form.values.identifier ? { identifier: form.values.identifier } : undefined)}
        testID="login-forgot"
      />
      <View style={styles.row}>
        <AppText color="textMuted">{t('auth.login.noAccount')}</AppText>
        <Button label={t('auth.login.createAccount')} variant="secondary" onPress={() => navigation.navigate('Register')} testID="login-register" />
      </View>
      <EmergencyCallCard compact />
    </Screen>
  );
}

const styles = StyleSheet.create({ row: { gap: spacing.sm, marginTop: spacing.sm } });
