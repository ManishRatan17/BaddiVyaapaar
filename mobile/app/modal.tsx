import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Platform, Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';

const ACTIONS = [
  {
    href: '/add-loan?direction=LENT' as const,
    title: 'Record Lent Loan',
    subtitle: 'Create a receivable and disburse principal',
  },
  {
    href: '/add-loan?direction=BORROWED' as const,
    title: 'Record Borrowed Loan',
    subtitle: 'Create a payable and log principal received',
  },
  {
    href: '/add-person' as const,
    title: 'Add Person',
    subtitle: 'Add a borrower, lender, or both',
  },
  {
    href: '/voice-draft' as const,
    title: 'Voice Entry (Draft Check)',
    subtitle: 'Test English/Hinglish draft parser → digits + words confirmation',
  },
];

export default function QuickAddModal() {
  const router = useRouter();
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
        <Pressable
          key={action.title}
          onPress={() => router.push(action.href)}
          style={({ pressed }) => [
            styles.card,
            {
              backgroundColor: palette.card,
              borderColor: palette.border,
              opacity: pressed ? 0.75 : 1,
            },
          ]}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>
            {action.title}
          </Text>
          <Text style={[styles.cardSubtitle, { color: palette.textMuted }]}>
            {action.subtitle}
          </Text>
        </Pressable>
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
