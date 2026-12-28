import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { Card, usePalette } from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import type { RatePeriod } from '@/src/domain/types';
import { useLedger } from '@/src/state/LedgerContext';

type PeriodView = 'MONTHLY' | 'WEEKLY' | 'YEARLY' | 'ALL';

const PERIOD_CYCLE: readonly PeriodView[] = ['MONTHLY', 'WEEKLY', 'YEARLY', 'ALL'];

const PERIOD_LABELS: Record<PeriodView, string> = {
  MONTHLY: 'Monthly',
  WEEKLY: 'Weekly',
  YEARLY: 'Yearly',
  ALL: 'All Time',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatRateCompact(ratePpm: bigint, period: RatePeriod): string {
  const whole = ratePpm / 10_000n;
  const frac = (ratePpm % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  const num = frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
  return `${num}%/${period === 'MONTHLY' ? 'mo' : 'yr'}`;
}

export default function HomeDashboardScreen() {
  const router = useRouter();
  const scheme = useColorScheme();
  const palette = usePalette();
  const isDark = scheme === 'dark';
  const { ready, error, kpis, lentSummaries, borrowedSummaries } = useLedger();

  const [periodView, setPeriodView] = useState<PeriodView>('MONTHLY');

  const cyclePeriod = () => {
    const nextIdx = (PERIOD_CYCLE.indexOf(periodView) + 1) % PERIOD_CYCLE.length;
    setPeriodView(PERIOD_CYCLE[nextIdx]);
  };

  // Derive overdue loans dynamically (never stored in DB)
  const overdueLoans = useMemo(
    () =>
      [...lentSummaries, ...borrowedSummaries].filter(
        (s) =>
          s.loan.maturityDate !== null &&
          s.loan.maturityDate < kpis.asOfDate &&
          s.position.totalOutstandingPaise > 0n
      ),
    [lentSummaries, borrowedSummaries, kpis.asOfDate]
  );

  const overdueIds = useMemo(
    () => new Set(overdueLoans.map((s) => s.loan.id)),
    [overdueLoans]
  );

  const netPositionPaise = kpis.totalReceivablePaise - kpis.totalPayablePaise;
  const netPrefix = netPositionPaise >= 0n ? '+' : '';

  const lentCardBg = isDark ? 'rgba(16, 185, 129, 0.11)' : '#EBF8F4';
  const lentBorder = isDark ? '#10B981' : '#0B6B53';
  const borrowedCardBg = isDark ? '#141920' : palette.card;
  const borrowedBorder = isDark ? '#26303D' : palette.border;
  const overdueBg = isDark ? 'rgba(244, 63, 94, 0.16)' : '#FEECEC';
  const overdueBorder = isDark ? 'rgba(244, 63, 94, 0.45)' : '#FCA5A5';
  const overdueFg = isDark ? '#FB7185' : '#B91C1C';
  const fabBg = '#10B981';

  return (
    <View style={[styles.container, { backgroundColor: palette.background }]}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
        {/* Top Row: View Label + Period Selector Pill */}
        <View style={styles.topRow}>
          <Text style={[styles.screenHeading, { color: palette.text }]}>
            Lent vs Borrowed
          </Text>
          <Pressable
            onPress={cyclePeriod}
            accessibilityRole="button"
            accessibilityLabel="Switch summary period"
            style={({ pressed }) => [
              styles.periodPill,
              {
                backgroundColor: isDark ? '#1B222C' : palette.surfaceSubtle,
                borderColor: isDark ? '#2C3746' : palette.border,
                opacity: pressed ? 0.8 : 1,
              },
            ]}>
            <Text style={[styles.periodText, { color: palette.text }]}>
              {PERIOD_LABELS[periodView]}
            </Text>
            <Text style={[styles.periodChevron, { color: palette.textSecondary }]}>
              ⌄
            </Text>
          </Pressable>
        </View>

        {error ? (
          <Card
            elevated={false}
            style={{
              backgroundColor: palette.borrowedBg,
              borderColor: palette.borrowed,
              padding: Spacing.md,
            }}>
            <Text style={[styles.noticeText, { color: palette.borrowed }]}>
              {error}
            </Text>
          </Card>
        ) : null}

        {/* Overdue Pill Strip (only shown when real overdue loans exist) */}
        {overdueLoans.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.overdueRow}>
            <Text style={[styles.overdueLabel, { color: overdueFg }]}>
              OVERDUE:
            </Text>
            {overdueLoans.map((item) => (
              <Pressable
                key={item.loan.id}
                onPress={() => router.push(`/loan/${item.loan.id}`)}
                style={[
                  styles.overduePill,
                  { backgroundColor: overdueBg, borderColor: overdueBorder },
                ]}>
                <Text style={[styles.overduePillText, { color: palette.text }]}>
                  {item.person.name.split(' ')[0]}{' '}
                  {formatINR(item.position.totalOutstandingPaise)}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        {/* Side-by-side Money Lent & Money Borrowed Cards */}
        <View style={styles.cardsRow}>
          <Pressable
            onPress={() => router.push('/(tabs)/lent')}
            style={({ pressed }) => [
              styles.summaryCard,
              {
                backgroundColor: lentCardBg,
                borderColor: lentBorder,
                opacity: pressed ? 0.86 : 1,
              },
            ]}>
            <Text style={[styles.cardTitle, { color: isDark ? '#34D399' : '#0B6B53' }]}>
              Money Lent
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.cardAmount, { color: palette.text }]}>
              {formatINR(kpis.totalReceivablePaise)}
            </Text>
            <Text style={[styles.cardSub, { color: palette.textMuted }]}>
              +{formatINR(kpis.totalReceivableInterestUnpaidPaise)} int.
            </Text>
          </Pressable>

          <Pressable
            onPress={() => router.push('/(tabs)/borrowed')}
            style={({ pressed }) => [
              styles.summaryCard,
              {
                backgroundColor: borrowedCardBg,
                borderColor: borrowedBorder,
                opacity: pressed ? 0.86 : 1,
              },
            ]}>
            <Text style={[styles.cardTitle, { color: palette.textSecondary }]}>
              Money Borrowed
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.cardAmount, { color: palette.text }]}>
              {formatINR(kpis.totalPayablePaise)}
            </Text>
            <Text style={[styles.cardSub, { color: palette.textMuted }]}>
              +{formatINR(kpis.totalPayableInterestUnpaidPaise)} int.
            </Text>
          </Pressable>
        </View>

        {/* Right-aligned Net Position Pill */}
        <View style={styles.netRow}>
          <View
            style={[
              styles.netPill,
              {
                backgroundColor: isDark ? '#141920' : palette.card,
                borderColor: isDark ? '#26303D' : palette.border,
              },
            ]}>
            <Text
              style={[
                styles.netPillText,
                {
                  color:
                    netPositionPaise >= 0n
                      ? isDark
                        ? '#34D399'
                        : '#0B6B53'
                      : overdueFg,
                },
              ]}>
              Net {netPrefix}
              {formatINR(netPositionPaise)}
            </Text>
          </View>
        </View>

        {/* PEOPLE WHO OWE YOU */}
        <View style={styles.sectionBlock}>
          <Text style={[styles.sectionEyebrow, { color: palette.textMuted }]}>
            PEOPLE WHO OWE YOU ({lentSummaries.length})
          </Text>

          {lentSummaries.length === 0 ? (
            <View style={[styles.emptyRow, { borderTopColor: palette.border }]}>
              <Text style={[styles.emptyText, { color: palette.textMuted }]}>
                {ready
                  ? 'No one owes you money yet. Tap "+ New Loan" below to record one.'
                  : 'Loading ledger...'}
              </Text>
            </View>
          ) : (
            lentSummaries.map((item) => {
              const latestRate = item.ratePeriods[item.ratePeriods.length - 1];
              const isOverdue = overdueIds.has(item.loan.id);
              return (
                <Pressable
                  key={item.loan.id}
                  onPress={() => router.push(`/loan/${item.loan.id}`)}
                  style={({ pressed }) => [
                    styles.personRow,
                    {
                      borderBottomColor: palette.border,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}>
                  <View
                    style={[
                      styles.avatar,
                      { backgroundColor: isDark ? '#0E2E24' : '#E6F4F0' },
                    ]}>
                    <Text
                      style={[
                        styles.avatarText,
                        { color: isDark ? '#34D399' : '#0B6B53' },
                      ]}>
                      {getInitials(item.person.name)}
                    </Text>
                  </View>

                  <View style={styles.personInfo}>
                    <View style={styles.nameLine}>
                      <Text
                        numberOfLines={1}
                        style={[styles.personName, { color: palette.text }]}>
                        {item.person.name}
                      </Text>
                      {isOverdue ? (
                        <View style={[styles.overdueDot, { backgroundColor: overdueFg }]} />
                      ) : null}
                    </View>
                    <Text style={[styles.personMeta, { color: palette.textMuted }]}>
                      Lent
                      {latestRate
                        ? ` · ${formatRateCompact(latestRate.ratePpm, latestRate.ratePeriod)}`
                        : ''}
                      {` · ${item.loan.interestMethod === 'FLAT_SIMPLE' ? 'Flat' : 'Reducing'}`}
                    </Text>
                  </View>

                  <View style={styles.personAmounts}>
                    <Text
                      style={[
                        styles.personTotal,
                        { color: isDark ? '#34D399' : '#0B6B53' },
                      ]}>
                      {formatINR(item.position.totalOutstandingPaise)}
                    </Text>
                    <Text style={[styles.personBreakdown, { color: palette.textMuted }]}>
                      {formatINR(item.position.principalOutstandingPaise)} +{' '}
                      {formatINR(item.position.interestUnpaidPaise)} int.
                    </Text>
                  </View>
                </Pressable>
              );
            })
          )}
        </View>

        {/* PEOPLE YOU OWE (shown when borrowed loans exist) */}
        {borrowedSummaries.length > 0 ? (
          <View style={styles.sectionBlock}>
            <Text style={[styles.sectionEyebrow, { color: palette.textMuted }]}>
              PEOPLE YOU OWE ({borrowedSummaries.length})
            </Text>

            {borrowedSummaries.map((item) => {
              const latestRate = item.ratePeriods[item.ratePeriods.length - 1];
              const isOverdue = overdueIds.has(item.loan.id);
              return (
                <Pressable
                  key={item.loan.id}
                  onPress={() => router.push(`/loan/${item.loan.id}`)}
                  style={({ pressed }) => [
                    styles.personRow,
                    {
                      borderBottomColor: palette.border,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}>
                  <View
                    style={[
                      styles.avatar,
                      { backgroundColor: palette.borrowedBg },
                    ]}>
                    <Text
                      style={[
                        styles.avatarText,
                        { color: palette.borrowed },
                      ]}>
                      {getInitials(item.person.name)}
                    </Text>
                  </View>

                  <View style={styles.personInfo}>
                    <View style={styles.nameLine}>
                      <Text
                        numberOfLines={1}
                        style={[styles.personName, { color: palette.text }]}>
                        {item.person.name}
                      </Text>
                      {isOverdue ? (
                        <View style={[styles.overdueDot, { backgroundColor: overdueFg }]} />
                      ) : null}
                    </View>
                    <Text style={[styles.personMeta, { color: palette.textMuted }]}>
                      Borrowed
                      {latestRate
                        ? ` · ${formatRateCompact(latestRate.ratePpm, latestRate.ratePeriod)}`
                        : ''}
                      {` · ${item.loan.interestMethod === 'FLAT_SIMPLE' ? 'Flat' : 'Reducing'}`}
                    </Text>
                  </View>

                  <View style={styles.personAmounts}>
                    <Text style={[styles.personTotal, { color: palette.borrowed }]}>
                      {formatINR(item.position.totalOutstandingPaise)}
                    </Text>
                    <Text style={[styles.personBreakdown, { color: palette.textMuted }]}>
                      {formatINR(item.position.principalOutstandingPaise)} +{' '}
                      {formatINR(item.position.interestUnpaidPaise)} int.
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </ScrollView>

      {/* Floating + New Loan Pill FAB */}
      <Pressable
        onPress={() => router.push('/add-loan')}
        accessibilityRole="button"
        accessibilityLabel="Create new loan"
        style={({ pressed }) => [
          styles.fab,
          { backgroundColor: fabBg, opacity: pressed ? 0.86 : 1 },
        ]}>
        <Text style={styles.fabText}>+ New Loan</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  screen: { flex: 1 },
  content: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    paddingBottom: 96,
    gap: Spacing.md,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  screenHeading: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  periodPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  periodText: { fontSize: 12, fontWeight: '700' },
  periodChevron: { fontSize: 14, fontWeight: '700', marginTop: -3 },
  noticeText: { fontSize: 12, fontWeight: '600', lineHeight: 17 },

  // Overdue strip
  overdueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  overdueLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  overduePill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  overduePillText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },

  // Summary cards
  cardsRow: {
    flexDirection: 'row',
    gap: Spacing.md,
    marginTop: 2,
  },
  summaryCard: {
    flex: 1,
    borderRadius: Radius.xl,
    borderWidth: 1.25,
    paddingHorizontal: 16,
    paddingVertical: 18,
    gap: 4,
  },
  cardTitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  cardAmount: {
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.7,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  cardSub: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },

  // Net pill
  netRow: {
    alignItems: 'flex-end',
    marginTop: -2,
  },
  netPill: {
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  netPillText: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },

  // People list
  sectionBlock: {
    marginTop: 4,
  },
  sectionEyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 8,
  },
  emptyRow: {
    borderTopWidth: 1,
    paddingVertical: 20,
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 19,
  },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    gap: 12,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  personInfo: {
    flex: 1,
    gap: 3,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  personName: {
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  overdueDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  personMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  personAmounts: {
    alignItems: 'flex-end',
    gap: 2,
  },
  personTotal: {
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  personBreakdown: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },

  // Floating + New Loan button
  fab: {
    position: 'absolute',
    right: 16,
    bottom: 18,
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderRadius: Radius.pill,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 6,
  },
  fabText: {
    color: '#052E1C',
    fontSize: 15,
    fontWeight: '800',
  },
});
