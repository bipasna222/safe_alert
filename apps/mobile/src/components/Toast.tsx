import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MAX_CONTENT_WIDTH, radius, spacing, useTheme } from '@/theme';
import { AppText } from './AppText';
import { toneColors, type Tone } from './Banner';
import { Icon } from './Icon';

interface ToastMessage {
  id: number;
  message: string;
  tone: Tone;
  action?: { label: string; onPress: () => void };
}

interface ToastValue {
  show: (message: string, options?: { tone?: Tone; action?: ToastMessage['action'] }) => void;
}

const ToastContext = createContext<ToastValue | null>(null);
const DURATION_MS = 5000;

/** Short, non-blocking confirmations and foreground notifications. Always announced to screen readers. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const counter = useRef(0);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  const show = useCallback<ToastValue['show']>((message, options = {}) => {
    counter.current += 1;
    setToast({ id: counter.current, message, tone: options.tone ?? 'neutral', ...(options.action ? { action: options.action } : {}) });
    AccessibilityInfo.announceForAccessibility(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast((current) => (current?.id === toast.id ? null : current)), DURATION_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const value = useMemo(() => ({ show }), [show]);
  const tone = toast ? toneColors(toast.tone) : null;

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast && tone ? (
        <View pointerEvents="box-none" style={[styles.host, { top: insets.top + spacing.sm }]}>
          <Pressable
            testID="toast"
            onPress={() => {
              toast.action?.onPress();
              setToast(null);
            }}
            accessibilityRole={toast.action ? 'button' : 'text'}
            accessibilityLabel={toast.message}
            style={[styles.toast, { backgroundColor: colors[tone.bg], borderColor: colors.border }]}
          >
            <Icon name={tone.icon} color={colors[tone.fg]} />
            <AppText variant="body" color={tone.fg} style={styles.flex}>
              {toast.message}
            </AppText>
            {toast.action ? (
              <AppText variant="label" color={tone.fg}>
                {toast.action.label}
              </AppText>
            ) : null}
          </Pressable>
        </View>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastValue {
  const value = useContext(ToastContext);
  if (!value) throw new Error('useToast must be used inside <ToastProvider>');
  return value;
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: spacing.lg, right: spacing.lg, alignItems: 'center' },
  toast: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  flex: { flex: 1 },
});
