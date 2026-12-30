export interface Palette {
  background: string;
  surface: string;
  surfaceSubtle: string;
  card: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  tint: string;
  tintSoft: string;
  tabIconDefault: string;
  tabIconSelected: string;
  lent: string;
  lentBg: string;
  borrowed: string;
  borrowedBg: string;
  info: string;
  infoBg: string;
  danger: string;
  dangerBg: string;
  shadow: string;
}

const light: Palette = {
  background: '#FAF9F7',
  surface: '#FFFFFF',
  surfaceSubtle: '#F3F2EF',
  card: '#FFFFFF',
  border: '#E8E6E1',
  borderStrong: '#D5D1C8',
  text: '#141517',
  textSecondary: '#3F444D',
  textMuted: '#6B7280',
  tint: '#0B6B53',
  tintSoft: '#E7F5F0',
  tabIconDefault: '#9CA3AF',
  tabIconSelected: '#0B6B53',
  lent: '#0B6B53',
  lentBg: '#E7F5F0',
  borrowed: '#B45309',
  borrowedBg: '#FEF3E2',
  info: '#1D4ED8',
  infoBg: '#EFF6FF',
  danger: '#BE123C',
  dangerBg: '#FEECEC',
  shadow: '#141517',
};

const dark: Palette = {
  background: '#0B0F14',
  surface: '#141920',
  surfaceSubtle: '#1D242E',
  card: '#141920',
  border: '#252E3A',
  borderStrong: '#334155',
  text: '#F3F4F6',
  textSecondary: '#D1D5DB',
  textMuted: '#9CA3AF',
  tint: '#34D399',
  tintSoft: '#0E2E24',
  tabIconDefault: '#6B7280',
  tabIconSelected: '#34D399',
  lent: '#34D399',
  lentBg: '#0E2E24',
  borrowed: '#FBBF24',
  borrowedBg: '#3B2608',
  info: '#60A5FA',
  infoBg: '#172554',
  danger: '#F87171',
  dangerBg: '#3B1111',
  shadow: '#000000',
};

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const Radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

export const CardShadow = {
  shadowColor: '#0F172A',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.045,
  shadowRadius: 8,
  elevation: 2,
} as const;

export default { light, dark };
