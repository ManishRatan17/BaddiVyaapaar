import { StatusBar } from 'expo-status-bar';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';

const ACTIONS = [
  {
    title: 'Record Lent Loan',
    subtitle: 'Create a receivable and disburse principal',
  },
  {
    title: 'Record Borrowed Loan',
    subtitle: 'Create a payable and log principal received',
  },
  {
    title: 'Record Payment / Split',
    subtitle: 'Allocate to principal, interest, fees, or advance credit',
  },
  {
    title: 'Add Person',
    subtitle: 'Add a borrower, lender, or both',
  },
  {
    title: 'Voice Entry (Draft Only)',
    subtitle: 'Phase 2: hybrid STT → draft → mandatory 1-tap confirmation',
  },
];

export default function QuickAddModal() {
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}>
      <Text style={[styles.heading, { color: palette.text }]}>Quick Add</Text>
      <Text style={[styles.subtitle, { color: palette.textMuted }]}>
        Every entry posts an immutable transaction backed by audit history.
      </Text>

      {ACTIONS.map((action) => (
        <View
          key={action.title}
          style={[
            styles.card,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>
            {action.title}
          </Text>
          <Text style={[styles.cardSubtitle, { color: palette.textMuted }]}>
            {action.subtitle}
          </Text>
        </View>
      ))}

      <StatusBar style={Platform.OS === 'ios' ? 'light' : 'auto'} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 12 },
  heading: { fontSize: 22, fontWeight: '800' },
  subtitle: { fontSize: 13, lineHeight: 19, marginBottom: 4 },
  card: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    gap: 4,
  },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardSubtitle: { fontSize: 12, lineHeight: 17 },
});
