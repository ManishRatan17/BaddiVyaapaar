import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  Badge,
  Button,
  Card,
  CloudStatusBanner,
  ConfirmDialogModal,
  Field,
  InlineBanner,
  NotFoundCard,
  SectionHeader,
  SegmentedControl,
  TransactionRow,
  usePalette,
  useToast,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { parseLocalDate } from '@/src/domain/dates';
import { computeMonthlyInterestPaise } from '@/src/domain/expectedInterest';
import {
  addMonthsClamped,
  formatMonthsCompleted,
  formatPrettyDate,
  formatRatePpm,
  ordinalLabel,
} from '@/src/domain/format';
import { formatINR, percentToRatePpm } from '@/src/domain/money';
import { isLoanSettled } from '@/src/domain/settlement';
import {
  assertOnOrAfterDate,
  validateInterestRate,
} from '@/src/domain/validations';
import type { RatePeriod } from '@/src/domain/types';
import { useLedger } from '@/src/state/LedgerContext';
import { getTodayLocalDate } from '@/src/utils/id';

function formatEventLabel(type: string): string {
  switch (type) {
    case 'DISBURSEMENT':
      return 'Disbursement';
    case 'OPENING_BALANCE':
      return 'Opening Balance';
    case 'REPAYMENT':
      return 'Payment';
    case 'REVERSAL':
      return 'Reversal';
    case 'WAIVER':
      return 'Waiver';
    case 'WRITE_OFF':
      return 'Write-off';
    case 'FEE':
      return 'Fee';
    default:
      return type;
  }
}

export default function LoanDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const palette = usePalette();
  const { showToast } = useToast();
  const {
    isOnline,
    getLoanSummary,
    changeInterestRate,
  } = useLedger();

  const summary = id ? getLoanSummary(id) : undefined;

  const [rateModalOpen, setRateModalOpen] = useState(false);
  const [showAccrualSchedule, setShowAccrualSchedule] = useState(false);

  // Change Interest Rate
  const [newRate, setNewRate] = useState('');
  const [newRatePeriod, setNewRatePeriod] = useState<RatePeriod>('MONTHLY');
  const [newRateDate, setNewRateDate] = useState(getTodayLocalDate());
  const [newRateReason, setNewRateReason] = useState('');

  const [saving, setSaving] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  if (!summary) {
    return (
      <NotFoundCard
        title="Loan Not Found"
        description="We couldn't find this loan record. It may have been removed or is unavailable."
        primaryLabel="Back to Dashboard"
        onPrimary={() => router.replace('/(tabs)')}
      />
    );
  }

  const { loan, person, position, events, ratePeriods } = summary;
  const isLent = loan.direction === 'LENT';
  const settled = isLoanSettled(loan.status, position);
  const accent = isLent ? palette.lent : palette.borrowed;
  const accentBg = isLent ? palette.lentBg : palette.borrowedBg;
  const activeRate = ratePeriods[ratePeriods.length - 1];

  const reversedIds = new Set(
    events
      .filter((e) => e.type === 'REVERSAL' && e.reversesEventId)
      .map((e) => e.reversesEventId as string)
  );

  // Principal recovery progress (%)
  const repaidPct =
    position.principalDisbursedPaise > 0n
      ? Math.min(
        100,
        Number((position.principalRepaidPaise * 100n) / position.principalDisbursedPaise)
      )
      : 0;

  // Build unified audit log: transactions + interest rate changes (newest first)
  const sortedRatePeriods = [...ratePeriods].sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom)
  );
  // Derive monthly "Interest Accrued" display rows (1st Month, 2nd Month, ...) up to asOfDate
  const accrualRows: Array<{
    kind: 'ACCRUAL';
    date: string;
    key: string;
    monthIndex: number;
    amountPaise: bigint;
  }> = [];
  if (position.principalDisbursedPaise > 0n && activeRate) {
    const startParsed = parseLocalDate(loan.startDate);
    const endParsed = parseLocalDate(position.asOfDate);
    let completedMonths =
      (endParsed.year - startParsed.year) * 12 + (endParsed.month - startParsed.month);
    if (endParsed.day < startParsed.day) completedMonths -= 1;
    completedMonths = Math.max(0, Math.min(completedMonths, 24));
    const principalBase =
      loan.interestMethod === 'FLAT_SIMPLE'
        ? position.principalDisbursedPaise
        : position.principalOutstandingPaise > 0n
          ? position.principalOutstandingPaise
          : position.principalDisbursedPaise;
    for (let m = 1; m <= completedMonths; m++) {
      const cycleDate = addMonthsClamped(loan.startDate, m);
      const rateForCycle =
        [...sortedRatePeriods].reverse().find((rp) => rp.effectiveFrom <= cycleDate) ??
        activeRate;
      const amt = computeMonthlyInterestPaise(
        principalBase,
        rateForCycle.ratePpm,
        rateForCycle.ratePeriod
      );
      if (amt > 0n) {
        accrualRows.push({
          kind: 'ACCRUAL',
          date: cycleDate,
          key: `accrual-${m}-${cycleDate}`,
          monthIndex: m,
          amountPaise: amt,
        });
      }
    }
  }

  // Build unified audit log: transactions + rate changes + optional monthly accrual rows (newest first)
  const timelineItems: Array<
    | { kind: 'EVENT'; date: string; key: string; event: (typeof events)[number] }
    | {
        kind: 'RATE_CHANGE';
        date: string;
        key: string;
        fromRatePpm: bigint;
        fromPeriod: RatePeriod;
        toRatePpm: bigint;
        toPeriod: RatePeriod;
      }
    | {
        kind: 'ACCRUAL';
        date: string;
        key: string;
        monthIndex: number;
        amountPaise: bigint;
      }
  > = [
    ...events.map((event) => ({
      kind: 'EVENT' as const,
      date: event.effectiveDate,
      key: event.id,
      event,
    })),
    ...(showAccrualSchedule ? accrualRows : []),
    ...sortedRatePeriods.slice(1).map((curr, idx) => {
      const prev = sortedRatePeriods[idx];
      return {
        kind: 'RATE_CHANGE' as const,
        date: curr.effectiveFrom,
        key: `rate-${curr.effectiveFrom}-${idx}`,
        fromRatePpm: prev.ratePpm,
        fromPeriod: prev.ratePeriod,
        toRatePpm: curr.ratePpm,
        toPeriod: curr.ratePeriod,
      };
    }),
  ].sort((a, b) => {
    const cmp = b.date.localeCompare(a.date);
    if (cmp !== 0) return cmp;
    const rank = (k: 'RATE_CHANGE' | 'EVENT' | 'ACCRUAL') =>
      k === 'RATE_CHANGE' ? 0 : k === 'EVENT' ? 1 : 2;
    return rank(a.kind) - rank(b.kind);
  });

  const handleShareStatement = async () => {
    const monthsText = formatMonthsCompleted(loan.startDate, position.asOfDate);
    const rateText = activeRate
      ? formatRatePpm(activeRate.ratePpm, activeRate.ratePeriod)
      : '0%';
    const recentPayments = [...events]
      .filter((e) => e.type === 'REPAYMENT' && !reversedIds.has(e.id))
      .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))
      .slice(0, 10)
      .map((ev) => {
        const p = ev.allocations
          .filter((a) => a.component === 'PRINCIPAL')
          .reduce((s, a) => s + a.amountPaise, 0n);
        const i = ev.allocations
          .filter((a) => a.component === 'INTEREST')
          .reduce((s, a) => s + a.amountPaise, 0n);
        const tot = p + i;
        const splitParts: string[] = [];
        if (i > 0n) splitParts.push(`Int ${formatINR(i)}`);
        if (p > 0n) splitParts.push(`Prin ${formatINR(p)}`);
        return `- ${formatPrettyDate(ev.effectiveDate)}: ${formatINR(tot)}${
          splitParts.length > 0 ? ` (${splitParts.join(' · ')})` : ''
        }${ev.paymentMethod ? ` [${ev.paymentMethod}]` : ''}`;
      });

    const lines = [
      `BaddiVyaapaar Loan Statement`,
      `Person: ${person.name}`,
      `Type: ${isLent ? 'Money Lent' : 'Money Borrowed'}${settled ? ' (Settled)' : ''}`,
      `Start Date: ${formatPrettyDate(loan.startDate)}${monthsText ? ` (${monthsText})` : ''}`,
      `Interest Rate: ${rateText}`,
      ``,
      `Principal Disbursed: ${formatINR(position.principalDisbursedPaise)}`,
      `Principal Outstanding: ${formatINR(position.principalOutstandingPaise)}`,
      `Interest Accrued: ${formatINR(position.interestAccruedPaise)}`,
      `Interest ${isLent ? 'Collected' : 'Paid'}: ${formatINR(position.interestPaidPaise)}`,
      `Interest Unpaid: ${formatINR(position.interestUnpaidPaise)}`,
      `Total Outstanding: ${formatINR(position.totalOutstandingPaise)}`,
      ``,
      recentPayments.length > 0
        ? `Recent Payments:\n${recentPayments.join('\n')}`
        : 'Recent Payments: None yet',
    ];

    try {
      await Share.share({
        title: `${person.name} — Loan Statement`,
        message: lines.join('\n'),
      });
    } catch {
      showToast({
        tone: 'error',
        title: 'Share Failed',
        subtitle: 'Could not open the share sheet.',
      });
    }
  };

  const commitRateChange = async (ratePpm: bigint) => {
    try {
      setSaving(true);
      await changeInterestRate({
        loanId: loan.id,
        effectiveFrom: newRateDate,
        ratePpm,
        ratePeriod: newRatePeriod,
        reason: newRateReason.trim() || undefined,
      });
      setNewRate('');
      setNewRateReason('');
      setRateModalOpen(false);
      showToast({
        tone: 'success',
        title: 'Rate Updated',
        subtitle: `Applies from ${newRateDate} onward. Past accruals unchanged.`,
      });
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Could Not Change Rate',
        subtitle: err instanceof Error ? err.message : 'Check rate and effective date.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleChangeRate = async () => {
    try {
      parseLocalDate(newRateDate);
      assertOnOrAfterDate(newRateDate, loan.startDate, 'Rate change date', 'loan start date');
      if (ratePeriods.some((rp) => rp.effectiveFrom === newRateDate)) {
        showToast({
          tone: 'warning',
          title: 'Duplicate Date',
          subtitle: `A rate period already exists on ${newRateDate}.`,
        });
        return;
      }
      const ratePpm = percentToRatePpm(newRate);
      const rateCheck = validateInterestRate(ratePpm, newRatePeriod);
      if (!rateCheck.ok) {
        showToast({
          tone: 'error',
          title: 'Invalid Rate',
          subtitle: rateCheck.error,
        });
        return;
      }
      if (rateCheck.warning) {
        setPendingConfirm({
          title: 'Please Double-Check',
          message: rateCheck.warning,
          confirmLabel: 'Confirm & Apply',
          onConfirm: () => commitRateChange(ratePpm),
        });
        return;
      }
      await commitRateChange(ratePpm);
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Could Not Change Rate',
        subtitle: err instanceof Error ? err.message : 'Check rate and effective date.',
      });
    }
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}>
      <Stack.Screen
        options={{
          title: 'Loan Detail',
          headerRight: !settled
            ? () => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Change interest rate"
                hitSlop={8}
                onPress={() => setRateModalOpen(true)}
                style={[
                  styles.changeRateBtn,
                  {
                    backgroundColor: palette.surfaceSubtle,
                    borderColor: palette.borderStrong,
                  },
                ]}>
                <Text style={[styles.changeRateText, { color: palette.text }]}>
                  Change Rate
                </Text>
              </Pressable>
            )
            : undefined,
        }}
      />
      {/* Hero Summary Card */}
      <CloudStatusBanner />
      <Card style={styles.heroCard}>
        <View style={styles.heroHeader}>
          <View style={[styles.avatar, { backgroundColor: accentBg }]}>
            <Text style={[styles.avatarText, { color: accent }]}>
              {person.name.charAt(0).toUpperCase()}
            </Text>
          </View>
          <View style={styles.heroIdentity}>
            <Text numberOfLines={1} style={[styles.personName, { color: palette.text }]}>
              {person.name}
            </Text>
            <Text style={[styles.heroCaption, { color: palette.textMuted }]}>
              Started {formatPrettyDate(loan.startDate)}
              {formatMonthsCompleted(loan.startDate, position.asOfDate)
                ? ` · ${formatMonthsCompleted(loan.startDate, position.asOfDate)}`
                : ''}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Badge
              label={isLent ? 'Lent' : 'Borrowed'}
              tone={isLent ? 'lent' : 'borrowed'}
            />
            {settled ? <Badge label="Settled" tone="info" /> : null}
          </View>
        </View>

        <View style={styles.heroAmountBlock}>
          <Text style={[styles.amountLabel, { color: palette.textMuted }]}>
            Total Outstanding
          </Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.heroAmount, { color: palette.text }]}>
            {formatINR(position.totalOutstandingPaise)}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.termValue, { color: palette.text, fontSize: 17 }]}
          >
            {activeRate
              ? formatRatePpm(activeRate.ratePpm, activeRate.ratePeriod)
              : '0%'}
          </Text>
        </View>

        {/* Subtle Principal Recovery Progress Bar */}
        <View style={styles.progressBlock}>
          <View style={styles.progressHeader}>
            <Text style={[styles.progressLabel, { color: palette.textMuted }]}>
              Principal {isLent ? 'recovered' : 'repaid'}
            </Text>
            <Text style={[styles.progressPct, { color: accent }]}>{repaidPct}%</Text>
          </View>
          <View style={[styles.progressTrack, { backgroundColor: palette.surfaceSubtle }]}>
            <View
              style={[
                styles.progressFill,
                { width: `${repaidPct}%`, backgroundColor: accent },
              ]}
            />
          </View>
          <Text style={[styles.progressSub, { color: palette.textMuted }]}>
            {formatINR(position.principalRepaidPaise)} of{' '}
            {formatINR(position.principalDisbursedPaise)} principal
          </Text>
        </View>

        <View style={[styles.divider, { backgroundColor: palette.border }]} />

        {/* Clean 2x2 Financial Breakdown Grid */}
        <View style={styles.gridRow}>
          <View style={[styles.metricTile, { backgroundColor: palette.surfaceSubtle }]}>
            <Text style={[styles.metricLabel, { color: palette.textMuted }]}>
              Principal Due
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.metricVal, { color: palette.text }]}>
              {formatINR(position.principalOutstandingPaise)}
            </Text>
          </View>
          <View style={[styles.metricTile, { backgroundColor: palette.surfaceSubtle }]}>
            <Text style={[styles.metricLabel, { color: palette.textMuted }]}>
              Interest Accrued
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.metricVal, { color: palette.text }]}>
              {formatINR(position.interestAccruedPaise)}
            </Text>
          </View>
        </View>

        <View style={styles.gridRow}>
          <View style={[styles.metricTile, { backgroundColor: palette.surfaceSubtle }]}>
            <Text style={[styles.metricLabel, { color: palette.textMuted }]}>
              Interest {isLent ? 'Collected' : 'Paid'}
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.metricVal, { color: accent }]}>
              {formatINR(position.interestPaidPaise)}
            </Text>
          </View>
          <View style={[styles.metricTile, { backgroundColor: palette.surfaceSubtle }]}>
            <Text style={[styles.metricLabel, { color: palette.textMuted }]}>
              Interest Unpaid
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[
                styles.metricVal,
                {
                  color:
                    position.interestUnpaidPaise > 0n
                      ? palette.danger
                      : palette.text,
                },
              ]}>
              {formatINR(position.interestUnpaidPaise)}
            </Text>
          </View>
        </View>
      </Card>



      {/* Primary Actions — Payment + Share Statement */}
      {settled ? (
        <View style={{ gap: Spacing.sm }}>
          <InlineBanner
            tone="info"
            title="Loan Settled"
            message="This loan is fully repaid (₹0 outstanding). All financial records and transaction history are preserved."
          />
          <Button
            label="Share Statement"
            variant="outline"
            onPress={handleShareStatement}
          />
        </View>
      ) : (
        <View style={{ gap: Spacing.sm }}>
          <Button
            label={isLent ? 'Receive Payment' : 'Make Payment'}
            variant={isLent ? 'lent' : 'borrowed'}
            onPress={() =>
              router.push(`/record-payment?loanId=${encodeURIComponent(loan.id)}`)
            }
          />
          <Button
            label="Share Statement"
            variant="outline"
            onPress={handleShareStatement}
          />
        </View>
      )}

      {/* Recent Transactions (unified TransactionRow + collapsible monthly accruals) */}
      <View style={styles.timelineHeaderRow}>
        <View style={{ flex: 1 }}>
          <SectionHeader
            title="Recent Transactions"
            trailing={`${timelineItems.length} ${timelineItems.length === 1 ? 'entry' : 'entries'}`}
          />
        </View>
      </View>
      {accrualRows.length > 0 ? (
        <View style={styles.accrualToggleRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showAccrualSchedule }}
            onPress={() => setShowAccrualSchedule((prev) => !prev)}
            style={[
              styles.accrualTogglePill,
              {
                backgroundColor: showAccrualSchedule
                  ? palette.borrowedBg
                  : palette.surfaceSubtle,
                borderColor: showAccrualSchedule
                  ? palette.borrowed
                  : palette.border,
              },
            ]}>
            <Text
              style={[
                styles.accrualToggleText,
                {
                  color: showAccrualSchedule
                    ? palette.borrowed
                    : palette.textSecondary,
                },
              ]}>
              {showAccrualSchedule
                ? `Hide Monthly Accruals (${accrualRows.length})`
                : `Show Monthly Accruals (${accrualRows.length})`}
            </Text>
          </Pressable>
        </View>
      ) : null}
      <Card padded={false}>
        {timelineItems.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={[styles.helperText, { color: palette.textMuted }]}>
              No transactions posted yet.
            </Text>
          </View>
        ) : (
          timelineItems.map((entry, idx) => {
            if (entry.kind === 'ACCRUAL') {
              return (
                <TransactionRow
                  key={entry.key}
                  iconGlyph="◷"
                  iconBg={palette.borrowedBg}
                  iconFg={palette.borrowed}
                  title="Interest Accrued"
                  subtitle={`${formatPrettyDate(entry.date)} · ${ordinalLabel(entry.monthIndex)} Month`}
                  amountText={formatINR(entry.amountPaise)}
                  amountColor={palette.borrowed}
                  pillLabel="Interest"
                  showTopBorder={idx > 0}
                />
              );
            }

            if (entry.kind === 'RATE_CHANGE') {
              const samePeriod = entry.fromPeriod === entry.toPeriod;
              const deltaPpm = samePeriod ? entry.toRatePpm - entry.fromRatePpm : 0n;
              const isIncrease = samePeriod && deltaPpm > 0n;
              const isDecrease = samePeriod && deltaPpm < 0n;
              const deltaAbs = deltaPpm < 0n ? -deltaPpm : deltaPpm;
              const deltaText =
                samePeriod && deltaPpm !== 0n
                  ? `${isIncrease ? '+' : '-'}${formatRatePpm(deltaAbs, entry.toPeriod)}`
                  : null;
              const pillBg = isIncrease
                ? palette.borrowedBg
                : isDecrease
                  ? palette.lentBg
                  : palette.infoBg;
              const pillFg = isIncrease
                ? palette.borrowed
                : isDecrease
                  ? palette.lent
                  : palette.info;

              return (
                <TransactionRow
                  key={entry.key}
                  iconGlyph="%"
                  iconBg={pillBg}
                  iconFg={pillFg}
                  title="Rate Changed"
                  subtitle={`${formatPrettyDate(entry.date)}${
                    deltaText
                      ? ` · ${isIncrease ? 'Increased' : 'Decreased'} ${deltaText}`
                      : ''
                  }`}
                  amountText={`${formatRatePpm(entry.fromRatePpm, entry.fromPeriod)} → ${formatRatePpm(entry.toRatePpm, entry.toPeriod)}`}
                  amountColor={pillFg}
                  pillLabel="Rate"
                  subtleBg
                  showTopBorder={idx > 0}
                />
              );
            }

            const ev = entry.event;
            const isReversed = reversedIds.has(ev.id);
            const principalPaise = ev.allocations
              .filter((a) => a.component === 'PRINCIPAL')
              .reduce((s, a) => s + a.amountPaise, 0n);
            const interestPaise = ev.allocations
              .filter((a) => a.component === 'INTEREST')
              .reduce((s, a) => s + a.amountPaise, 0n);
            const total = ev.allocations.reduce((s, a) => s + a.amountPaise, 0n);
            const hasPrincipal = principalPaise > 0n;
            const hasInterest = interestPaise > 0n;
            const categoryLabel =
              ev.type === 'REVERSAL' || isReversed
                ? 'Reversed'
                : hasPrincipal && hasInterest
                  ? 'Payment'
                  : hasInterest
                    ? 'Interest'
                    : 'Principal';

            const isDisb = ev.type === 'DISBURSEMENT' || ev.type === 'OPENING_BALANCE';
            const iconBg =
              ev.type === 'REVERSAL' || isReversed
                ? palette.dangerBg
                : hasInterest && !hasPrincipal
                  ? palette.borrowedBg
                  : isLent
                    ? palette.lentBg
                    : palette.borrowedBg;
            const iconFg =
              ev.type === 'REVERSAL' || isReversed
                ? palette.danger
                : hasInterest && !hasPrincipal
                  ? palette.borrowed
                  : isLent
                    ? palette.lent
                    : palette.borrowed;
            const rowTitle = isDisb
              ? isLent
                ? 'Loan Disbursed'
                : 'Loan Received'
              : ev.type === 'REPAYMENT'
                ? isLent
                  ? 'Payment Received'
                  : 'Payment Made'
                : formatEventLabel(ev.type);
            const iconGlyph =
              ev.type === 'REVERSAL' || isReversed
                ? '↩'
                : isDisb
                  ? isLent
                    ? '↑'
                    : '↓'
                  : isLent
                    ? '↓'
                    : '↑';

            return (
              <TransactionRow
                key={ev.id}
                iconGlyph={iconGlyph}
                iconBg={iconBg}
                iconFg={iconFg}
                title={rowTitle}
                subtitle={`${formatPrettyDate(ev.effectiveDate)}${
                  ev.paymentMethod ? ` · ${ev.paymentMethod}` : ''
                }${ev.referenceNo ? ` · ${ev.referenceNo}` : ''}`}
                amountText={formatINR(total)}
                amountColor={hasPrincipal && hasInterest ? palette.text : iconFg}
                pillLabel={categoryLabel}
                interestPaise={interestPaise}
                principalPaise={principalPaise}
                strikethrough={isReversed}
                showTopBorder={idx > 0}
              />
            );
          })
        )}
      </Card>

      <Modal
        visible={rateModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setRateModalOpen(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setRateModalOpen(false)}
          />
          <View
            style={[
              styles.modalSheet,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                Change Interest Rate
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close rate modal"
                onPress={() => setRateModalOpen(false)}>
                <Text style={[styles.changeRateText, { color: palette.textMuted }]}>
                  Close
                </Text>
              </Pressable>
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.modalBody}
              showsVerticalScrollIndicator={false}>
              <Text style={[styles.helperText, { color: palette.textMuted }]}>
                Changes apply only from the effective date forward. Past accruals keep the previous rate.
              </Text>
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Field
                    label="New Rate"
                    suffix="%"
                    value={newRate}
                    onChangeText={setNewRate}
                    placeholder="1.5"
                    keyboardType="decimal-pad"
                  />
                </View>
                <View style={{ flex: 1, justifyContent: 'flex-end' }}>
                  <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                    Period
                  </Text>
                  <SegmentedControl
                    options={[
                      { value: 'MONTHLY', label: '/mo' },
                      { value: 'ANNUAL', label: '/yr' },
                    ]}
                    value={newRatePeriod}
                    onChange={setNewRatePeriod}
                    accentColor={accent}
                  />
                </View>
              </View>
              <Field
                label="Effective From (YYYY-MM-DD)"
                value={newRateDate}
                onChangeText={setNewRateDate}
              />
              <Field
                label="Reason (Optional)"
                value={newRateReason}
                onChangeText={setNewRateReason}
                placeholder="Agreed rate revision"
              />
              <Button
                label={
                  saving
                    ? 'Applying...'
                    : !isOnline
                      ? 'Offline — Read-Only'
                      : 'Apply Rate From Date'
                }
                onPress={handleChangeRate}
                disabled={saving || !isOnline}
              />

              <View style={[styles.divider, { backgroundColor: palette.border }]} />
              <Text style={[styles.subHeading, { color: palette.textSecondary }]}>
                Rate History ({ratePeriods.length})
              </Text>
              {ratePeriods.map((rp, idx) => (
                <View
                  key={`${rp.effectiveFrom}-${idx}`}
                  style={[
                    styles.rateRow,
                    idx > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
                  ]}>
                  <Text style={[styles.rateValue, { color: palette.text }]}>
                    {formatRatePpm(rp.ratePpm, rp.ratePeriod)}
                  </Text>
                  <Text style={[styles.helperText, { color: palette.textMuted }]}>
                    Effective {rp.effectiveFrom}
                  </Text>
                </View>
              ))}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <ConfirmDialogModal
        visible={pendingConfirm !== null}
        title={pendingConfirm?.title ?? ''}
        message={pendingConfirm?.message ?? ''}
        cancelLabel="Edit"
        confirmLabel={pendingConfirm?.confirmLabel ?? 'Confirm'}
        tone="warning"
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          const action = pendingConfirm?.onConfirm;
          setPendingConfirm(null);
          if (action) action();
        }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: Spacing.xxxl + 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.xl },
  notFound: { fontSize: 15, fontWeight: '600' },

  // Hero card
  heroCard: { padding: Spacing.xl, gap: Spacing.md },
  heroHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 18, fontWeight: '800' },
  heroIdentity: { flex: 1, gap: 2 },
  personName: { fontSize: 18, fontWeight: '700', letterSpacing: -0.2 },
  heroCaption: { fontSize: 12 },
  heroAmountBlock: { gap: 2, marginTop: 2 },
  amountLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  heroAmount: {
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
  },

  // Progress bar
  progressBlock: { gap: 6 },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progressLabel: { fontSize: 12, fontWeight: '600' },
  progressPct: { fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
  progressTrack: { height: 7, borderRadius: Radius.pill, overflow: 'hidden' },
  progressFill: { height: 7, borderRadius: Radius.pill },
  progressSub: { fontSize: 11, fontVariant: ['tabular-nums'] },

  divider: { height: 1, marginVertical: 2 },

  // 2x2 metrics grid
  gridRow: { flexDirection: 'row', gap: Spacing.sm },
  metricTile: {
    flex: 1,
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 3,
  },
  metricLabel: { fontSize: 11, fontWeight: '600' },
  metricVal: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },

  // Compact terms card
  termsCard: { padding: Spacing.lg, gap: Spacing.sm },
  termsRow: { flexDirection: 'row', alignItems: 'center' },
  termCol: { flex: 1, alignItems: 'center', gap: 2 },
  termLabel: { fontSize: 11, fontWeight: '600' },
  termValue: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  vertDivider: { width: 1, height: 28 },
  termsMeta: { fontSize: 12, lineHeight: 17, textAlign: 'center' },

  // Forms
  formCard: { padding: Spacing.lg, gap: Spacing.md },
  fieldLabel: { fontSize: 12, fontWeight: '600', letterSpacing: 0.2, marginBottom: 6 },
  helperText: { fontSize: 12, lineHeight: 18 },
  row: { flexDirection: 'row', gap: Spacing.md, alignItems: 'flex-end' },
  inlineRow: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-end' },
  inlineBtn: { minHeight: 48, paddingHorizontal: 14 },
  subHeading: { fontSize: 12, fontWeight: '700', letterSpacing: 0.2 },
  rateRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },
  rateValue: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },

  // Timeline
  emptyBox: { padding: Spacing.xl, alignItems: 'center' },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  eventContent: { flex: 1, gap: 5 },
  eventTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  eventAmount: {
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  splitText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  eventMeta: { fontSize: 11, lineHeight: 16 },
  paymentModeRow: { flexDirection: 'row', gap: 7 },
  modePill: {
    flex: 1,
    minHeight: 42,
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
  termsFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  changeRateBtn: {
    borderWidth: 1,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
  },
  changeRateText: {
    fontSize: 12,
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 21, 23, 0.36)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    borderTopWidth: 1,
    padding: Spacing.lg,
    maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.sm,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  modalBody: {
    gap: Spacing.md,
    paddingBottom: Spacing.xl,
  },
  timelineHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  accrualToggleRow: {
    flexDirection: 'row',
    marginTop: -6,
  },
  accrualTogglePill: {
    borderWidth: 1,
    borderRadius: Radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  accrualToggleText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
