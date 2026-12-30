import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, Share, StyleSheet, Text, View } from 'react-native';

import {
  Badge,
  Button,
  Card,
  CloudStatusBanner,
  ExportErrorCard,
  SectionHeader,
  SegmentedControl,
  usePalette,
  useToast,
} from '@/components/ui';
import { Spacing } from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import {
  buildLedgerReport,
  buildPeriodAnalytics,
  formatShareableSummary,
  generateLedgerCsv,
  type AnalyticsGranularity,
} from '@/src/domain/reports';
import { useLedger } from '@/src/state/LedgerContext';

export default function ReportsScreen() {
  const router = useRouter();
  const palette = usePalette();
  const { showToast } = useToast();
  const { lentSummaries, borrowedSummaries, kpis } = useLedger();
  const [fyFilter, setFyFilter] = useState<string>('ALL');
  const [granularity, setGranularity] = useState<AnalyticsGranularity>('MONTH');
  const [exportError, setExportError] = useState<{
    title: string;
    message: string;
    code: string;
  } | null>(null);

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

  const periodBuckets = useMemo(
    () => buildPeriodAnalytics(reportLoans, granularity, fyFilter),
    [reportLoans, granularity, fyFilter]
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

  const maxInterestPaise = useMemo(() => {
    let max = 1n;
    for (const b of periodBuckets) {
      if (b.interestEarnedPaise > max) max = b.interestEarnedPaise;
      if (b.interestPaidPaise > max) max = b.interestPaidPaise;
    }
    return max;
  }, [periodBuckets]);

  const maxPrincipalPaise = useMemo(() => {
    let max = 1n;
    for (const b of periodBuckets) {
      if (b.moneyLentPaise > max) max = b.moneyLentPaise;
      if (b.moneyBorrowedPaise > max) max = b.moneyBorrowedPaise;
      if (b.principalRecoveredPaise > max) max = b.principalRecoveredPaise;
      if (b.principalRepaidPaise > max) max = b.principalRepaidPaise;
    }
    return max;
  }, [periodBuckets]);

  const handleShareSummary = async () => {
    setExportError(null);
    try {
      await Share.share({ message: formatShareableSummary(report, kpis.asOfDate) });
      showToast({
        tone: 'success',
        title: 'Summary Ready',
        subtitle: 'Share sheet opened for your ledger summary.',
      });
    } catch (err) {
      setExportError({
        title: 'Unable to Share Summary',
        message: err instanceof Error ? err.message : 'Unexpected error',
        code: 'ERR_SHARE_SUMMARY',
      });
    }
  };

  const handleShareCsv = async () => {
    setExportError(null);
    try {
      await Share.share({
        title: `baddiyaapaar-${fyFilter}.csv`,
        message: generateLedgerCsv(reportLoans, fyFilter),
      });
      showToast({
        tone: 'success',
        title: 'CSV Export Ready',
        subtitle: `Exported statement for ${fyFilter === 'ALL' ? 'All Time' : fyFilter}.`,
      });
    } catch (err) {
      setExportError({
        title: 'Unable to Export CSV',
        message: err instanceof Error ? err.message : 'Unexpected error',
        code: 'ERR_CSV_EXPORT',
      });
    }
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}>
      <CloudStatusBanner />
      <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
        <View style={{ flex: 1 }}>
          <Button
            label="Accounts & Balances"
            variant="outline"
            compact
            onPress={() => router.push('/accounts')}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            label="Transaction Log"
            variant="outline"
            compact
            onPress={() => router.push('/transactions')}
          />
        </View>
      </View>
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
            Interest Earned (Collected)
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
            Money Lent / Recovered
          </Text>
          <Text style={[styles.kvValDark, { color: palette.text }]}>
            {formatINR(report.principalDisbursedPaise)} /{' '}
            {formatINR(report.principalRecoveredPaise)}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.kvLabel, { color: palette.textMuted }]}>
            Money Borrowed / Repaid
          </Text>
          <Text style={[styles.kvValDark, { color: palette.text }]}>
            {formatINR(report.principalBorrowedPaise)} /{' '}
            {formatINR(report.principalRepaidPaise)}
          </Text>
        </View>
      </Card>

      {/* Outstanding Balances */}
      <Card>
        <View style={styles.cardHeader}>
          <Text style={[styles.sectionTitle, { color: palette.text }]}>
            Outstanding Balances
          </Text>
          <Badge label="Stock" tone="neutral" />
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.kvLabel, { color: palette.textMuted }]}>
            Total Receivable (Lent)
          </Text>
          <Text style={[styles.kvVal, { color: palette.lent }]}>
            {formatINR(report.outstandingReceivablePaise)}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.kvLabel, { color: palette.textMuted }]}>
            Total Payable (Borrowed)
          </Text>
          <Text style={[styles.kvVal, { color: palette.borrowed }]}>
            {formatINR(report.outstandingPayablePaise)}
          </Text>
        </View>
        <View style={[styles.divider, { backgroundColor: palette.border }]} />
        <View style={styles.kvRow}>
          <Text style={[styles.kvLabel, { color: palette.textMuted }]}>
            Accrued Receivable (Unpaid)
          </Text>
          <Text style={[styles.kvValDark, { color: palette.text }]}>
            {formatINR(report.accruedReceivablePaise)} ({formatINR(report.unpaidReceivableInterestPaise)})
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.kvLabel, { color: palette.textMuted }]}>
            Accrued Payable (Unpaid)
          </Text>
          <Text style={[styles.kvValDark, { color: palette.text }]}>
            {formatINR(report.accruedPayablePaise)} ({formatINR(report.unpaidPayableInterestPaise)})
          </Text>
        </View>
      </Card>

      {/* Granularity Switcher */}
      <SectionHeader title="Period Breakdown" />
      <SegmentedControl
        options={[
          { value: 'WEEK', label: 'Weekly' },
          { value: 'MONTH', label: 'Monthly' },
          { value: 'YEAR', label: 'Yearly' },
        ]}
        value={granularity}
        onChange={setGranularity}
      />

      {/* Interest Earned vs Paid Chart */}
      <Card>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Interest Earned vs Paid
        </Text>
        <View style={styles.legend}>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: palette.lent }]} />
            <Text style={[styles.meta, { color: palette.textMuted }]}>Earned</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: palette.borrowed }]} />
            <Text style={[styles.meta, { color: palette.textMuted }]}>Paid</Text>
          </View>
        </View>

        {periodBuckets.length === 0 ? (
          <Text style={[styles.meta, { color: palette.textMuted, paddingVertical: 8 }]}>
            No activity recorded in this period yet.
          </Text>
        ) : (
          periodBuckets.map((b) => {
            const earnedPct = Number((b.interestEarnedPaise * 100n) / maxInterestPaise);
            const paidPct = Number((b.interestPaidPaise * 100n) / maxInterestPaise);
            return (
              <View key={`int-${b.key}`} style={styles.barBlock}>
                <Text style={[styles.barMonth, { color: palette.text }]}>{b.label}</Text>
                <View style={styles.barTrackRow}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${Math.max(earnedPct, b.interestEarnedPaise > 0n ? 6 : 0)}%`,
                        backgroundColor: palette.lent,
                      },
                    ]}
                  />
                  <Text style={[styles.barAmount, { color: palette.lent }]}>
                    {formatINR(b.interestEarnedPaise)}
                  </Text>
                </View>
                <View style={styles.barTrackRow}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${Math.max(paidPct, b.interestPaidPaise > 0n ? 6 : 0)}%`,
                        backgroundColor: palette.borrowed,
                      },
                    ]}
                  />
                  <Text style={[styles.barAmount, { color: palette.borrowed }]}>
                    {formatINR(b.interestPaidPaise)}
                  </Text>
                </View>
              </View>
            );
          })
        )}
      </Card>

      {/* Principal Flow Chart */}
      <Card>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Principal Flows
        </Text>
        <View style={styles.legend}>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: palette.lent }]} />
            <Text style={[styles.meta, { color: palette.textMuted }]}>Lent</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: palette.info }]} />
            <Text style={[styles.meta, { color: palette.textMuted }]}>Recovered</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: palette.borrowed }]} />
            <Text style={[styles.meta, { color: palette.textMuted }]}>Borrowed</Text>
          </View>
        </View>

        {periodBuckets.length === 0 ? (
          <Text style={[styles.meta, { color: palette.textMuted, paddingVertical: 8 }]}>
            No principal movements recorded in this period yet.
          </Text>
        ) : (
          periodBuckets.map((b) => {
            const lentPct = Number((b.moneyLentPaise * 100n) / maxPrincipalPaise);
            const recPct = Number((b.principalRecoveredPaise * 100n) / maxPrincipalPaise);
            const borPct = Number((b.moneyBorrowedPaise * 100n) / maxPrincipalPaise);
            return (
              <View key={`prin-${b.key}`} style={styles.barBlock}>
                <Text style={[styles.barMonth, { color: palette.text }]}>{b.label}</Text>
                {b.moneyLentPaise > 0n ? (
                  <View style={styles.barTrackRow}>
                    <View
                      style={[
                        styles.barFill,
                        { width: `${Math.max(lentPct, 6)}%`, backgroundColor: palette.lent },
                      ]}
                    />
                    <Text style={[styles.barAmount, { color: palette.lent }]}>
                      Lent {formatINR(b.moneyLentPaise)}
                    </Text>
                  </View>
                ) : null}
                {b.principalRecoveredPaise > 0n ? (
                  <View style={styles.barTrackRow}>
                    <View
                      style={[
                        styles.barFill,
                        { width: `${Math.max(recPct, 6)}%`, backgroundColor: palette.info },
                      ]}
                    />
                    <Text style={[styles.barAmount, { color: palette.info }]}>
                      Rec. {formatINR(b.principalRecoveredPaise)}
                    </Text>
                  </View>
                ) : null}
                {b.moneyBorrowedPaise > 0n ? (
                  <View style={styles.barTrackRow}>
                    <View
                      style={[
                        styles.barFill,
                        { width: `${Math.max(borPct, 6)}%`, backgroundColor: palette.borrowed },
                      ]}
                    />
                    <Text style={[styles.barAmount, { color: palette.borrowed }]}>
                      Borr. {formatINR(b.moneyBorrowedPaise)}
                    </Text>
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </Card>

      {/* Actions */}
      {exportError ? (
        <ExportErrorCard
          title={exportError.title}
          message={exportError.message}
          errorCode={exportError.code}
        />
      ) : null}
      <Button
        label="View Full Transaction Log"
        variant="soft"
        onPress={() => router.push('/transactions')}
      />
      <View style={styles.exportRow}>
        <Button label="Share Summary" onPress={handleShareSummary} style={{ flex: 1 }} />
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
  kvVal: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flexShrink: 1,
  },
  kvValDark: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    flexShrink: 1,
  },
  meta: { fontSize: 12, lineHeight: 17 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginBottom: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  barBlock: { gap: 5, marginTop: 6 },
  barMonth: { fontSize: 12, fontWeight: '700' },
  barTrackRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barFill: { height: 10, borderRadius: 5, maxWidth: '58%' },
  barAmount: { fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'], flexShrink: 1 },
  exportRow: { flexDirection: 'row', gap: Spacing.md, marginTop: 2 },
});
