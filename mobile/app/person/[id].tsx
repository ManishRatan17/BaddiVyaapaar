import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import { useLedger } from '@/src/state/LedgerContext';

function formatRatePpm(ratePpm: bigint, period: 'MONTHLY' | 'ANNUAL'): string {
  const whole = ratePpm / 10_000n;
  const frac = (ratePpm % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  const num = frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
  return `${num}% ${period === 'MONTHLY' ? '/mo' : '/yr'}`;
}

export default function PersonDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];
  const { people, lentSummaries, borrowedSummaries } = useLedger();

  const person = people.find((p) => p.id === id);

  if (!person) {
    return (
      <View style={[styles.center, { backgroundColor: palette.background }]}>
        <Text style={{ color: palette.textMuted }}>Person not found.</Text>
      </View>
    );
  }

  const lentLoans = lentSummaries.filter((s) => s.person.id === person.id);
  const borrowedLoans = borrowedSummaries.filter((s) => s.person.id === person.id);

  const totalLentDue = lentLoans.reduce(
    (sum, s) => sum + s.position.totalOutstandingPaise,
    0n
  );
  const totalBorrowedDue = borrowedLoans.reduce(
    (sum, s) => sum + s.position.totalOutstandingPaise,
    0n
  );

  const allLoans = [...lentLoans, ...borrowedLoans];

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}>
      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.name, { color: palette.text }]}>{person.name}</Text>
        {person.phone ? (
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Phone: {person.phone}
          </Text>
        ) : null}
        {person.address ? (
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Address: {person.address}
          </Text>
        ) : null}
        {person.notes ? (
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Notes: {person.notes}
          </Text>
        ) : null}
      </View>

      <View style={styles.row}>
        <View
          style={[
            styles.statCard,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}>
          <Text
            style={[
              styles.badge,
              { color: palette.lent, backgroundColor: palette.lentBg },
            ]}>
            OWES ME ({lentLoans.length})
          </Text>
          <Text style={[styles.amount, { color: palette.lent }]}>
            {formatINR(totalLentDue)}
          </Text>
        </View>

        <View
          style={[
            styles.statCard,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}>
          <Text
            style={[
              styles.badge,
              { color: palette.borrowed, backgroundColor: palette.borrowedBg },
            ]}>
            I OWE ({borrowedLoans.length})
          </Text>
          <Text style={[styles.amount, { color: palette.borrowed }]}>
            {formatINR(totalBorrowedDue)}
          </Text>
        </View>
      </View>

      <View style={styles.row}>
        <Pressable
          onPress={() =>
            router.push(`/add-loan?direction=LENT&personId=${person.id}`)
          }
          style={[styles.actionBtn, { backgroundColor: palette.lent }]}>
          <Text style={styles.actionText}>+ New Lent Loan</Text>
        </Pressable>
        <Pressable
          onPress={() =>
            router.push(`/add-loan?direction=BORROWED&personId=${person.id}`)
          }
          style={[styles.actionBtn, { backgroundColor: palette.borrowed }]}>
          <Text style={styles.actionText}>+ New Borrowed</Text>
        </Pressable>
      </View>

      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Loans & Obligations ({allLoans.length})
        </Text>
        {allLoans.length === 0 ? (
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            No loans yet for {person.name}. Use the buttons above to add one.
          </Text>
        ) : (
          allLoans.map(({ loan, position, ratePeriods }) => {
            const isLent = loan.direction === 'LENT';
            const latestRate = ratePeriods[ratePeriods.length - 1];
            return (
              <Pressable
                key={loan.id}
                onPress={() => router.push(`/loan/${loan.id}`)}
                style={[styles.loanRow, { borderTopColor: palette.border }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text
                    style={[
                      styles.loanTitle,
                      { color: isLent ? palette.lent : palette.borrowed },
                    ]}>
                    {isLent ? 'LENT' : 'BORROWED'} ·{' '}
                    {latestRate
                      ? formatRatePpm(latestRate.ratePpm, latestRate.ratePeriod)
                      : '0%'}
                  </Text>
                  <Text style={[styles.meta, { color: palette.textMuted }]}>
                    Principal: {formatINR(position.principalOutstandingPaise)} · Unpaid int.:{' '}
                    {formatINR(position.interestUnpaidPaise)}
                  </Text>
                  <Text style={[styles.meta, { color: palette.textMuted }]}>
                    Started {loan.startDate} · Tap to add/reduce principal or change rate
                  </Text>
                </View>
                <Text style={[styles.loanTotal, { color: palette.text }]}>
                  {formatINR(position.totalOutstandingPaise)}
                </Text>
              </Pressable>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 12, paddingBottom: 36 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { padding: 16, borderRadius: 14, borderWidth: 1, gap: 8 },
  row: { flexDirection: 'row', gap: 10 },
  statCard: {
    flex: 1,
    padding: 14,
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
  name: { fontSize: 22, fontWeight: '800' },
  amount: { fontSize: 20, fontWeight: '800' },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 12, lineHeight: 17 },
  actionBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  actionText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  loanRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
    gap: 8,
  },
  loanTitle: { fontSize: 13, fontWeight: '800' },
  loanTotal: { fontSize: 15, fontWeight: '800' },
});
