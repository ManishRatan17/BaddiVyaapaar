import { useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import {
  buildLedgerReport,
  formatShareableSummary,
  generateLedgerCsv,
} from '@/src/domain/reports';
import { useLedger } from '@/src/state/LedgerContext';

export default function ReportsScreen() {
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];
  const { lentSummaries, borrowedSummaries, kpis } = useLedger();
  const [fyFilter, setFyFilter] = useState<string | 'ALL'>('ALL');

  const reportLoans = useMemo(
    () =>
      [...lentSummaries, ...borrowedSummaries].map((s) => ({
        loanId: s.loan.id,
        personName: s.person.name,
        direction: s.loan.direction,
        startDate: s.loan.startDate,
        position: s.position,
        events: s.events,
      })),
    [lentSummaries, borrowedSummaries]
  );

  const report = useMemo(
    () => buildLedgerReport(reportLoans, fyFilter),
    [reportLoans, fyFilter]
  );

  const maxBarPaise = useMemo(() => {
    let max = 1n;
    for (const m of report.monthly) {
      if (m.interestCollectedPaise > max) max = m.interestCollectedPaise;
      if (m.interestPaidPaise > max) max = m.interestPaidPaise;
    }
    return max;
  }, [report.monthly]);

  const handleShareSummary = async () => {
    try {
      const message = formatShareableSummary(report, kpis.asOfDate);
      await Share.share({ message });
    } catch (err) {
      Alert.alert(
        'Could not share',
        err instanceof Error ? err.message : 'Unexpected error'
      );
    }
  };

  const handleShareCsv = async () => {
    try {
      const csv = generateLedgerCsv(reportLoans, fyFilter);
      await Share.share({
        title: `baddiyaapaar-${fyFilter}.csv`,
        message: csv,
      });
    } catch (err) {
      Alert.alert(
        'Could not export CSV',
        err instanceof Error ? err.message : 'Unexpected error'
      );
    }
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}>
      <Text style={[styles.eyebrow, { color: palette.textMuted }]}>
        CASH VS ACCRUAL · AS OF {kpis.asOfDate}
      </Text>
      <Text style={[styles.heading, { color: palette.text }]}>
        Reports & Exports
      </Text>

      {/* FY Filter Pills */}
      <View style={styles.chipRow}>
        {(['ALL', ...report.availableFys] as const).map((fy) => {
          const active = fyFilter === fy;
          return (
            <Pressable
              key={fy}
              onPress={() => setFyFilter(fy)}
              style={[
                styles.chip,
                {
                  borderColor: active ? palette.tint : palette.border,
                  backgroundColor: active ? palette.tint : palette.card,
                },
              ]}>
              <Text
                style={{
                  color: active ? '#FFFFFF' : palette.text,
                  fontSize: 12,
                  fontWeight: '700',
                }}>
                {fy === 'ALL' ? 'All Time' : fy}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Cash Basis */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Cash Basis ({fyFilter === 'ALL' ? 'All Time' : fyFilter})
        </Text>
        <View style={styles.kvRow}>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Interest Collected
          </Text>
          <Text style={[styles.kvVal, { color: palette.lent }]}>
            {formatINR(report.interestCollectedPaise)}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Interest Paid
          </Text>
          <Text style={[styles.kvVal, { color: palette.borrowed }]}>
            {formatINR(report.interestPaidPaise)}
          </Text>
        </View>
        <View style={[styles.kvRow, styles.divider, { borderTopColor: palette.border }]}>
          <Text style={[styles.metaBold, { color: palette.text }]}>
            Net Interest Cash Flow
          </Text>
          <Text
            style={[
              styles.kvValBig,
              {
                color:
                  report.netInterestCashFlowPaise >= 0n
                    ? palette.lent
                    : palette.danger,
              },
            ]}>
            {formatINR(report.netInterestCashFlowPaise)}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Principal Lent / Recovered
          </Text>
          <Text style={[styles.metaBold, { color: palette.text }]}>
            {formatINR(report.principalDisbursedPaise)} /{' '}
            {formatINR(report.principalRecoveredPaise)}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Principal Borrowed / Repaid
          </Text>
          <Text style={[styles.metaBold, { color: palette.text }]}>
            {formatINR(report.principalBorrowedPaise)} /{' '}
            {formatINR(report.principalRepaidPaise)}
          </Text>
        </View>
      </View>

      {/* Accrual Basis */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Accrual Basis (Current Stock)
        </Text>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          Accrued interest is tracked separately from collected cash.
        </Text>
        <View style={styles.kvRow}>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Accrued Receivable (Unpaid)
          </Text>
          <Text style={[styles.metaBold, { color: palette.lent }]}>
            {formatINR(report.accruedReceivablePaise)} (
            {formatINR(report.unpaidReceivableInterestPaise)})
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Accrued Payable (Unpaid)
          </Text>
          <Text style={[styles.metaBold, { color: palette.borrowed }]}>
            {formatINR(report.accruedPayablePaise)} (
            {formatINR(report.unpaidPayableInterestPaise)})
          </Text>
        </View>
      </View>

      {/* Monthly Grouped Bars */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Monthly Interest Collected vs Paid
        </Text>
        {report.monthly.length === 0 ? (
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            No interest payments recorded in this period yet.
          </Text>
        ) : (
          report.monthly.map((m) => {
            const collectedPct = Number((m.interestCollectedPaise * 100n) / maxBarPaise);
            const paidPct = Number((m.interestPaidPaise * 100n) / maxBarPaise);
            return (
              <View key={m.month} style={styles.barBlock}>
                <Text style={[styles.metaBold, { color: palette.text }]}>
                  {m.month}
                </Text>
                <View style={styles.barRow}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${Math.max(collectedPct, m.interestCollectedPaise > 0n ? 4 : 0)}%`,
                        backgroundColor: palette.lent,
                      },
                    ]}
                  />
                  <Text style={[styles.meta, { color: palette.lent }]}>
                    {formatINR(m.interestCollectedPaise)}
                  </Text>
                </View>
                <View style={styles.barRow}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${Math.max(paidPct, m.interestPaidPaise > 0n ? 4 : 0)}%`,
                        backgroundColor: palette.borrowed,
                      },
                    ]}
                  />
                  <Text style={[styles.meta, { color: palette.borrowed }]}>
                    {formatINR(m.interestPaidPaise)}
                  </Text>
                </View>
              </View>
            );
          })
        )}
      </View>

      {/* Export Actions */}
      <View style={styles.actionRow}>
        <Pressable
          onPress={handleShareSummary}
          style={[styles.actionBtn, { backgroundColor: palette.tint }]}>
          <Text style={styles.actionText}>Share Summary</Text>
        </Pressable>
        <Pressable
          onPress={handleShareCsv}
          style={[
            styles.actionBtn,
            { backgroundColor: palette.card, borderWidth: 1, borderColor: palette.tint },
          ]}>
          <Text style={[styles.actionText, { color: palette.tint }]}>
            Export CSV
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 12, paddingBottom: 36 },
  eyebrow: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  heading: { fontSize: 24, fontWeight: '800', marginBottom: 2 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  card: { padding: 16, borderRadius: 14, borderWidth: 1, gap: 8 },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  divider: { borderTopWidth: 1, paddingTop: 8, marginTop: 2 },
  kvVal: { fontSize: 15, fontWeight: '700' },
  kvValBig: { fontSize: 18, fontWeight: '800' },
  meta: { fontSize: 12, lineHeight: 17 },
  metaBold: { fontSize: 12, fontWeight: '700' },
  barBlock: { gap: 4, marginTop: 4 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barFill: { height: 10, borderRadius: 5 },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  actionBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  actionText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
});
