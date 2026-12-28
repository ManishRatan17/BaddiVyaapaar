import { useMemo, useState } from 'react';
import { Alert, ScrollView, Share, StyleSheet, Text, View } from 'react-native';

import {
  Badge,
  Button,
  Card,
  SectionHeader,
  SegmentedControl,
  usePalette,
} from '@/components/ui';
import { Spacing } from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import {
  buildLedgerReport,
  formatShareableSummary,
  generateLedgerCsv,
} from '@/src/domain/reports';
import { useLedger } from '@/src/state/LedgerContext';

export default function ReportsScreen() {
  const palette = usePalette();
  const { lentSummaries, borrowedSummaries, kpis } = useLedger();
  const [fyFilter, setFyFilter] = useState<string>('ALL');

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

  const filterOptions = useMemo(
    () => [
      { value: 'ALL', label: 'All Time' },
      ...report.availableFys.slice(0, 2).map((fy) => ({
        value: fy,
        label: fy.replace('FY ', ''),
      })),
    ],
    [report.availableFys]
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
      await Share.share({ message: formatShareableSummary(report, kpis.asOfDate) });
    } catch (err) {
      Alert.alert('Could not share', err instanceof Error ? err.message : 'Unexpected error');
    }
  };

  const handleShareCsv = async () => {
    try {
      await Share.share({
        title: `baddiyaapaar-${fyFilter}.csv`,
        message: generateLedgerCsv(reportLoans, fyFilter),
      });
    } catch (err) {
      Alert.alert('Could not export CSV', err instanceof Error ? err.message : 'Unexpected error');
    }
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}>
      <Text style={[styles.eyebrow, { color: palette.textMuted }]}>
        ANALYTICS & EXPORTS · AS OF {kpis.asOfDate}
      </Text>

      {filterOptions.length > 1 ? (
        <SegmentedControl
          options={filterOptions}
          value={fyFilter}
          onChange={setFyFilter}
        />
      ) : null}

      {/* Cash Basis Hero */}
      <Card style={styles.heroCard}>
        <View style={styles.cardHeader}>
          <Text style={[styles.cardLabel, { color: palette.textMuted }]}>
            Net Interest Cash Flow
          </Text>
          <Badge label="Cash Basis" tone="info" />
        </View>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[
            styles.heroAmount,
            {
              color:
                report.netInterestCashFlowPaise >= 0n
                  ? palette.text
                  : palette.danger,
            },
          ]}>
          {formatINR(report.netInterestCashFlowPaise)}
        </Text>

        <View style={[styles.divider, { backgroundColor: palette.border }]} />

        <View style={styles.kvRow}>
          <Text style={[styles.kvLabel, { color: palette.textMuted }]}>
            Interest Collected
          </Text>
          <Text style={[styles.kvVal, { color: palette.lent }]}>
            {formatINR(report.interestCollectedPaise)}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.kvLabel, { color: palette.textMuted }]}>
            Interest Paid
          </Text>
          <Text style={[styles.kvVal, { color: palette.borrowed }]}>
            {formatINR(report.interestPaidPaise)}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.kvLabel, { color: palette.textMuted }]}>
            Principal Lent / Recovered
          </Text>
          <Text style={[styles.kvValDark, { color: palette.text }]}>
            {formatINR(report.principalDisbursedPaise)} /{' '}
            {formatINR(report.principalRecoveredPaise)}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.kvLabel, { color: palette.textMuted }]}>
            Principal Borrowed / Repaid
          </Text>
          <Text style={[styles.kvValDark, { color: palette.text }]}>
            {formatINR(report.principalBorrowedPaise)} /{' '}
            {formatINR(report.principalRepaidPaise)}
          </Text>
        </View>
      </Card>

      {/* Accrual Basis */}
      <Card>
        <View style={styles.cardHeader}>
          <Text style={[styles.sectionTitle, { color: palette.text }]}>
            Accrued Interest (Stock)
          </Text>
          <Badge label="Accrual" tone="neutral" />
        </View>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          Earned or owed over time — kept distinct from collected cash.
        </Text>
        <View style={styles.kvRow}>
          <Text style={[styles.kvLabel, { color: palette.textMuted }]}>
            Receivable (Unpaid)
          </Text>
          <Text style={[styles.kvVal, { color: palette.lent }]}>
            {formatINR(report.accruedReceivablePaise)} ({formatINR(report.unpaidReceivableInterestPaise)})
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.kvLabel, { color: palette.textMuted }]}>
            Payable (Unpaid)
          </Text>
          <Text style={[styles.kvVal, { color: palette.borrowed }]}>
            {formatINR(report.accruedPayablePaise)} ({formatINR(report.unpaidPayableInterestPaise)})
          </Text>
        </View>
      </Card>

      {/* Monthly Chart */}
      <SectionHeader title="Monthly Interest Trend" />
      <Card>
        <View style={styles.legend}>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: palette.lent }]} />
            <Text style={[styles.meta, { color: palette.textMuted }]}>Collected</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: palette.borrowed }]} />
            <Text style={[styles.meta, { color: palette.textMuted }]}>Paid</Text>
          </View>
        </View>

        {report.monthly.length === 0 ? (
          <Text style={[styles.meta, { color: palette.textMuted, paddingVertical: 8 }]}>
            No interest payments recorded in this period yet.
          </Text>
        ) : (
          report.monthly.map((m) => {
            const collectedPct = Number((m.interestCollectedPaise * 100n) / maxBarPaise);
            const paidPct = Number((m.interestPaidPaise * 100n) / maxBarPaise);
            return (
              <View key={m.month} style={styles.barBlock}>
                <Text style={[styles.barMonth, { color: palette.text }]}>{m.month}</Text>
                <View style={styles.barTrackRow}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${Math.max(collectedPct, m.interestCollectedPaise > 0n ? 6 : 0)}%`,
                        backgroundColor: palette.lent,
                      },
                    ]}
                  />
                  <Text style={[styles.barAmount, { color: palette.lent }]}>
                    {formatINR(m.interestCollectedPaise)}
                  </Text>
                </View>
                <View style={styles.barTrackRow}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${Math.max(paidPct, m.interestPaidPaise > 0n ? 6 : 0)}%`,
                        backgroundColor: palette.borrowed,
                      },
                    ]}
                  />
                  <Text style={[styles.barAmount, { color: palette.borrowed }]}>
                    {formatINR(m.interestPaidPaise)}
                  </Text>
                </View>
              </View>
            );
          })
        )}
      </Card>

      {/* Export Buttons */}
      <View style={styles.exportRow}>
        <Button
          label="Share Summary"
          onPress={handleShareSummary}
          style={{ flex: 1 }}
        />
        <Button
          label="Export CSV"
          variant="outline"
          onPress={handleShareCsv}
          style={{ flex: 1 }}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: Spacing.xxxl },
  eyebrow: { fontSize: 11, fontWeight: '700', letterSpacing: 0.7 },
  heroCard: { padding: Spacing.xl, gap: Spacing.sm },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardLabel: { fontSize: 13, fontWeight: '600' },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  heroAmount: {
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
  },
  divider: { height: 1, marginVertical: 4 },
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  kvLabel: { fontSize: 13, flexShrink: 1 },
  kvVal: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'], textAlign: 'right', flexShrink: 1 },
  kvValDark: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'], textAlign: 'right', flexShrink: 1 },
  meta: { fontSize: 12, lineHeight: 17 },
  legend: { flexDirection: 'row', gap: 16, marginBottom: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  barBlock: { gap: 5, marginTop: 6 },
  barMonth: { fontSize: 12, fontWeight: '700' },
  barTrackRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barFill: { height: 10, borderRadius: 5 },
  barAmount: { fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] },
  exportRow: { flexDirection: 'row', gap: Spacing.md, marginTop: 4 },
});
