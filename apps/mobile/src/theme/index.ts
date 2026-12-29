import { useColorScheme } from 'react-native';
import { darkPalette, lightPalette, type Palette } from './colors';

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;
export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;
/** WCAG 2.5.8 / platform guidance: touch targets are at least 48 dp. */
export const MIN_TOUCH = 48;
/** Content never stretches wider than this, so tablets and landscape stay readable. */
export const MAX_CONTENT_WIDTH = 640;

export const typography = {
  display: { fontSize: 30, lineHeight: 38, fontWeight: '700' },
  title: { fontSize: 24, lineHeight: 32, fontWeight: '700' },
  heading: { fontSize: 18, lineHeight: 26, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  bodyStrong: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
} as const;
export type TextVariant = keyof typeof typography;

export interface Theme {
  colors: Palette;
  isDark: boolean;
}

export function useTheme(): Theme {
  const scheme = useColorScheme();
  const isDark = scheme === 'dark';
  return { colors: isDark ? darkPalette : lightPalette, isDark };
}

export type { Palette };
