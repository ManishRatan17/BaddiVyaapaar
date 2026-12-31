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
  PaymentModePills,
  PaymentReceiptCard,
  usePalette,
  useToast,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { assertNotFutureDate } from '@/src/domain/dates';
import { formatINR, rupeesToPaise } from '@/src/domain/money';
import { isLoanSettled } from '@/src/domain/settlement';
import type { PaymentMethod } from '@/src/domain/types';
import {
  assertOnOrAfterDate,
  findDuplicateReference,
  isLargeAmount,
} from '@/src/domain/validations';
import { useLedger } from '@/src/state/LedgerContext';

export default function RecordPaymentScreen() {
  const router = useRouter();
  const { loanId } = useLocalSearchParams<{ loanId?: string }>();
  const palette = usePalette();
  const { showToast } = useToast();
  const { isOnline, kpis, getLoanSummary, previewPayment, recordPayment } = useLedger();

  const summary = loanId ? getLoanSummary(loanId) : undefined;

  const [waterfallInput, setWaterfallInput] = useState('');
  const [paymentDate, setPaymentDate] = useState(kpis.asOfDate);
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
    try {
      return rupeesToPaise(waterfallInput);
    } catch {
      return 0n;
    }
  }, [waterfallInput]);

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

  const commitPayment = async (amountPaise: bigint, expectedVersion: number) => {
    try {
      setSaving(true);
      const receipt = await recordPayment({
        loanId: loan.id,
        effectiveDate: paymentDate,
        paymentMethod,
        referenceNo: referenceNo.trim() || undefined,
        note: note.trim() || undefined,
        amountPaise,
        expectedVersion,
      });
      const interestPaise = BigInt(receipt.interestPaise),
        principalPaise = BigInt(receipt.principalPaise);
      const totalText = formatINR(interestPaise + principalPaise);
      const splitLabel = `Principal ${formatINR(principalPaise)} · Interest ${formatINR(
        interestPaise,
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

      setWaterfallInput('');
      setReferenceNo('');
      setNote('');
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Check payment status',
        subtitle: err instanceof Error ? err.message : 'Unexpected error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePostPayment = async () => {
    try {
      assertNotFutureDate(paymentDate, kpis.asOfDate, 'Payment date');
      assertOnOrAfterDate(paymentDate, loan.startDate, 'Payment date', 'loan start date');
      if (parsedTotalPaise <= 0n) throw Error('Enter a positive amount.');
      if (liveDuplicateRef)
        throw Error('Check the existing payment with this reference before continuing.');
      setSaving(true);
      const quote = await previewPayment(loan.id, {
        amountPaise: parsedTotalPaise.toString(),
        expectedVersion: loan.version,
        effectiveDate: paymentDate,
      });
      setPendingConfirm({
        title: isLargeAmount(parsedTotalPaise) ? 'Confirm large payment' : 'Confirm payment',
        message: [
          person.name,
          paymentDate + ' / ' + paymentMethod,
          'Total ' + formatINR(parsedTotalPaise),
          'Interest ' + formatINR(BigInt(quote.interestPaise)),
          'Principal ' + formatINR(BigInt(quote.principalPaise)),
          'Remaining ' + formatINR(BigInt(quote.remainingPaise)),
        ].join('\n'),
        confirmLabel: 'Confirm payment',
        onConfirm: () => commitPayment(parsedTotalPaise, Number(quote.version)),
      });
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Cannot preview payment',
        subtitle: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: palette.background }]}
      edges={['top', 'bottom']}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        {/* Clean Full-Screen Header (matching Add New Loan) */}
        <View style={[styles.header, { borderBottomColor: palette.border }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            hitSlop={12}
            style={[
              styles.backBtn,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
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
          showsVerticalScrollIndicator={false}
        >
          <CloudStatusBanner />

          {/* Summary Balance Banner */}
          <Card style={styles.summaryCard}>
            <Text style={[styles.summaryLabel, { color: palette.textMuted }]}>Total Due Today</Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.summaryAmount, { color: accent }]}
            >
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
              <Field
                label="Payment amount"
                value={waterfallInput}
                onChangeText={setWaterfallInput}
                placeholder="Enter total paid"
                keyboardType="decimal-pad"
              />
              <Text style={{ color: palette.textSecondary }}>
                Review the interest and principal split before confirming.
              </Text>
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
                <PaymentModePills
                  value={paymentMethod}
                  onChange={setPaymentMethod}
                  accentColor={accent}
                  activeBackground={accentBg}
                />
              </View>

              {/* Optional UTR / Reference */}
              <View
                style={[
                  styles.utrBox,
                  { backgroundColor: palette.card, borderColor: palette.border },
                ]}
              >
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
            ]}
          >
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
              ]}
            >
              <Text style={styles.saveBtnText}>
                {saving
                  ? 'Posting…'
                  : !isOnline
                    ? 'Offline — Connect to Post'
                    : parsedTotalPaise > 0n
                      ? `Review Payment · ${formatINR(parsedTotalPaise)}`
                      : isLent
                        ? 'Record Payment'
                        : 'Review Payment'}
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
