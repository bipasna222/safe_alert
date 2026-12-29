import { Text, type TextProps } from 'react-native';
import { typography, useTheme, type Palette, type TextVariant } from '@/theme';

export interface AppTextProps extends TextProps {
  variant?: TextVariant;
  color?: keyof Palette;
  align?: 'left' | 'center' | 'right';
}

const HEADINGS: ReadonlySet<TextVariant> = new Set(['display', 'title', 'heading']);

/** Theme-aware text. Headings are exposed to screen readers as headers, so people can jump between sections. */
export function AppText({ variant = 'body', color = 'text', align, style, accessibilityRole, ...rest }: AppTextProps) {
  const { colors } = useTheme();
  return (
    <Text
      accessibilityRole={accessibilityRole ?? (HEADINGS.has(variant) ? 'header' : undefined)}
      maxFontSizeMultiplier={2}
      style={[typography[variant], { color: colors[color] }, align ? { textAlign: align } : null, style]}
      {...rest}
    />
  );
}
