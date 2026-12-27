import { Link } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import { useLedger } from '@/src/state/LedgerContext';

export default function BorrowedLoansScreen() {
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];
  const { borrowedSummaries } = useLedger();

  if (borrowedSummaries.length === 0) {
    return (
      <View style={[styles.emptyContainer, { backgroundColor: palette.background }]}>
        <View
          style={[
            styles.emptyCard,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}>
          <Text
            style={[
              styles.badge,
              { color: palette.borrowed, backgroundColor: palette.borrowedBg },
            ]}>
            MONEY BORROWED
          </Text>
          <Text style={[styles.title, { color: palette.text }]}>
            No borrowed loans yet
          </Text>
          <Text style={[styles.body, { color: palette.textMuted }]}>
            Keep liabilities separate from receivables. Track principal owed, interest payable, and repayments made.
          </Text>
          <Link href="/add-loan?direction=BORROWED" asChild>
            <Pressable style={StyleSheet.flatten([styles.cta, { backgroundColor: palette.borrowed }])}>
              <Text style={styles.ctaText}>+ Record Borrowed Loan</Text>
            </Pressable>
          </Link>
        </View>
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}>
      {borrowedSummaries.map(({ loan, person, position }) => (
        <Link key={loan.id} href={`/loan/${loan.id}`} asChild>
          <Pressable
            style={StyleSheet.flatten([
              styles.card,
              { backgroundColor: palette.card, borderColor: palette.border },
            ])}>
            <View style={styles.cardHeader}>
              <Text style={[styles.personName, { color: palette.text }]}>
                {person.name}
              </Text>
              <Text style={[styles.total, { color: palette.borrowed }]}>
                {formatINR(position.totalOutstandingPaise)}
              </Text>
            </View>
            <Text style={[styles.meta, { color: palette.textMuted }]}>
              Principal owed: {formatINR(position.principalOutstandingPaise)} · Unpaid int.:{' '}
              {formatINR(position.interestUnpaidPaise)}
            </Text>
            <Text style={[styles.meta, { color: palette.textMuted }]}>
              Interest paid: {formatINR(position.interestPaidPaise)} · Started {loan.startDate}
            </Text>
          </Pressable>
        </Link>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 12 },
  emptyContainer: { flex: 1, padding: 16, justifyContent: 'center' },
  emptyCard: { padding: 20, borderRadius: 16, borderWidth: 1, gap: 10 },
  card: { padding: 16, borderRadius: 14, borderWidth: 1, gap: 6 },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  personName: { fontSize: 16, fontWeight: '700' },
  total: { fontSize: 17, fontWeight: '800' },
  meta: { fontSize: 12, lineHeight: 17 },
  badge: {
    alignSelf: 'flex-start',
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    overflow: 'hidden',
  },
  title: { fontSize: 18, fontWeight: '800' },
  body: { fontSize: 14, lineHeight: 20 },
  cta: {
    marginTop: 6,
    alignSelf: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  ctaText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
});
