import { darkPalette, lightPalette, type Palette } from './colors';

/** WCAG 2.2 relative luminance / contrast ratio. */
function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Every foreground/background pair the components use for text. */
const TEXT_PAIRS: [keyof Palette, keyof Palette][] = [
  ['text', 'background'],
  ['text', 'surface'],
  ['text', 'surfaceMuted'],
  ['textMuted', 'background'],
  ['textMuted', 'surface'],
  ['textMuted', 'surfaceMuted'],
  ['primary', 'surface'],
  ['primary', 'background'],
  ['onPrimary', 'primary'],
  ['onPrimarySoft', 'primarySoft'],
  ['danger', 'surface'],
  ['onDanger', 'danger'],
  ['onDangerSoft', 'dangerSoft'],
  ['onWarningSoft', 'warningSoft'],
  ['onSuccessSoft', 'successSoft'],
  ['onInfoSoft', 'infoSoft'],
  ['onEmergency', 'emergency'],
];

/** Non-text UI: input borders, focus rings (WCAG 1.4.11, 3:1). */
const UI_PAIRS: [keyof Palette, keyof Palette][] = [
  ['border', 'surface'],
  ['border', 'background'],
  ['border', 'surfaceMuted'],
  ['focus', 'surface'],
];

describe.each([
  ['light', lightPalette],
  ['dark', darkPalette],
])('%s palette', (_name, palette) => {
  it.each(TEXT_PAIRS)('%s on %s meets 4.5:1', (fg, bg) => {
    expect(contrast(palette[fg], palette[bg])).toBeGreaterThanOrEqual(4.5);
  });
  it.each(UI_PAIRS)('%s on %s meets 3:1', (fg, bg) => {
    expect(contrast(palette[fg], palette[bg])).toBeGreaterThanOrEqual(3);
  });
  it('white text on the emergency screen meets 7:1 (AAA)', () => {
    expect(contrast('#FFFFFF', palette.emergency)).toBeGreaterThanOrEqual(7);
  });
});
