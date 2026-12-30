import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  Button,
  Card,
  CloudStatusBanner,
  ConfirmDialogModal,
  Field,
  InlineBanner,
  NotFoundCard,
  PaymentReceiptCard,
  usePalette,
  useToast,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { assertNotFutureDate } from '@/src/domain/dates';
import {
  allocatePaymentWaterfall,
  validateRepaymentAgainstPosition,
} from '@/src/domain/interestEngine';
import { formatINR, rupeesToPaise } from '@/src/domain/money';
import { isLoanSettled } from '@/src/domain/settlement';
import type { PaymentMethod } from '@/src/domain/types';
import {
  assertOnOrAfterDate,
  findDuplicateReference,
  isLargeAmount,
} from '@/src/domain/validations';
import { useLedger } from '@/src/state/LedgerContext';
import { getTodayLocalDate } from '@/src/utils/id';

const PAYMENT_MODES: ReadonlyArray<{
  value: PaymentMethod;
  label: string;
  iosIcon: string;
  androidIcon: string;
}> = [
  { value: 'UPI', label: 'UPI', iosIcon: 'bolt.fill', androidIcon: 'bolt' },
  { value: 'CASH', label: 'Cash', iosIcon: 'banknote', androidIcon: 'payments' },
  { value: 'BANK', label: 'Bank', iosIcon: 'building.columns', androidIcon: 'account_balance' },
  { value: 'CHEQUE', label: 'Cheque', iosIcon: 'doc.text', androidIcon: 'receipt_long' },
];

export default function RecordPaymentScreen() {
  const router = useRouter();
  const { loanId } = useLocalSearchParams<{ loanId?: string }>();
  const palette = usePalette();
  const { showToast } = useToast();
  const { isOnline, getLoanSummary, recordPayment } = useLedger();

  const summary = loanId ? getLoanSummary(loanId) : undefined;

  const [waterfallInput, setWaterfallInput] = useState('');
  const [interestInput, setInterestInput] = useState('');
  const [principalInput, setPrincipalInput] = useState('');
  const [paymentDate, setPaymentDate] = useState(getTodayLocalDate());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [referenceNo, setReferenceNo] = useState('');
  const [note, setNote] = useState('');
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

  const parsedTotalPaise = useMemo(() => {
    let total = 0n;
    try {
      if (interestInput.trim()) total += rupeesToPaise(interestInput);
      if (principalInput.trim()) total += rupeesToPaise(principalInput);
    } catch {
      return 0n;
    }
    return total;
  }, [interestInput, principalInput]);

  if (!summary) {
    return (
      <NotFoundCard
        title="Loan Not Found"
        description="We couldn't find this loan to record a payment."
        primaryLabel="Back to Dashboard"
        onPrimary={() => router.replace('/(tabs)')}
      />
    );
  }

  const { loan, person, position, events } = summary;
  const isLent = loan.direction === 'LENT';
  const settled = isLoanSettled(loan.status, position);
  const accent = isLent ? palette.lent : palette.borrowed;
  const accentBg = isLent ? palette.lentBg : palette.borrowedBg;
  const liveDuplicateRef = findDuplicateReference(referenceNo, events);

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

  const commitPayment = async (interestPaise: bigint, principalPaise: bigint) => {
    try {
      setSaving(true);
      await recordPayment({
        loanId: loan.id,
        effectiveDate: paymentDate,
        paymentMethod,
        referenceNo: referenceNo.trim() || undefined,
        note: note.trim() || undefined,
        interestPaise,
        principalPaise,
        feePaise: 0n,
        unallocatedCreditPaise: 0n,
      });
      const totalText = formatINR(interestPaise + principalPaise);
      const splitLabel = `Principal ${formatINR(principalPaise)} · Interest ${formatINR(
        interestPaise
      )} via ${paymentMethod}`;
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
      setNote('');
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

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        {/* Clean Full-Screen Header (matching Add New Loan) */}
        <View style={[styles.header, { borderBottomColor: palette.border }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            hitSlop={12}
            style={[styles.backBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <SymbolView
              name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
              tintColor={palette.text}
              size={18}
            />
          </Pressable>
          <View style={styles.headerCenter}>
            <Text style={[styles.headerTitle, { color: palette.text }]}>
              {isLent ? 'Receive Payment' : 'Make Payment'}
            </Text>
            <Text numberOfLines={1} style={[styles.headerSub, { color: palette.textMuted }]}>
              {person.name}
            </Text>
          </View>
          <View style={{ width: 38 }} />
        </View>

        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <CloudStatusBanner />

          {/* Summary Balance Banner */}
          <Card style={styles.summaryCard}>
            <Text style={[styles.summaryLabel, { color: palette.textMuted }]}>
              Total Due Today
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.summaryAmount, { color: accent }]}>
              {formatINR(position.totalOutstandingPaise)}
            </Text>
            <Text style={[styles.summaryBreakdown, { color: palette.textSecondary }]}>
              Principal {formatINR(position.principalOutstandingPaise)} · Unpaid int.{' '}
              {formatINR(position.interestUnpaidPaise)}
            </Text>
          </Card>

          {lastReceipt ? (
            <View style={{ gap: Spacing.sm }}>
              <PaymentReceiptCard
                amountText={lastReceipt.amountText}
                subtitle={lastReceipt.subtitle}
                shareText={lastReceipt.shareText}
                onDismiss={() => setLastReceipt(null)}
              />
              <Button
                label="Back to Loan Details"
                variant="outline"
                onPress={() => router.back()}
              />
            </View>
          ) : null}

          {settled ? (
            <InlineBanner
              tone="info"
              title="Loan Settled"
              message="This loan is fully repaid (₹0 outstanding). All financial records and transaction history are preserved."
            />
          ) : (
            <Card style={styles.formCard}>
              {/* Quick Lump Sum + Auto Split */}
              <View style={styles.inlineRow}>
                <View style={{ flex: 1 }}>
                  <Field
                    label="Lump Sum Amount"
                    prefix="₹"
                    value={waterfallInput}
                    onChangeText={setWaterfallInput}
                    placeholder="Enter total paid"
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
                placeholder="YYYY-MM-DD"
              />

              {/* Payment Mode Icon Pills */}
              <View style={{ gap: 6 }}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                  Payment Mode
                </Text>
                <View style={styles.paymentModeRow}>
                  {PAYMENT_MODES.map((mode) => {
                    const active = paymentMethod === mode.value;
                    return (
                      <Pressable
                        key={mode.value}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setPaymentMethod(mode.value)}
                        style={[
                          styles.modePill,
                          {
                            backgroundColor: active ? accentBg : palette.card,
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
              </View>

              {/* Optional UTR / Reference */}
              <View style={[styles.utrBox, { backgroundColor: palette.card, borderColor: palette.border }]}>
                <SymbolView
                  name={{ ios: 'tag', android: 'sell', web: 'sell' }}
                  tintColor={palette.textMuted}
                  size={15}
                />
                <TextInput
                  value={referenceNo}
                  onChangeText={setReferenceNo}
                  placeholder="Optional UTR / reference"
                  placeholderTextColor={palette.textMuted}
                  style={[styles.utrInput, { color: palette.text }]}
                />
              </View>

              {liveDuplicateRef ? (
                <InlineBanner
                  tone="warning"
                  title="Duplicate UTR Detected"
                  message={`"${referenceNo.trim()}" was already used on ${liveDuplicateRef.effectiveDate}.`}
                />
              ) : null}

              <Field
                label="Notes (Optional)"
                value={note}
                onChangeText={setNote}
                placeholder="Optional note or remark"
              />
            </Card>
          )}
        </ScrollView>

        {/* Pinned Bottom CTA (matching Add New Loan) */}
        {!settled ? (
          <View
            style={[
              styles.footer,
              { backgroundColor: palette.surface, borderTopColor: palette.border },
            ]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                !isOnline
                  ? 'Payment disabled while offline'
                  : `Post payment of ${formatINR(parsedTotalPaise)}`
              }
              accessibilityState={{ disabled: saving || !isOnline }}
              disabled={saving || !isOnline}
              onPress={handlePostPayment}
              style={({ pressed }) => [
                styles.saveBtn,
                {
                  backgroundColor: accent,
                  opacity: saving || !isOnline ? 0.55 : pressed ? 0.88 : 1,
                },
              ]}>
              <Text style={styles.saveBtnText}>
                {saving
                  ? 'Posting…'
                  : !isOnline
                    ? 'Offline — Connect to Post'
                    : parsedTotalPaise > 0n
                      ? `Post Payment · ${formatINR(parsedTotalPaise)}`
                      : isLent
                        ? 'Record Payment'
                        : 'Post Payment'}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </KeyboardAvoidingView>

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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: Radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: { flex: 1, alignItems: 'center', paddingHorizontal: Spacing.sm },
  headerTitle: { fontSize: 17, fontWeight: '800', letterSpacing: -0.2 },
  headerSub: { fontSize: 12, fontWeight: '600', marginTop: 1 },
  scrollContent: {
    padding: Spacing.lg,
    gap: Spacing.md,
    paddingBottom: Spacing.xxl,
  },
  summaryCard: { padding: Spacing.lg, gap: 4, alignItems: 'center' },
  summaryLabel: { fontSize: 12, fontWeight: '600' },
  summaryAmount: {
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  summaryBreakdown: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  formCard: { padding: Spacing.lg, gap: Spacing.md },
  inlineRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm },
  inlineBtn: { minWidth: 96, height: 48 },
  row: { flexDirection: 'row', gap: Spacing.sm },
  fieldLabel: { fontSize: 12, fontWeight: '700' },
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
  utrBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderWidth: 1,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.md,
    minHeight: 48,
  },
  utrInput: { flex: 1, fontSize: 14, paddingVertical: 10 },
  footer: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.md,
    borderTopWidth: 1,
  },
  saveBtn: {
    minHeight: 52,
    borderRadius: Radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
});
