import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  Badge,
  Button,
  Card,
  Field,
  SectionHeader,
  SegmentedControl,
  usePalette,
} from '@/components/ui';
import { Spacing } from '@/constants/Colors';
import { parseLocalDate } from '@/src/domain/dates';
import { allocatePaymentWaterfall } from '@/src/domain/interestEngine';
import { formatINR, percentToRatePpm, rupeesToPaise } from '@/src/domain/money';
import type { PaymentMethod, RatePeriod } from '@/src/domain/types';
import { useLedger } from '@/src/state/LedgerContext';
import { getTodayLocalDate } from '@/src/utils/id';

function formatRatePpm(ratePpm: bigint, period: RatePeriod): string {
  const whole = ratePpm / 10_000n;
  const frac = (ratePpm % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  const num = frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
  return `${num}% ${period === 'MONTHLY' ? '/mo' : '/yr'}`;
}

export default function LoanDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const palette = usePalette();
  const {
    getLoanSummary,
    recordPayment,
    addPrincipalTopUp,
    changeInterestRate,
    reversePayment,
  } = useLedger();

  const summary = id ? getLoanSummary(id) : undefined;

  const [interestInput, setInterestInput] = useState('');
  const [principalInput, setPrincipalInput] = useState('');
  const [waterfallInput, setWaterfallInput] = useState('');
  const [paymentDate, setPaymentDate] = useState(getTodayLocalDate());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [referenceNo, setReferenceNo] = useState('');

  const [topUpAmount, setTopUpAmount] = useState('');
  const [topUpDate, setTopUpDate] = useState(getTodayLocalDate());
  const [topUpNote, setTopUpNote] = useState('');

  const [newRate, setNewRate] = useState('');
  const [newRatePeriod, setNewRatePeriod] = useState<RatePeriod>('MONTHLY');
  const [newRateDate, setNewRateDate] = useState(getTodayLocalDate());
  const [newRateReason, setNewRateReason] = useState('');

  const [saving, setSaving] = useState(false);

  if (!summary) {
    return (
      <View style={[styles.center, { backgroundColor: palette.background }]}>
        <Text style={{ color: palette.textMuted }}>Loan not found.</Text>
      </View>
    );
  }

  const { loan, person, position, events, ratePeriods } = summary;
  const isLent = loan.direction === 'LENT';
  const accent = isLent ? palette.lent : palette.borrowed;
  const reversedIds = new Set(
    events
      .filter((e) => e.type === 'REVERSAL' && e.reversesEventId)
      .map((e) => e.reversesEventId as string)
  );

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
    } catch (err) {
      Alert.alert('Invalid amount', err instanceof Error ? err.message : 'Enter a valid rupee amount.');
    }
  };

  const handlePostPayment = async () => {
    try {
      parseLocalDate(paymentDate);
      const interestPaise = interestInput.trim() ? rupeesToPaise(interestInput) : 0n;
      const principalPaise = principalInput.trim() ? rupeesToPaise(principalInput) : 0n;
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
      setInterestInput('');
      setPrincipalInput('');
      setWaterfallInput('');
      setReferenceNo('');
    } catch (err) {
      Alert.alert('Payment failed', err instanceof Error ? err.message : 'Unexpected error');
    } finally {
      setSaving(false);
    }
  };

  const handleTopUpPrincipal = async () => {
    try {
      parseLocalDate(topUpDate);
      const amountPaise = rupeesToPaise(topUpAmount);
      setSaving(true);
      await addPrincipalTopUp({
        loanId: loan.id,
        amountPaise,
        effectiveDate: topUpDate,
        paymentMethod,
        note: topUpNote.trim() || 'Additional principal',
      });
      setTopUpAmount('');
      setTopUpNote('');
    } catch (err) {
      Alert.alert('Could not add principal', err instanceof Error ? err.message : 'Check amount and date.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangeRate = async () => {
    try {
      parseLocalDate(newRateDate);
      const ratePpm = percentToRatePpm(newRate);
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
      Alert.alert(
        'Rate updated',
        `New rate applies from ${newRateDate} onward. Past accruals remain unchanged.`
      );
    } catch (err) {
      Alert.alert('Could not change rate', err instanceof Error ? err.message : 'Check rate and effective date.');
    } finally {
      setSaving(false);
    }
  };

  const handleReverse = (eventId: string) => {
    Alert.alert(
      'Reverse Transaction?',
      'This posts an immutable reversal entry (never deletes history).',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reverse Entry',
          style: 'destructive',
          onPress: async () => {
            try {
              await reversePayment({ loanId: loan.id, eventId, reason: 'Reversed by user' });
            } catch (err) {
              Alert.alert('Could not reverse', err instanceof Error ? err.message : 'Unexpected error');
            }
          },
        },
      ]
    );
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}>
      {/* Hero Summary */}
      <Card style={styles.heroCard}>
        <Badge label={isLent ? 'Money Lent' : 'Money Borrowed'} tone={isLent ? 'lent' : 'borrowed'} />
        <Text style={[styles.personName, { color: palette.text }]}>{person.name}</Text>
        <Text style={[styles.heroAmount, { color: accent }]}>
          {formatINR(position.totalOutstandingPaise)}
        </Text>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          Total outstanding as of {position.asOfDate}
        </Text>

        <View style={[styles.divider, { backgroundColor: palette.border }]} />

        <View style={styles.statsRow}>
          <View style={styles.statCol}>
            <Text style={[styles.statLabel, { color: palette.textMuted }]}>Principal Due</Text>
            <Text style={[styles.statVal, { color: palette.text }]}>
              {formatINR(position.principalOutstandingPaise)}
            </Text>
          </View>
          <View style={styles.statCol}>
            <Text style={[styles.statLabel, { color: palette.textMuted }]}>Int. Accrued</Text>
            <Text style={[styles.statVal, { color: palette.text }]}>
              {formatINR(position.interestAccruedPaise)}
            </Text>
          </View>
          <View style={styles.statCol}>
            <Text style={[styles.statLabel, { color: palette.textMuted }]}>Int. Unpaid</Text>
            <Text style={[styles.statVal, { color: accent }]}>
              {formatINR(position.interestUnpaidPaise)}
            </Text>
          </View>
        </View>
      </Card>

      {/* Record Interest / Reduce Principal */}
      <SectionHeader title="Record Payment" />
      <Card style={styles.formCard}>
        <View style={styles.inlineRow}>
          <View style={{ flex: 1 }}>
            <Field
              label="Lump Sum (Optional Auto Split)"
              value={waterfallInput}
              onChangeText={setWaterfallInput}
              placeholder="e.g. 11000"
              keyboardType="decimal-pad"
            />
          </View>
          <Button label="Auto Split" variant="soft" compact onPress={handleAutoWaterfall} style={{ marginBottom: 4 }} />
        </View>

        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Field
              label="Interest (₹)"
              value={interestInput}
              onChangeText={setInterestInput}
              placeholder="0"
              keyboardType="decimal-pad"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Field
              label="Reduce Principal (₹)"
              value={principalInput}
              onChangeText={setPrincipalInput}
              placeholder="0"
              keyboardType="decimal-pad"
            />
          </View>
        </View>

        <Field label="Date (YYYY-MM-DD)" value={paymentDate} onChangeText={setPaymentDate} />
        <SegmentedControl
          options={[
            { value: 'UPI', label: 'UPI' },
            { value: 'CASH', label: 'Cash' },
            { value: 'BANK', label: 'Bank' },
            { value: 'CHEQUE', label: 'Cheque' },
          ]}
          value={paymentMethod}
          onChange={setPaymentMethod}
          accentColor={accent}
        />
        <Field label="UTR / Reference (Optional)" value={referenceNo} onChangeText={setReferenceNo} placeholder="Optional reference" />
        <Button
          label={saving ? 'Posting...' : 'Post Payment'}
          variant={isLent ? 'lent' : 'borrowed'}
          onPress={handlePostPayment}
          disabled={saving}
        />
      </Card>

      {/* Add More Principal */}
      <SectionHeader title="Add More Principal" />
      <Card style={styles.formCard}>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          Posts an additional disbursement from the effective date forward without altering past interest.
        </Text>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Field
              label="Extra Principal (₹)"
              value={topUpAmount}
              onChangeText={setTopUpAmount}
              placeholder="e.g. 10000"
              keyboardType="decimal-pad"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Date" value={topUpDate} onChangeText={setTopUpDate} placeholder="YYYY-MM-DD" />
          </View>
        </View>
        <Field label="Note (Optional)" value={topUpNote} onChangeText={setTopUpNote} placeholder="Top-up reason" />
        <Button label="+ Add Principal" onPress={handleTopUpPrincipal} disabled={saving} />
      </Card>

      {/* Change Interest Rate */}
      <SectionHeader title="Interest Rate (Future Only)" />
      <Card style={styles.formCard}>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          Past accruals keep the old rate. The new rate applies only from the effective date onward.
        </Text>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Field
              label="New Rate (%)"
              value={newRate}
              onChangeText={setNewRate}
              placeholder="e.g. 1.5"
              keyboardType="decimal-pad"
            />
          </View>
          <View style={{ flex: 1, justifyContent: 'flex-end' }}>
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
        <Field label="Effective From (YYYY-MM-DD)" value={newRateDate} onChangeText={setNewRateDate} />
        <Field label="Reason (Optional)" value={newRateReason} onChangeText={setNewRateReason} placeholder="Agreed revision" />
        <Button label="Apply Rate From Date" variant="outline" onPress={handleChangeRate} disabled={saving} />

        <View style={[styles.divider, { backgroundColor: palette.border }]} />
        <Text style={[styles.subHeading, { color: palette.textSecondary }]}>
          Rate History ({ratePeriods.length})
        </Text>
        {ratePeriods.map((rp, idx) => (
          <Text key={`${rp.effectiveFrom}-${idx}`} style={[styles.meta, { color: palette.textMuted }]}>
            • {formatRatePpm(rp.ratePpm, rp.ratePeriod)} — effective {rp.effectiveFrom}
          </Text>
        ))}
      </Card>

      {/* Immutable Ledger Timeline */}
      <SectionHeader title="Ledger Timeline" trailing={`${events.length} entries`} />
      <Card padded={false}>
        {events.map((ev, idx) => {
          const isReversed = reversedIds.has(ev.id);
          const total = ev.allocations.reduce((s, a) => s + a.amountPaise, 0n);
          const canReverse = (ev.type === 'REPAYMENT' || ev.type === 'DISBURSEMENT') && !isReversed;

          return (
            <View
              key={ev.id}
              style={[
                styles.eventRow,
                idx > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
              ]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text
                  style={[
                    styles.eventTitle,
                    {
                      color: isReversed ? palette.textMuted : palette.text,
                      textDecorationLine: isReversed ? 'line-through' : 'none',
                    },
                  ]}>
                  {ev.type} · {formatINR(total)}
                </Text>
                <Text style={[styles.meta, { color: palette.textMuted }]}>
                  {ev.effectiveDate}
                  {ev.paymentMethod ? ` · ${ev.paymentMethod}` : ''}
                  {ev.referenceNo ? ` · ${ev.referenceNo}` : ''}
                  {isReversed ? ' · REVERSED' : ''}
                  {ev.note ? ` · ${ev.note}` : ''}
                </Text>
              </View>
              {canReverse ? (
                <Button
                  label="Reverse"
                  variant="danger"
                  compact
                  onPress={() => handleReverse(ev.id)}
                />
              ) : null}
            </View>
          );
        })}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: Spacing.xxxl },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  heroCard: { padding: Spacing.xl, gap: 6 },
  personName: { fontSize: 18, fontWeight: '700', marginTop: 2 },
  heroAmount: {
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: -0.9,
    fontVariant: ['tabular-nums'],
  },
  divider: { height: 1, marginVertical: Spacing.sm },
  statsRow: { flexDirection: 'row', gap: Spacing.sm },
  statCol: { flex: 1, gap: 2 },
  statLabel: { fontSize: 11, fontWeight: '600' },
  statVal: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  formCard: { gap: Spacing.md },
  row: { flexDirection: 'row', gap: Spacing.md },
  inlineRow: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-end' },
  subHeading: { fontSize: 12, fontWeight: '700' },
  meta: { fontSize: 12, lineHeight: 17, fontVariant: ['tabular-nums'] },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  eventTitle: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
