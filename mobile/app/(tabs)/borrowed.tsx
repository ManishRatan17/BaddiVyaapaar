import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { CloudStatusBanner,Badge, Button, Card, EmptyState, SectionHeader, usePalette } from '@/components/ui';
import { Spacing } from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import { isLoanSettled } from '@/src/domain/settlement';
import { useLedger } from '@/src/state/LedgerContext';

export default function BorrowedLoansScreen() {
  const router = useRouter();
  const palette = usePalette();
  const { borrowedSummaries, isOnline,kpis } = useLedger();

  const activeLoans = borrowedSummaries.filter(
    (s) => !isLoanSettled(s.loan.status, s.position)
  );
  const settledLoans = borrowedSummaries.filter((s) =>
    isLoanSettled(s.loan.status, s.position)
  );

  if (borrowedSummaries.length === 0) {
    return (
      <View style={[styles.emptyWrap, { backgroundColor: palette.background }]}>
        <CloudStatusBanner/>
        <EmptyState
          glyph="↙"
          title="No borrowed loans yet"
          description="Keep money you owe clearly separated from money lent. Track principal, interest payable, and repayments."
          actionLabel="+ Record Borrowed Loan"
          actionVariant="borrowed"
          onAction={!isOnline?undefined:() => router.push('/add-loan?direction=BORROWED')}
        />
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}>
      <CloudStatusBanner/>
      <Card style={styles.heroCard}>
        <Badge label={`Payables · ${kpis.borrowedCount}`} tone="borrowed" />
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.heroAmount, { color: palette.text }]}>
          {formatINR(kpis.totalPayablePaise)}
        </Text>
        <View style={styles.heroMetaRow}>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Principal {formatINR(kpis.totalPayablePrincipalPaise)}
          </Text>
          <Text style={[styles.meta, { color: palette.borrowed }]}>
            Paid int. {formatINR(kpis.interestPaidPaise)}
          </Text>
        </View>
      </Card>

      <Button disabled={!isOnline}
        label="+ Record Borrowed Loan"
        variant="borrowed"
        onPress={() => router.push('/add-loan?direction=BORROWED')}
      />

      {activeLoans.map(({ loan, person, position }) => (
        <Pressable
          key={loan.id}
          onPress={() => router.push(`/loan/${loan.id}`)}
          style={({ pressed }) => [pressed && { opacity: 0.84 }]}>
          <Card style={styles.loanCard}>
            <View style={styles.cardTop}>
              <Text style={[styles.personName, { color: palette.text }]}>
                {person.name}
              </Text>
              <Text style={[styles.total, { color: palette.borrowed }]}>
                {formatINR(position.totalOutstandingPaise)}
              </Text>
            </View>
            <View style={styles.metaGrid}>
              <Text style={[styles.meta, { color: palette.textMuted }]}>
                Principal owed: {formatINR(position.principalOutstandingPaise)}
              </Text>
              <Text style={[styles.meta, { color: palette.textMuted }]}>
                Unpaid int.: {formatINR(position.interestUnpaidPaise)}
              </Text>
            </View>
            <Text style={[styles.metaMuted, { color: palette.textMuted }]}>
              Paid int. {formatINR(position.interestPaidPaise)} · Since {loan.startDate}
            </Text>
          </Card>
        </Pressable>
      ))}

      {activeLoans.length === 0 ? (
        <Card style={styles.loanCard}>
          <Text style={[styles.metaMuted, { color: palette.textMuted }]}>
            No active borrowed loans. All previously borrowed loans are settled below.
          </Text>
        </Card>
      ) : null}

      {settledLoans.length > 0 ? (
        <>
          <SectionHeader
            title="Settled Loans"
            trailing={`${settledLoans.length} closed`}
          />
          {settledLoans.map(({ loan, person, position }) => (
            <Pressable
              key={loan.id}
              onPress={() => router.push(`/loan/${loan.id}`)}
              style={({ pressed }) => [pressed && { opacity: 0.84 }]}>
              <Card style={[styles.loanCard, { opacity: 0.82 }]}>
                <View style={styles.cardTop}>
                  <Text style={[styles.personName, { color: palette.text }]}>
                    {person.name}
                  </Text>
                  <Badge label="Settled" tone="info" />
                </View>
                <Text style={[styles.metaMuted, { color: palette.textMuted }]}>
                  Repaid {formatINR(position.principalDisbursedPaise)} · Paid int.{' '}
                  {formatINR(position.interestPaidPaise)} · Since {loan.startDate}
                </Text>
              </Card>
            </Pressable>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: Spacing.xxxl },
  emptyWrap: { flex: 1, padding: Spacing.lg, justifyContent: 'center' },
  heroCard: { padding: Spacing.xl, gap: 6 },
  heroAmount: {
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  heroMetaRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  loanCard: { gap: 6 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  personName: { fontSize: 16, fontWeight: '700' },
  total: { fontSize: 17, fontWeight: '800', fontVariant: ['tabular-nums'] },
  metaGrid: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  meta: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  metaMuted: { fontSize: 12, fontVariant: ['tabular-nums'] },
});
