import { StyleSheet, Text, View } from 'react-native';

import { usePalette } from './usePalette';

export function SectionHeader({
  title,
  eyebrow,
  trailing,
}: {
  title: string;
  eyebrow?: string;
  trailing?: string;
}) {
  const palette = usePalette();
  return (
    <View style={styles.row}>
      <View style={styles.left}>
        {eyebrow ? (
          <Text style={[styles.eyebrow, { color: palette.textMuted }]}>{eyebrow}</Text>
        ) : null}
        <Text style={[styles.title, { color: palette.text }]}>{title}</Text>
      </View>
      {trailing ? (
        <Text style={[styles.trailing, { color: palette.textMuted }]}>{trailing}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 8,
  },
  left: { gap: 2 },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  trailing: {
    fontSize: 12,
    fontWeight: '600',
  },
});
