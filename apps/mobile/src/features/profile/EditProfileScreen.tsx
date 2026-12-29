import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useState } from 'react';
import { api } from '@/api';
import { apiFieldErrors, errorMessageKey } from '@/api/errors';
import { useAuth } from '@/auth/AuthProvider';
import { Banner, Button, Screen, TextField, useToast } from '@/components';
import { LIMITS } from '@/config/limits';
import { translateMessage, useForm } from '@/hooks/useForm';
import { useT } from '@/i18n';
import type { RootStackParamList } from '@/navigation/types';
import { profileSchema, validate } from '@/utils/validation';

export function EditProfileScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'EditProfile'>) {
  const t = useT();
  const toast = useToast();
  const { user, setUser } = useAuth();
  const form = useForm({ displayName: user?.displayName ?? '' });
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const result = validate(profileSchema, form.values);
    if (!result.ok) {
      form.setErrors(result.errors);
      return;
    }
    setBusy(true);
    form.setSubmitError(null);
    try {
      setUser(await api.profile.update({ displayName: result.data.displayName }));
      toast.show(t('profile.edit.saved'), { tone: 'success' });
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
    <Screen testID="edit-profile-screen" footer={<Button label={t('common.save')} onPress={() => void save()} loading={busy} testID="edit-profile-save" />}>
      {form.submitError ? <Banner tone="danger" message={t(errorMessageKey(form.submitError))} /> : null}
      <TextField
        testID="edit-profile-name"
        label={t('profile.name')}
        value={form.values.displayName}
        onChangeText={form.set('displayName')}
        error={translateMessage(t, form.errors.displayName)}
        maxLength={LIMITS.displayNameMax}
        autoComplete="name"
      />
      <Banner tone="neutral" message={t('profile.edit.contactNote')} />
    </Screen>
  );
}
