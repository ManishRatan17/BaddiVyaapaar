import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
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
  PaymentReceiptCard,
  SectionHeader,
  SegmentedControl,
  usePalette,
  useToast,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { assertNotFutureDate, parseLocalDate } from '@/src/domain/dates';
import {
  allocatePaymentWaterfall,
  validateRepaymentAgainstPosition,
} from '@/src/domain/interestEngine';
import { formatINR, percentToRatePpm, rupeesToPaise } from '@/src/domain/money';
import { isLoanSettled } from '@/src/domain/settlement';
import {
  assertOnOrAfterDate,
  findDuplicateReference,
  isLargeAmount,
  validateInterestRate,
} from '@/src/domain/validations';
import type { PaymentMethod, RatePeriod } from '@/src/domain/types';
import { useLedger } from '@/src/state/LedgerContext';
import { getTodayLocalDate } from '@/src/utils/id';

function formatRatePpm(ratePpm: bigint, period: RatePeriod): string {
  const whole = ratePpm / 10_000n;
  const frac = (ratePpm % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  const num = frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
  return `${num}% ${period === 'MONTHLY' ? '/mo' : '/yr'}`;
}

function formatDayCount(convention: string): string {
  if (convention === 'THIRTY_DAY_MONTH') return '30-Day Mo.';
  if (convention === 'ACTUAL_365') return 'Actual/365';
  return 'Actual/Actual';
}

function formatMethod(method: string): string {
  return method === 'FLAT_SIMPLE' ? 'Flat Simple' : 'Reducing Simple';
}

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
    recordPayment,
    changeInterestRate,
  } = useLedger();

  const summary = id ? getLoanSummary(id) : undefined;

  const [rateModalOpen, setRateModalOpen] = useState(false);

  // Record Payment
  const [waterfallInput, setWaterfallInput] = useState('');
  const [interestInput, setInterestInput] = useState('');
  const [principalInput, setPrincipalInput] = useState('');
  const [paymentDate, setPaymentDate] = useState(getTodayLocalDate());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [referenceNo, setReferenceNo] = useState('');

  // Change Interest Rate
  const [newRate, setNewRate] = useState('');
  const [newRatePeriod, setNewRatePeriod] = useState<RatePeriod>('MONTHLY');
  const [newRateDate, setNewRateDate] = useState(getTodayLocalDate());
  const [newRateReason, setNewRateReason] = useState('');

  const [saving, setSaving] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<{
    amountText: string;
    subtitle: string;
    shareText: string;
  } | null>(null);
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

  // Show newest transactions first for instant scanability
  const orderedEvents = [...events].reverse();

  const handleAutoWaterfall = () => {
    try {
      const total = rupeesToPaise(waterfallInput || '0');
      const unpaidFees =
        position.feesChargedPaise > position.feesPaidPaise
          ? position.feesChargedPaise - position.feesPaidPaise
          : 0n;
      const split = allocatePaymentWaterfall({
        totalPaymentPaise: total,
        feesDuePaise: unpaidFees,
        interestDuePaise: position.interestUnpaidPaise,
        principalOutstandingPaise: position.principalOutstandingPaise,
      });
      setInterestInput((Number(split.interestPaise) / 100).toFixed(2));
      setPrincipalInput((Number(split.principalPaise) / 100).toFixed(2));
      if (split.unallocatedCreditPaise > 0n) {
        showToast({
          tone: 'warning',
          title: 'Capped at Amount Due',
          subtitle: `Max payable is ${formatINR(position.totalOutstandingPaise)} (${formatINR(
            split.unallocatedCreditPaise
          )} over).`,
        });
      }
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Invalid Amount',
        subtitle: err instanceof Error ? err.message : 'Enter a valid rupee amount.',
      });
    }
  };

  const liveDuplicateRef = findDuplicateReference(referenceNo, events);

  const commitPayment = async (interestPaise: bigint, principalPaise: bigint) => {
    try {
      setSaving(true);
      await recordPayment({
        loanId: loan.id,
        effectiveDate: paymentDate,
        paymentMethod,
        referenceNo: referenceNo.trim() || undefined,
        interestPaise,
        principalPaise,
        feePaise: 0n,
        unallocatedCreditPaise: 0n,
      });
      const totalText = formatINR(interestPaise + principalPaise);
      const splitLabel = `Principal ${formatINR(principalPaise)} · Interest ${formatINR(interestPaise)} via ${paymentMethod}`;
      setLastReceipt({
        amountText: totalText,
        subtitle: splitLabel,
        shareText: `BaddiVyaapaar Payment Receipt\nPerson: ${person.name}\nDate: ${paymentDate}\nAmount: ${totalText}\nBreakdown: ${splitLabel}`,
      });
      showToast({
        tone: 'success',
        title: 'Payment Recorded',
        subtitle: `${totalText} saved via ${paymentMethod}.`,
      });
      setInterestInput('');
      setPrincipalInput('');
      setWaterfallInput('');
      setReferenceNo('');
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Payment Failed',
        subtitle: err instanceof Error ? err.message : 'Unexpected error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePostPayment = async () => {
    try {
      assertNotFutureDate(paymentDate, getTodayLocalDate(), 'Payment date');
      assertOnOrAfterDate(paymentDate, loan.startDate, 'Payment date', 'loan start date');
      const interestPaise = interestInput.trim() ? rupeesToPaise(interestInput) : 0n;
      const principalPaise = principalInput.trim() ? rupeesToPaise(principalInput) : 0n;
      const validation = validateRepaymentAgainstPosition(position, {
        principalPaise,
        interestPaise,
        feePaise: 0n,
      });
      if (!validation.ok) {
        showToast({
          tone: 'error',
          title: 'Cannot Post Repayment',
          subtitle: validation.error,
        });
        return;
      }

      const warnings: string[] = [];
      const dupRef = findDuplicateReference(referenceNo, events);
      if (dupRef) {
        warnings.push(
          `Reference "${referenceNo.trim()}" was already used on ${dupRef.effectiveDate}.`
        );
      }
      if (isLargeAmount(interestPaise + principalPaise)) {
        warnings.push(`Large payment amount: ${formatINR(interestPaise + principalPaise)}.`);
      }

      if (warnings.length > 0) {
        setPendingConfirm({
          title: 'Please Double-Check',
          message: warnings.join('\n\n'),
          confirmLabel: 'Confirm & Post',
          onConfirm: () => commitPayment(interestPaise, principalPaise),
        });
        return;
      }

      await commitPayment(interestPaise, principalPaise);
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Payment Failed',
        subtitle: err instanceof Error ? err.message : 'Unexpected error',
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
              As of {position.asOfDate}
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

      {/* Compact Loan Terms Card */}
      <Card style={styles.termsCard}>
        <View style={styles.termsRow}>
          <View style={styles.termCol}>
            <Text style={[styles.termLabel, { color: palette.textMuted }]}>Rate</Text>
            <Text numberOfLines={1} style={[styles.termValue, { color: palette.text }]}>
              {activeRate
                ? formatRatePpm(activeRate.ratePpm, activeRate.ratePeriod)
                : '0%'}
            </Text>
          </View>
          <View style={[styles.vertDivider, { backgroundColor: palette.border }]} />
          <View style={styles.termCol}>
            <Text style={[styles.termLabel, { color: palette.textMuted }]}>Method</Text>
            <Text numberOfLines={1} style={[styles.termValue, { color: palette.text }]}>
              {formatMethod(loan.interestMethod)}
            </Text>
          </View>
          <View style={[styles.vertDivider, { backgroundColor: palette.border }]} />
          <View style={styles.termCol}>
            <Text style={[styles.termLabel, { color: palette.textMuted }]}>Day Count</Text>
            <Text numberOfLines={1} style={[styles.termValue, { color: palette.text }]}>
              {loan.calendarMonthProration ? 'Calendar month' : formatDayCount(loan.dayCountConvention)}
            </Text>
          </View>
        </View>
        <View style={styles.termsFooter}>
          <Text style={[styles.termsMeta, { color: palette.textMuted, flex: 1 }]}>
            Started {loan.startDate}
            {loan.maturityDate ? ` · Due ${loan.maturityDate}` : ''}
            {loan.notes ? `\n${loan.notes}` : ''}
          </Text>
          {!settled ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Change interest rate"
              onPress={() => setRateModalOpen(true)}
              style={[
                styles.changeRateBtn,
                { backgroundColor: palette.surfaceSubtle, borderColor: palette.borderStrong },
              ]}>
              <Text style={[styles.changeRateText, { color: palette.text }]}>
                Change Rate
              </Text>
            </Pressable>
          ) : null}
        </View>
      </Card>

      {/* Dedicated Payment Section (separate from Loan Terms / Rate) */}
      <SectionHeader title={isLent ? 'Receive Payment' : 'Make Payment'} />
      <Card style={styles.formCard}>
          <Text style={[styles.helperText, { color: palette.textMuted }]}>
            Max due today: <Text style={{ color: accent, fontWeight: '700' }}>{formatINR(position.totalOutstandingPaise)}</Text>
            {' '}(Principal {formatINR(position.principalOutstandingPaise)} + Interest {formatINR(position.interestUnpaidPaise)}). Overpayments are blocked.
          </Text>
          <View style={styles.inlineRow}>
            <View style={{ flex: 1 }}>
              <Field
                label="Lump Sum (Optional)"
                prefix="₹"
                value={waterfallInput}
                onChangeText={setWaterfallInput}
                placeholder="11000"
                keyboardType="decimal-pad"
              />
            </View>
            <Button
              label="Auto Split"
              variant="soft"
              onPress={handleAutoWaterfall}
              style={styles.inlineBtn}
            />
          </View>

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Field
                label="Interest"
                prefix="₹"
                value={interestInput}
                onChangeText={setInterestInput}
                placeholder="0"
                keyboardType="decimal-pad"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Field
                label="Principal"
                prefix="₹"
                value={principalInput}
                onChangeText={setPrincipalInput}
                placeholder="0"
                keyboardType="decimal-pad"
              />
            </View>
          </View>

          <Field
            label="Payment Date (YYYY-MM-DD)"
            value={paymentDate}
            onChangeText={setPaymentDate}
          />
          <Text style={[styles.fieldLabel, { color: palette.textSecondary, marginBottom: -4 }]}>
            Payment Mode
          </Text>
          <View style={styles.paymentModeRow}>
            {(
              [
                { value: 'UPI', label: 'UPI', iosIcon: 'bolt.fill', androidIcon: 'bolt' },
                { value: 'CASH', label: 'Cash', iosIcon: 'banknote', androidIcon: 'payments' },
                { value: 'BANK', label: 'Bank', iosIcon: 'building.columns', androidIcon: 'account_balance' },
                { value: 'CHEQUE', label: 'Cheque', iosIcon: 'doc.text', androidIcon: 'receipt_long' },
              ] as const
            ).map((mode) => {
              const active = paymentMethod === mode.value;
              const activeFill = isLent ? palette.lentBg : palette.borrowedBg;
              return (
                <Pressable
                  key={mode.value}
                  onPress={() => setPaymentMethod(mode.value)}
                  style={[
                    styles.modePill,
                    {
                      backgroundColor: active ? activeFill : palette.card,
                      borderColor: active ? accent : palette.border,
                    },
                  ]}>
                  <SymbolView
                    name={{
                      ios: mode.iosIcon as any,
                      android: mode.androidIcon as any,
                      web: mode.androidIcon as any,
                    }}
                    tintColor={active ? accent : palette.textMuted}
                    size={14}
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 12,
                      color: active ? palette.text : palette.textMuted,
                      fontWeight: active ? '700' : '600',
                    }}>
                    {mode.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Field
            label="UTR / Reference (Optional)"
            value={referenceNo}
            onChangeText={setReferenceNo}
            placeholder="Optional bank or UPI reference"
          />
          {liveDuplicateRef ? (
            <InlineBanner
              tone="warning"
              title="Duplicate UTR Detected"
              message={`"${referenceNo.trim()}" was already used on ${liveDuplicateRef.effectiveDate}.`}
            />
          ) : null}
          {lastReceipt ? (
            <PaymentReceiptCard
              amountText={lastReceipt.amountText}
              subtitle={lastReceipt.subtitle}
              shareText={lastReceipt.shareText}
              onDismiss={() => setLastReceipt(null)}
            />
          ) : null}
          {settled ? (
            <InlineBanner
              tone="info"
              title="Loan Settled"
              message="This loan is fully repaid (₹0 outstanding). All financial records and transaction history are preserved."
            />
          ) : (
            <Button
              label={
                saving
                  ? 'Posting...'
                  : !isOnline
                    ? 'Offline — Connect to Post'
                    : 'Post Payment'
              }
              variant={isLent ? 'lent' : 'borrowed'}
              onPress={handlePostPayment}
              disabled={saving || !isOnline}
            />
          )}
        </Card>

      {/* Transaction History */}
      <SectionHeader
        title="Transaction History"
        trailing={`${events.length} ${events.length === 1 ? 'entry' : 'entries'}`}
      />
      <Card padded={false}>
        {orderedEvents.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={[styles.helperText, { color: palette.textMuted }]}>
              No transactions posted yet.
            </Text>
          </View>
        ) : (
          orderedEvents.map((ev, idx) => {
            const isReversed = reversedIds.has(ev.id);
            const total = ev.allocations.reduce((s, a) => s + a.amountPaise, 0n);

            const tone =
              ev.type === 'REVERSAL' || isReversed
                ? 'danger'
                : ev.type === 'REPAYMENT'
                  ? 'lent'
                  : 'info';

            const splitSummary = ev.allocations
              .filter((a) => a.amountPaise > 0n)
              .map(
                (a) =>
                  `${a.component.charAt(0) + a.component.slice(1).toLowerCase()} ${formatINR(
                    a.amountPaise
                  )}`
              )
              .join(' · ');

            return (
              <View
                key={ev.id}
                style={[
                  styles.eventRow,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
                ]}>
                <View style={styles.eventContent}>
                  <View style={styles.eventTopLine}>
                    <Badge
                      label={isReversed ? 'Reversed' : formatEventLabel(ev.type)}
                      tone={tone}
                    />
                    <Text
                      style={[
                        styles.eventAmount,
                        {
                          color: isReversed ? palette.textMuted : palette.text,
                          textDecorationLine: isReversed ? 'line-through' : 'none',
                        },
                      ]}>
                      {formatINR(total)}
                    </Text>
                  </View>

                  {splitSummary.length > 0 ? (
                    <Text style={[styles.splitText, { color: palette.textSecondary }]}>
                      {splitSummary}
                    </Text>
                  ) : null}

                  <Text style={[styles.eventMeta, { color: palette.textMuted }]}>
                    {ev.effectiveDate}
                    {ev.paymentMethod ? ` · ${ev.paymentMethod}` : ''}
                    {ev.referenceNo ? ` · ${ev.referenceNo}` : ''}
                    {ev.note ? ` · ${ev.note}` : ''}
                  </Text>
                </View>
              </View>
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
});
