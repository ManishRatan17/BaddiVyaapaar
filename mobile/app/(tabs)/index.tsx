import { Link } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import { useLedger } from '@/src/state/LedgerContext';

export default function HomeDashboardScreen() {
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];
  const { ready, error, kpis, lentSummaries, borrowedSummaries } = useLedger();

  const recentLoans = [...lentSummaries, ...borrowedSummaries].slice(0, 5);

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}>
      <Text style={[styles.eyebrow, { color: palette.textMuted }]}>
        {ready ? `AS OF ${kpis.asOfDate}` : 'LOADING LEDGER...'}
      </Text>
      <Text style={[styles.heading, { color: palette.text }]}>
        Your Money Position
      </Text>

      {error ? (
        <View
          style={[
            styles.notice,
            { backgroundColor: palette.borrowedBg, borderColor: palette.borrowed },
          ]}>
          <Text style={[styles.noticeText, { color: palette.borrowed }]}>
            {error}
          </Text>
        </View>
      ) : null}

      <View style={styles.row}>
        <View
          style={[
            styles.card,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}>
          <Text
            style={[
              styles.badge,
              { color: palette.lent, backgroundColor: palette.lentBg },
            ]}>
            RECEIVABLE ({kpis.lentCount})
          </Text>
          <Text style={[styles.amount, { color: palette.text }]}>
            {formatINR(kpis.totalReceivablePaise)}
          </Text>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Principal: {formatINR(kpis.totalReceivablePrincipalPaise)}
          </Text>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Unpaid int.: {formatINR(kpis.totalReceivableInterestUnpaidPaise)}
          </Text>
          <Text style={[styles.metaHighlight, { color: palette.lent }]}>
            Collected: {formatINR(kpis.interestCollectedPaise)}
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
            PAYABLE ({kpis.borrowedCount})
          </Text>
          <Text style={[styles.amount, { color: palette.text }]}>
            {formatINR(kpis.totalPayablePaise)}
          </Text>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Principal: {formatINR(kpis.totalPayablePrincipalPaise)}
          </Text>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Unpaid int.: {formatINR(kpis.totalPayableInterestUnpaidPaise)}
          </Text>
          <Text style={[styles.metaHighlight, { color: palette.borrowed }]}>
            Paid: {formatINR(kpis.interestPaidPaise)}
          </Text>
        </View>
      </View>

      <View
        style={[
          styles.wideCard,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Net Interest Cash Flow
        </Text>
        <Text
          style={[
            styles.netAmount,
            {
              color:
                kpis.netInterestCashFlowPaise >= 0n
                  ? palette.lent
                  : palette.danger,
            },
          ]}>
          {formatINR(kpis.netInterestCashFlowPaise)}
        </Text>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          Interest collected minus interest paid. Accrued interest is kept separate.
        </Text>
      </View>

      <View
        style={[
          styles.wideCard,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Active Loans
        </Text>
        {recentLoans.length === 0 ? (
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            No loans recorded yet. Tap "+ Add" to add a person or record your first loan.
          </Text>
        ) : (
          recentLoans.map((item) => {
            const isLent = item.loan.direction === 'LENT';
            return (
              <Link
                key={item.loan.id}
                href={`/loan/${item.loan.id}`}
                asChild>
                <Pressable
                  style={StyleSheet.flatten([
                    styles.loanRow,
                    { borderTopColor: palette.border },
                  ])}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.loanName, { color: palette.text }]}>
                      {item.person.name}
                    </Text>
                    <Text
                      style={[
                        styles.meta,
                        { color: isLent ? palette.lent : palette.borrowed },
                      ]}>
                      {isLent ? 'LENT' : 'BORROWED'} · Since {item.loan.startDate}
                    </Text>
                  </View>
                  <Text style={[styles.loanTotal, { color: palette.text }]}>
                    {formatINR(item.position.totalOutstandingPaise)}
                  </Text>
                </Pressable>
              </Link>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 14 },
  eyebrow: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  heading: { fontSize: 24, fontWeight: '800', marginBottom: 4 },
  notice: { padding: 12, borderRadius: 10, borderWidth: 1 },
  noticeText: { fontSize: 12, fontWeight: '600', lineHeight: 17 },
  row: { flexDirection: 'row', gap: 12 },
  card: {
    flex: 1,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 5,
  },
  wideCard: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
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
  amount: { fontSize: 20, fontWeight: '800', marginTop: 2 },
  netAmount: { fontSize: 28, fontWeight: '800' },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 12, lineHeight: 17 },
  metaHighlight: { fontSize: 12, fontWeight: '700', marginTop: 2 },
  loanRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
  },
  loanName: { fontSize: 14, fontWeight: '700' },
  loanTotal: { fontSize: 15, fontWeight: '800' },
});
