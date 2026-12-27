import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';

export default function HomeDashboardScreen() {
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}>
      <Text style={[styles.eyebrow, { color: palette.textMuted }]}>
        LEDGER-DERIVED SUMMARY
      </Text>
      <Text style={[styles.heading, { color: palette.text }]}>
        Your Money Position
      </Text>

      <View style={styles.row}>
        <View
          style={[
            styles.card,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}>
          <Text style={[styles.badge, { color: palette.lent, backgroundColor: palette.lentBg }]}>
            RECEIVABLE (LENT)
          </Text>
          <Text style={[styles.amount, { color: palette.text }]}>₹0</Text>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Interest collected: ₹0
          </Text>
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}>
          <Text
            style={[
              styles.badge,
              { color: palette.borrowed, backgroundColor: palette.borrowedBg },
            ]}>
            PAYABLE (BORROWED)
          </Text>
          <Text style={[styles.amount, { color: palette.text }]}>₹0</Text>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Interest paid: ₹0
          </Text>
        </View>
      </View>

      <View
        style={[
          styles.wideCard,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Net Interest Cash Flow (This Month)
        </Text>
        <Text style={[styles.netAmount, { color: palette.tint }]}>₹0</Text>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          Collected minus paid interest. Accrued interest is tracked separately.
        </Text>
      </View>

      <View
        style={[
          styles.wideCard,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Upcoming & Overdue Dues
        </Text>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          No loans recorded yet. Tap "+ Add" to create your first lent or borrowed loan.
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 14 },
  eyebrow: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  heading: { fontSize: 24, fontWeight: '800', marginBottom: 4 },
  row: { flexDirection: 'row', gap: 12 },
  card: {
    flex: 1,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  wideCard: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    gap: 6,
  },
  badge: {
    alignSelf: 'flex-start',
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  amount: { fontSize: 22, fontWeight: '800' },
  netAmount: { fontSize: 28, fontWeight: '800' },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 12, lineHeight: 18 },
});
