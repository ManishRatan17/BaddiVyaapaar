import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import {
  CloudStatusBanner,
  DashedEmptyCard,
  OfflineRetryBanner,
  usePalette,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { useSession } from '@/src/auth/SessionGate';
import { computeTotalExpectedMonthlyInterestPaise } from '@/src/domain/expectedInterest';
import { computeLoanPosition, getActiveEvents } from '@/src/domain/interestEngine';
import { formatINR } from '@/src/domain/money';
import { isLoanSettled } from '@/src/domain/settlement';
import type { Direction, Paise, RatePeriod } from '@/src/domain/types';
import { useLedger } from '@/src/state/LedgerContext';

function getMonthAsOfDate(monthKey: string, todayIso: string): string {
  if (monthKey === 'ALL' || monthKey >= todayIso.slice(0, 7)) return todayIso;
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const lastDay = new Date(year, month, 0).getDate();
  return `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`;
}

function getGreetingName(email?: string): string {
  if (!email) return 'Manish';
  const raw = email.split('@')[0]?.replace(/[._-]+/g, ' ').trim();
  if (!raw || raw.length <= 1) return 'Manish';
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function formatMonthLabel(monthKey: string): string {
  if (monthKey === 'ALL') return 'All Time';
  const [y, m] = monthKey.split('-');
  const idx = Number(m) - 1;
  if (Number.isNaN(idx) || idx < 0 || idx > 11) return monthKey;
  return `${MONTH_NAMES[idx]} ${y}`;
}

function getLast12Months(asOfDate: string): string[] {
  const [yearStr, monthStr] = asOfDate.split('-');
  let year = Number(yearStr);
  let month = Number(monthStr);
  const result: string[] = [];
  for (let i = 0; i < 12; i++) {
    result.push(`${year}-${String(month).padStart(2, '0')}`);
    month -= 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
  }
  return result;
}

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
  const { user } = useSession();
  const { ready, error, kpis, lentSummaries, borrowedSummaries, refresh } = useLedger();
  const greetingName = getGreetingName(user?.email);

  const [selectedDirection, setSelectedDirection] = useState<Direction>('LENT');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [interestDueOnly, setInterestDueOnly] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const activeLentSummaries = useMemo(
    () => lentSummaries.filter((s) => !isLoanSettled(s.loan.status, s.position)),
    [lentSummaries]
  );
  const activeBorrowedSummaries = useMemo(
    () => borrowedSummaries.filter((s) => !isLoanSettled(s.loan.status, s.position)),
    [borrowedSummaries]
  );

  // Build dropdown options: All Time + every month present in data + last 12 months
  const monthOptions = useMemo(() => {
    const set = new Set<string>(getLast12Months(kpis.asOfDate));
    for (const s of [...lentSummaries, ...borrowedSummaries]) {
      set.add(s.loan.startDate.slice(0, 7));
      for (const ev of getActiveEvents(s.events)) {
        set.add(ev.effectiveDate.slice(0, 7));
      }
    }
    const sorted = Array.from(set).sort((a, b) => b.localeCompare(a));
    return ['ALL', ...sorted];
  }, [kpis.asOfDate, lentSummaries, borrowedSummaries]);

  // Compute Money Lent & Money Borrowed totals + interest breakdowns for selected month (or All Time)
  const displayStats = useMemo(() => {
    if (selectedMonth === 'ALL') {
      const lentExpectedPaise = computeTotalExpectedMonthlyInterestPaise(
        activeLentSummaries.map((s) => {
          const latestRate = s.ratePeriods[s.ratePeriods.length - 1];
          return {
            principalOutstandingPaise: s.position.principalOutstandingPaise,
            ratePpm: latestRate?.ratePpm ?? 0n,
            ratePeriod: latestRate?.ratePeriod ?? 'MONTHLY',
          };
        })
      );
      const borrowedExpectedPaise = computeTotalExpectedMonthlyInterestPaise(
        activeBorrowedSummaries.map((s) => {
          const latestRate = s.ratePeriods[s.ratePeriods.length - 1];
          return {
            principalOutstandingPaise: s.position.principalOutstandingPaise,
            ratePpm: latestRate?.ratePpm ?? 0n,
            ratePeriod: latestRate?.ratePeriod ?? 'MONTHLY',
          };
        })
      );

      return {
        lentMainPaise: kpis.totalReceivablePaise,
        lentUnpaidIntPaise: kpis.totalReceivableInterestUnpaidPaise,
        lentIntReceivedPaise: kpis.interestCollectedPaise,
        lentExpectedPaise,
        borrowedMainPaise: kpis.totalPayablePaise,
        borrowedUnpaidIntPaise: kpis.totalPayableInterestUnpaidPaise,
        borrowedIntPaidPaise: kpis.interestPaidPaise,
        borrowedExpectedPaise,
        netPaise: kpis.totalReceivablePaise - kpis.totalPayablePaise,
        lentList: activeLentSummaries,
        borrowedList: activeBorrowedSummaries,
      };
    }

    const monthAsOf = getMonthAsOfDate(selectedMonth, kpis.asOfDate);

    let lentPrincipalPaise: Paise = 0n;
    let lentIntReceivedPaise: Paise = 0n;
    let lentUnpaidIntPaise: Paise = 0n;
    const lentExpectedItems: Array<{
      principalOutstandingPaise: Paise;
      ratePpm: bigint;
      ratePeriod: RatePeriod;
    }> = [];

    let borrowedPrincipalPaise: Paise = 0n;
    let borrowedIntPaidPaise: Paise = 0n;
    let borrowedUnpaidIntPaise: Paise = 0n;
    const borrowedExpectedItems: Array<{
      principalOutstandingPaise: Paise;
      ratePpm: bigint;
      ratePeriod: RatePeriod;
    }> = [];

    const lentList = activeLentSummaries.filter((s) =>
      getActiveEvents(s.events).some((e) => e.effectiveDate.startsWith(selectedMonth))
    );
    const borrowedList = activeBorrowedSummaries.filter((s) =>
      getActiveEvents(s.events).some((e) => e.effectiveDate.startsWith(selectedMonth))
    );

    for (const s of lentSummaries) {
      if (s.loan.startDate <= monthAsOf) {
        const pos = computeLoanPosition(
          {
            id: s.loan.id,
            direction: s.loan.direction,
            currency: s.loan.currency,
            agreedPrincipalPaise: s.loan.agreedPrincipalPaise,
            interestMethod: s.loan.interestMethod,
            dayCountConvention: s.loan.dayCountConvention,
            calendarMonthProration: s.loan.calendarMonthProration,
            includeStartDate: s.loan.includeStartDate,
            ratePeriods: s.ratePeriods,
          },
          s.events,
          monthAsOf
        );
        lentUnpaidIntPaise += pos.interestUnpaidPaise;
        if (!isLoanSettled(s.loan.status, pos) && pos.principalOutstandingPaise > 0n) {
          const latestRate = s.ratePeriods[s.ratePeriods.length - 1];
          lentExpectedItems.push({
            principalOutstandingPaise: pos.principalOutstandingPaise,
            ratePpm: latestRate?.ratePpm ?? 0n,
            ratePeriod: latestRate?.ratePeriod ?? 'MONTHLY',
          });
        }
      }

      for (const ev of getActiveEvents(s.events)) {
        if (!ev.effectiveDate.startsWith(selectedMonth)) continue;
        for (const a of ev.allocations) {
          if (a.loanId !== s.loan.id) continue;
          if (
            (ev.type === 'DISBURSEMENT' || ev.type === 'OPENING_BALANCE') &&
            a.component === 'PRINCIPAL'
          ) {
            lentPrincipalPaise += a.amountPaise;
          } else if (ev.type === 'REPAYMENT' && a.component === 'INTEREST') {
            lentIntReceivedPaise += a.amountPaise;
          }
        }
      }
    }

    for (const s of borrowedSummaries) {
      if (s.loan.startDate <= monthAsOf) {
        const pos = computeLoanPosition(
          {
            id: s.loan.id,
            direction: s.loan.direction,
            currency: s.loan.currency,
            agreedPrincipalPaise: s.loan.agreedPrincipalPaise,
            interestMethod: s.loan.interestMethod,
            dayCountConvention: s.loan.dayCountConvention,
            calendarMonthProration: s.loan.calendarMonthProration,
            includeStartDate: s.loan.includeStartDate,
            ratePeriods: s.ratePeriods,
          },
          s.events,
          monthAsOf
        );
        borrowedUnpaidIntPaise += pos.interestUnpaidPaise;
        if (!isLoanSettled(s.loan.status, pos) && pos.principalOutstandingPaise > 0n) {
          const latestRate = s.ratePeriods[s.ratePeriods.length - 1];
          borrowedExpectedItems.push({
            principalOutstandingPaise: pos.principalOutstandingPaise,
            ratePpm: latestRate?.ratePpm ?? 0n,
            ratePeriod: latestRate?.ratePeriod ?? 'MONTHLY',
          });
        }
      }

      for (const ev of getActiveEvents(s.events)) {
        if (!ev.effectiveDate.startsWith(selectedMonth)) continue;
        for (const a of ev.allocations) {
          if (a.loanId !== s.loan.id) continue;
          if (
            (ev.type === 'DISBURSEMENT' || ev.type === 'OPENING_BALANCE') &&
            a.component === 'PRINCIPAL'
          ) {
            borrowedPrincipalPaise += a.amountPaise;
          } else if (ev.type === 'REPAYMENT' && a.component === 'INTEREST') {
            borrowedIntPaidPaise += a.amountPaise;
          }
        }
      }
    }

    const lentMainPaise = lentPrincipalPaise + lentIntReceivedPaise;
    const borrowedMainPaise = borrowedPrincipalPaise + borrowedIntPaidPaise;

    return {
      lentMainPaise,
      lentUnpaidIntPaise,
      lentIntReceivedPaise,
      lentExpectedPaise: computeTotalExpectedMonthlyInterestPaise(lentExpectedItems),
      borrowedMainPaise,
      borrowedUnpaidIntPaise,
      borrowedIntPaidPaise,
      borrowedExpectedPaise: computeTotalExpectedMonthlyInterestPaise(borrowedExpectedItems),
      netPaise: lentMainPaise - borrowedMainPaise,
      lentList,
      borrowedList,
    };
  }, [selectedMonth, kpis, lentSummaries, borrowedSummaries, activeLentSummaries, activeBorrowedSummaries]);

  // Derive overdue loans dynamically (never stored in DB; exclude settled loans)
  const overdueLoans = useMemo(
    () =>
      [...activeLentSummaries, ...activeBorrowedSummaries].filter(
        (s) =>
          s.loan.maturityDate !== null &&
          s.loan.maturityDate < kpis.asOfDate &&
          s.position.totalOutstandingPaise > 0n
      ),
    [activeLentSummaries, activeBorrowedSummaries, kpis.asOfDate]
  );

  const overdueIds = useMemo(
    () => new Set(overdueLoans.map((s) => s.loan.id)),
    [overdueLoans]
  );

  // Expected simple interest for one full month across currently active lendings & borrowings
  const expectedMonthlyInterestPaise = useMemo(
    () =>
      computeTotalExpectedMonthlyInterestPaise(
        activeLentSummaries.map((s) => {
          const latestRate = s.ratePeriods[s.ratePeriods.length - 1];
          return {
            principalOutstandingPaise: s.position.principalOutstandingPaise,
            ratePpm: latestRate?.ratePpm ?? 0n,
            ratePeriod: latestRate?.ratePeriod ?? 'MONTHLY',
          };
        })
      ),
    [activeLentSummaries]
  );

  const expectedBorrowedInterestPaise = useMemo(
    () =>
      computeTotalExpectedMonthlyInterestPaise(
        activeBorrowedSummaries.map((s) => {
          const latestRate = s.ratePeriods[s.ratePeriods.length - 1];
          return {
            principalOutstandingPaise: s.position.principalOutstandingPaise,
            ratePpm: latestRate?.ratePpm ?? 0n,
            ratePeriod: latestRate?.ratePeriod ?? 'MONTHLY',
          };
        })
      ),
    [activeBorrowedSummaries]
  );

  const directionList =
    selectedDirection === 'LENT'
      ? displayStats.lentList
      : displayStats.borrowedList;

  // Show only people who have an active loan; apply Interest Due filter when enabled
  const activeList = useMemo(
    () =>
      interestDueOnly
        ? directionList.filter((item) => item.position.interestUnpaidPaise > 0n)
        : directionList,
    [directionList, interestDueOnly]
  );

  const isLentSelected = selectedDirection === 'LENT';
  const netPrefix = displayStats.netPaise >= 0n ? '+' : '';

  const lentActiveBg = isDark ? 'rgba(16, 185, 129, 0.12)' : '#EBF8F4';
  const lentAccent = isDark ? '#34D399' : '#0B6B53';
  const borrowedActiveBg = isDark ? 'rgba(245, 158, 11, 0.12)' : '#FEF3E2';
  const borrowedAccent = isDark ? '#FBBF24' : '#A65E00';
  const idleCardBg = isDark ? '#141920' : palette.card;
  const idleBorder = isDark ? '#26303D' : palette.border;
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
        {/* Top Row: Greeting + Account Summary + Proper Month Dropdown */}
        <View style={styles.topRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.screenHeading, { color: palette.text }]}>
              Hi, {greetingName}
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.greetingSub, { color: palette.textMuted }]}>
              {user?.email ? `${user.email} · Account & lending summary` : 'Your account & lending summary'}
            </Text>
          </View>
          <Pressable
            onPress={() => setDropdownOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Choose month filter"
            style={({ pressed }) => [
              styles.periodPill,
              {
                backgroundColor: isDark ? '#1B222C' : palette.surfaceSubtle,
                borderColor: isDark ? '#2C3746' : palette.border,
                opacity: pressed ? 0.8 : 1,
              },
            ]}>
            <Text style={[styles.periodText, { color: palette.text }]}>
              {formatMonthLabel(selectedMonth)}
            </Text>
            <Text style={[styles.periodChevron, { color: palette.textSecondary }]}>
              ⌄
            </Text>
          </Pressable>
        </View>

        <CloudStatusBanner />
        {error ? (
          <OfflineRetryBanner
            title="Offline / Local Notice"
            message={error}
            onRetry={() => {
              refresh();
            }}
          />
        ) : null}

        {/* Overdue Strip (only shown when real overdue loans exist) */}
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

        {/* Interactive Side-by-side Money Lent & Money Borrowed Cards */}
        <View style={styles.cardsRow}>
          <Pressable
            onPress={() => setSelectedDirection('LENT')}
            accessibilityRole="button"
            accessibilityState={{ selected: isLentSelected }}
            style={({ pressed }) => [
              styles.summaryCard,
              {
                backgroundColor: isLentSelected ? lentActiveBg : idleCardBg,
                borderColor: isLentSelected ? lentAccent : idleBorder,
                borderWidth: isLentSelected ? 1.5 : 1,
                opacity: pressed ? 0.86 : 1,
              },
            ]}>
            <Text
              style={[
                styles.cardTitle,
                { color: isLentSelected ? lentAccent : palette.textSecondary },
              ]}>
              Money Lent
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.cardAmount, { color: palette.text }]}>
              {formatINR(displayStats.lentMainPaise)}
            </Text>
            <View style={[styles.metricDivider, { backgroundColor: palette.border }]} />
            <View style={styles.metricRow}>
              <Text numberOfLines={1} style={[styles.metricLabel, { color: palette.textMuted }]}>
                Current interest (unpaid)
              </Text>
              <Text style={[styles.metricValue, { color: palette.text }]}>
                {formatINR(displayStats.lentUnpaidIntPaise)}
              </Text>
            </View>
            <View style={styles.metricRow}>
              <Text numberOfLines={1} style={[styles.metricLabel, { color: palette.textMuted }]}>
                Interest received
              </Text>
              <Text style={[styles.metricValue, { color: palette.text }]}>
                {formatINR(displayStats.lentIntReceivedPaise)}
              </Text>
            </View>
            <View style={styles.metricRow}>
              <Text numberOfLines={1} style={[styles.metricLabel, { color: palette.textMuted }]}>
                Expected interest
              </Text>
              <Text style={[styles.metricValue, { color: lentAccent }]}>
                +{formatINR(displayStats.lentExpectedPaise)}/mo
              </Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => setSelectedDirection('BORROWED')}
            accessibilityRole="button"
            accessibilityState={{ selected: !isLentSelected }}
            style={({ pressed }) => [
              styles.summaryCard,
              {
                backgroundColor: !isLentSelected ? borrowedActiveBg : idleCardBg,
                borderColor: !isLentSelected ? borrowedAccent : idleBorder,
                borderWidth: !isLentSelected ? 1.5 : 1,
                opacity: pressed ? 0.86 : 1,
              },
            ]}>
            <Text
              style={[
                styles.cardTitle,
                { color: !isLentSelected ? borrowedAccent : palette.textSecondary },
              ]}>
              Money Borrowed
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.cardAmount, { color: palette.text }]}>
              {formatINR(displayStats.borrowedMainPaise)}
            </Text>
            <View style={[styles.metricDivider, { backgroundColor: palette.border }]} />
            <View style={styles.metricRow}>
              <Text numberOfLines={1} style={[styles.metricLabel, { color: palette.textMuted }]}>
                Current interest (unpaid)
              </Text>
              <Text style={[styles.metricValue, { color: palette.text }]}>
                {formatINR(displayStats.borrowedUnpaidIntPaise)}
              </Text>
            </View>
            <View style={styles.metricRow}>
              <Text numberOfLines={1} style={[styles.metricLabel, { color: palette.textMuted }]}>
                Interest paid
              </Text>
              <Text style={[styles.metricValue, { color: palette.text }]}>
                {formatINR(displayStats.borrowedIntPaidPaise)}
              </Text>
            </View>
            <View style={styles.metricRow}>
              <Text numberOfLines={1} style={[styles.metricLabel, { color: palette.textMuted }]}>
                Expected to pay
              </Text>
              <Text style={[styles.metricValue, { color: borrowedAccent }]}>
                {formatINR(displayStats.borrowedExpectedPaise)}/mo
              </Text>
            </View>
          </Pressable>
        </View>

        {/* Net Position Summary Card */}
        <View
          style={[
            styles.netPositionCard,
            {
              backgroundColor: idleCardBg,
              borderColor: idleBorder,
            },
          ]}>
          <Text style={[styles.netPositionLabel, { color: palette.text }]}>
            Net Position{' '}
            <Text style={{ color: palette.textMuted, fontWeight: '500' }}>
              (Lent − Borrowed)
            </Text>
          </Text>
          <Text
            style={[
              styles.netPositionValue,
              { color: displayStats.netPaise >= 0n ? lentAccent : overdueFg },
            ]}>
            {netPrefix}
            {formatINR(displayStats.netPaise)}
          </Text>
        </View>

        {/* Dynamic Detail List for Selected Card (Lent vs Borrowed) */}
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionEyebrow, { color: palette.textMuted }]}>
              {isLentSelected
                ? `PEOPLE WHO OWE YOU (${activeList.length})`
                : `PEOPLE YOU OWE (${activeList.length})`}
              {selectedMonth !== 'ALL' ? ` · ${formatMonthLabel(selectedMonth)}` : ''}
            </Text>
            <View style={styles.filterPills}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: !interestDueOnly }}
                onPress={() => setInterestDueOnly(false)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: !interestDueOnly
                      ? isLentSelected
                        ? lentActiveBg
                        : borrowedActiveBg
                      : idleCardBg,
                    borderColor: !interestDueOnly
                      ? isLentSelected
                        ? lentAccent
                        : borrowedAccent
                      : idleBorder,
                  },
                ]}>
                <Text
                  style={[
                    styles.filterChipText,
                    {
                      color: !interestDueOnly
                        ? isLentSelected
                          ? lentAccent
                          : borrowedAccent
                        : palette.textMuted,
                    },
                  ]}>
                  All
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: interestDueOnly }}
                onPress={() => setInterestDueOnly(true)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: interestDueOnly
                      ? isLentSelected
                        ? lentActiveBg
                        : borrowedActiveBg
                      : idleCardBg,
                    borderColor: interestDueOnly
                      ? isLentSelected
                        ? lentAccent
                        : borrowedAccent
                      : idleBorder,
                  },
                ]}>
                <Text
                  style={[
                    styles.filterChipText,
                    {
                      color: interestDueOnly
                        ? isLentSelected
                          ? lentAccent
                          : borrowedAccent
                        : palette.textMuted,
                    },
                  ]}>
                  Interest Due
                </Text>
              </Pressable>
            </View>
          </View>

          {activeList.length === 0 ? (
            <DashedEmptyCard
              title={
                !ready
                  ? 'Loading Ledger...'
                  : interestDueOnly
                    ? 'No Interest Due'
                    : selectedMonth !== 'ALL'
                      ? `No Activity in ${formatMonthLabel(selectedMonth)}`
                      : isLentSelected
                        ? 'No Lent Loans Yet'
                        : 'No Borrowed Loans Yet'
              }
              description={
                interestDueOnly
                  ? 'No active loans currently have unpaid accrued interest.'
                  : selectedMonth !== 'ALL'
                    ? 'Switch the month filter to All Time to view all recorded loans.'
                    : isLentSelected
                      ? 'Record your first lent loan to track principal, interest, and due dates.'
                      : 'Keep track of money borrowed separately from money lent.'
              }
              actionLabel={
                interestDueOnly
                  ? 'Show All'
                  : selectedMonth !== 'ALL'
                    ? 'Show All Time'
                    : '+ New Loan'
              }
              onAction={() =>
                interestDueOnly
                  ? setInterestDueOnly(false)
                  : selectedMonth !== 'ALL'
                    ? setSelectedMonth('ALL')
                    : router.push(`/add-loan?direction=${selectedDirection}`)
              }
            />
          ) : (
            activeList.map((item) => {
              const latestRate = item.ratePeriods[item.ratePeriods.length - 1];
              const isOverdue = overdueIds.has(item.loan.id);
              const rowAccent = isLentSelected ? lentAccent : borrowedAccent;
              const rowAvatarBg = isLentSelected
                ? isDark
                  ? '#0E2E24'
                  : '#E6F4F0'
                : palette.borrowedBg;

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
                  <View style={[styles.avatar, { backgroundColor: rowAvatarBg }]}>
                    <Text style={[styles.avatarText, { color: rowAccent }]}>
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
                        <View
                          style={[styles.overdueDot, { backgroundColor: overdueFg }]}
                        />
                      ) : null}
                    </View>
                    <Text style={[styles.personMeta, { color: palette.textMuted }]}>
                      {isLentSelected ? 'Lent' : 'Borrowed'}
                      {latestRate
                        ? ` · ${formatRateCompact(latestRate.ratePpm, latestRate.ratePeriod)}`
                        : ''}
                      {` · ${item.loan.interestMethod === 'FLAT_SIMPLE'
                        ? 'Flat Simple'
                        : 'Reducing Simple'
                        }`}
                    </Text>
                  </View>

                  <View style={styles.personAmounts}>
                    <Text style={[styles.personTotal, { color: rowAccent }]}>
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
      </ScrollView>

      {/* Floating + New Loan Pill FAB */}
      <Pressable
        onPress={() =>
          router.push(`/add-loan?direction=${selectedDirection}`)
        }
        accessibilityRole="button"
        accessibilityLabel="Create new loan"
        style={({ pressed }) => [
          styles.fab,
          { backgroundColor: fabBg, opacity: pressed ? 0.86 : 1 },
        ]}>
        <Text style={styles.fabText}>+ New Loan</Text>
      </Pressable>

      {/* Proper Month Picker Dropdown Modal */}
      <Modal
        visible={dropdownOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setDropdownOpen(false)}>
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setDropdownOpen(false)}>
          <Pressable
            style={[
              styles.dropdownSheet,
              {
                backgroundColor: isDark ? '#141920' : palette.card,
                borderColor: isDark ? '#26303D' : palette.border,
              },
            ]}
            onPress={(e) => e.stopPropagation()}>
            <View style={styles.dropdownHeader}>
              <Text style={[styles.dropdownTitle, { color: palette.text }]}>
                Select Month
              </Text>
              <Pressable onPress={() => setDropdownOpen(false)}>
                <Text style={{ color: lentAccent, fontWeight: '700', fontSize: 14 }}>
                  Done
                </Text>
              </Pressable>
            </View>

            <ScrollView style={styles.dropdownScroll} showsVerticalScrollIndicator={false}>
              {monthOptions.map((option) => {
                const active = option === selectedMonth;
                return (
                  <Pressable
                    key={option}
                    onPress={() => {
                      setSelectedMonth(option);
                      setDropdownOpen(false);
                    }}
                    style={[
                      styles.dropdownRow,
                      {
                        borderTopColor: palette.border,
                        backgroundColor: active
                          ? isDark
                            ? 'rgba(16, 185, 129, 0.14)'
                            : '#EBF8F4'
                          : 'transparent',
                      },
                    ]}>
                    <Text
                      style={[
                        styles.dropdownOptionText,
                        {
                          color: active ? lentAccent : palette.text,
                          fontWeight: active ? '800' : '600',
                        },
                      ]}>
                      {formatMonthLabel(option)}
                    </Text>
                    {active ? (
                      <Text style={{ color: lentAccent, fontWeight: '800', fontSize: 16 }}>
                        ✓
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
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
  greetingSub: {
    fontSize: 12,
    fontWeight: '500',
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

  cardsRow: {
    flexDirection: 'row',
    gap: Spacing.md,
    marginTop: 2,
  },
  summaryCard: {
    flex: 1,
    borderRadius: Radius.xl,
    paddingHorizontal: 16,
    paddingVertical: 18,
    gap: 4,
  },
  cardTitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.2,
    flexShrink: 1,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  estBadge: {
    borderWidth: 1,
    borderRadius: Radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  estBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  cardEstLine: {
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  metricDivider: {
    height: 1,
    marginVertical: 6,
  },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    paddingVertical: 1.5,
  },
  metricLabel: {
    fontSize: 10,
    fontWeight: '500',
    flex: 1,
  },
  metricValue: {
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  netPositionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: Radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: Spacing.sm,
  },
  netPositionLabel: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  netPositionValue: {
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  filterPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  filterChip: {
    borderWidth: 1,
    borderRadius: Radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  filterChipText: {
    fontSize: 11,
    fontWeight: '700',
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

  sectionBlock: {
    marginTop: 4,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  sectionEyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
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

  // Month Dropdown Modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  dropdownSheet: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    borderTopWidth: 1,
    maxHeight: '60%',
    paddingBottom: 24,
  },
  dropdownHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.lg,
  },
  dropdownTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  dropdownScroll: {
    flexGrow: 0,
  },
  dropdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
    paddingVertical: 14,
    borderTopWidth: 1,
  },
  dropdownOptionText: {
    fontSize: 15,
  },
});
