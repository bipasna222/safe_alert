import { forwardRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { useT } from '@/i18n';
import { MIN_TOUCH, radius, spacing, typography, useTheme } from '@/theme';
import { AppText } from './AppText';
import { Icon } from './Icon';

export interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  label: string;
  /** Already translated. */
  error?: string | undefined;
  hint?: string;
  optional?: boolean;
  /** Adds a show/hide toggle for passwords. */
  secureToggle?: boolean;
  showCounter?: boolean;
}

/** The handle a `ref` on TextField receives (focus, blur, clear). */
export type TextFieldHandle = ComponentRef<typeof TextInput>;

export const TextField = forwardRef<TextFieldHandle, TextFieldProps>(function TextField(
  { label, error, hint, optional, secureToggle, showCounter, multiline, maxLength, value, testID, onFocus, onBlur, secureTextEntry, ...inputProps },
  ref,
) {
  const { colors } = useTheme();
  const t = useT();
  const [hidden, setHidden] = useState(true);
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.danger : focused ? colors.focus : colors.border;
  const fullLabel = optional ? `${label} (${t('common.optional')})` : label;

  return (
    <View style={styles.wrapper}>
      <AppText variant="label" nativeID={testID ? `${testID}-label` : undefined}>
        {fullLabel}
      </AppText>
      <View style={[styles.inputRow, { borderColor, backgroundColor: colors.surface, borderWidth: focused || error ? 2 : 1.5 }]}>
        <TextInput
          ref={ref}
          testID={testID}
          value={value}
          multiline={multiline}
          maxLength={maxLength}
          secureTextEntry={secureToggle ? hidden : secureTextEntry}
          accessibilityLabel={fullLabel}
          accessibilityHint={error ?? hint}
          accessibilityState={{ disabled: inputProps.editable === false }}
          placeholderTextColor={colors.textMuted}
          maxFontSizeMultiplier={2}
          style={[typography.body, styles.input, multiline ? styles.multiline : null, { color: colors.text }]}
          {...inputProps}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
        />
        {secureToggle ? (
          <Pressable
            onPress={() => setHidden((value) => !value)}
            accessibilityRole="button"
            accessibilityLabel={hidden ? t('auth.showPassword') : t('auth.hidePassword')}
            hitSlop={8}
            style={styles.toggle}
          >
            <Icon name={hidden ? 'eye-outline' : 'eye-off-outline'} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.footer}>
        {error ? (
          <View style={styles.errorRow} accessibilityLiveRegion="polite">
            <Icon name="alert-circle" size={16} color={colors.danger} />
            <AppText variant="caption" color="danger" style={styles.flex} accessibilityRole="alert">
              {error}
            </AppText>
          </View>
        ) : hint ? (
          <AppText variant="caption" color="textMuted" style={styles.flex}>
            {hint}
          </AppText>
        ) : (
          <View style={styles.flex} />
        )}
        {showCounter && maxLength ? (
          <AppText variant="caption" color="textMuted" accessibilityLabel={`${String(value ?? '').length} / ${maxLength}`}>
            {t('report.details.counter', { count: String(value ?? '').length, max: maxLength })}
          </AppText>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: { gap: spacing.xs },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.md, minHeight: MIN_TOUCH + 4 },
  input: { flex: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  multiline: { minHeight: 132, textAlignVertical: 'top' },
  toggle: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  footer: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, minHeight: 18 },
  errorRow: { flex: 1, flexDirection: 'row', gap: spacing.xs, alignItems: 'flex-start' },
  flex: { flex: 1 },
});
