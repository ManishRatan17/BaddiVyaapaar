import { StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';

export default function ReportsScreen() {
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];

  return (
    <View style={[styles.container, { backgroundColor: palette.background }]}>
      <View
        style={[
          styles.emptyCard,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.title, { color: palette.text }]}>
          Analytics, Exports & Backups
        </Text>
        <Text style={[styles.body, { color: palette.textMuted }]}>
          Monthly/FY (Apr–Mar) cash vs. accrual reports, overdue aging buckets, CSV/PDF statements, and encrypted backups will live here.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, justifyContent: 'center' },
  emptyCard: {
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
  },
  title: { fontSize: 18, fontWeight: '800' },
  body: { fontSize: 14, lineHeight: 20 },
});
