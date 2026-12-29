/**
 * Colour tokens. Every text/background pair used by the UI is checked against WCAG 2.2 AA
 * (4.5:1 for text, 3:1 for UI components) in `theme/colors.test.ts`, in both schemes.
 * Meaning is never carried by colour alone: statuses and banners also carry an icon and text.
 */
export interface Palette {
  background: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  text: string;
  textMuted: string;
  primary: string;
  onPrimary: string;
  primarySoft: string;
  onPrimarySoft: string;
  danger: string;
  onDanger: string;
  dangerSoft: string;
  onDangerSoft: string;
  warningSoft: string;
  onWarningSoft: string;
  successSoft: string;
  onSuccessSoft: string;
  infoSoft: string;
  onInfoSoft: string;
  /** Full-screen emergency warning. */
  emergency: string;
  onEmergency: string;
  overlay: string;
  focus: string;
}

export const lightPalette: Palette = {
  background: '#F4F6F9',
  surface: '#FFFFFF',
  surfaceMuted: '#EAEFF5',
  border: '#8A97A8',
  text: '#101828',
  textMuted: '#475467',
  primary: '#0B5CAD',
  onPrimary: '#FFFFFF',
  primarySoft: '#E1EEFB',
  onPrimarySoft: '#073B70',
  danger: '#B42318',
  onDanger: '#FFFFFF',
  dangerSoft: '#FDE8E6',
  onDangerSoft: '#7A1710',
  warningSoft: '#FEF0C7',
  onWarningSoft: '#6B3A06',
  successSoft: '#D9F4E6',
  onSuccessSoft: '#054F31',
  infoSoft: '#E1EEFB',
  onInfoSoft: '#073B70',
  emergency: '#A3140A',
  onEmergency: '#FFFFFF',
  overlay: 'rgba(16, 24, 40, 0.55)',
  focus: '#0B5CAD',
};

export const darkPalette: Palette = {
  background: '#0B1220',
  surface: '#131C2E',
  surfaceMuted: '#1C2740',
  border: '#7A889F',
  text: '#F2F4F7',
  textMuted: '#B4BED0',
  primary: '#7DB5F5',
  onPrimary: '#04152B',
  primarySoft: '#16314F',
  onPrimarySoft: '#CFE4FB',
  danger: '#FF8B80',
  onDanger: '#2B0804',
  dangerSoft: '#47160F',
  onDangerSoft: '#FFD7D2',
  warningSoft: '#4A3208',
  onWarningSoft: '#FDE7B0',
  successSoft: '#0F3B29',
  onSuccessSoft: '#C6F0DA',
  infoSoft: '#16314F',
  onInfoSoft: '#CFE4FB',
  emergency: '#7F0F07',
  onEmergency: '#FFFFFF',
  overlay: 'rgba(0, 0, 0, 0.65)',
  focus: '#7DB5F5',
};
