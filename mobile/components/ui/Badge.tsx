import { StyleSheet, Text, View } from 'react-native';

import { Radius } from '@/constants/Colors';
import { usePalette } from './usePalette';

export type BadgeTone = 'lent' | 'borrowed' | 'info' | 'danger' | 'neutral';

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  const palette = usePalette();

  const colors = {
    lent: { fg: palette.lent, bg: palette.lentBg },
    borrowed: { fg: palette.borrowed, bg: palette.borrowedBg },
    info: { fg: palette.info, bg: palette.infoBg },
    danger: { fg: palette.danger, bg: palette.dangerBg },
    neutral: { fg: palette.textSecondary, bg: palette.surfaceSubtle },
  }[tone];

  return (
    <View style={[styles.pill, { backgroundColor: colors.bg }]}>
      <Text style={[styles.text, { color: colors.fg }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: Radius.pill,
  },
  text: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
});
