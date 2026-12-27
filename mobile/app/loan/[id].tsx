import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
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
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];
  const {
    getLoanSummary,
    recordPayment,
    addPrincipalTopUp,
    changeInterestRate,
    reversePayment,
  } = useLedger();

  const summary = id ? getLoanSummary(id) : undefined;

  // Record Payment (Interest / Principal split)
  const [interestInput, setInterestInput] = useState('');
  const [principalInput, setPrincipalInput] = useState('');
  const [waterfallInput, setWaterfallInput] = useState('');
  const [paymentDate, setPaymentDate] = useState(getTodayLocalDate());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [referenceNo, setReferenceNo] = useState('');

  // Top-up Principal (add more principal)
  const [topUpAmount, setTopUpAmount] = useState('');
  const [topUpDate, setTopUpDate] = useState(getTodayLocalDate());
  const [topUpNote, setTopUpNote] = useState('');

  // Change Interest Rate (future-only effective date)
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
      Alert.alert(
        'Invalid amount',
        err instanceof Error ? err.message : 'Enter a valid rupee amount.'
      );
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
      Alert.alert(
        'Payment failed',
        err instanceof Error ? err.message : 'Unexpected error'
      );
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
      Alert.alert(
        'Could not add principal',
        err instanceof Error ? err.message : 'Check amount and date.'
      );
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
      Alert.alert(
        'Could not change rate',
        err instanceof Error ? err.message : 'Check rate and effective date.'
      );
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
              await reversePayment({
                loanId: loan.id,
                eventId,
                reason: 'Reversed by user',
              });
            } catch (err) {
              Alert.alert(
                'Could not reverse',
                err instanceof Error ? err.message : 'Unexpected error'
              );
            }
          },
        },
      ]
    );
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}>
      {/* Summary */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text
          style={[
            styles.badge,
            {
              color: accent,
              backgroundColor: isLent ? palette.lentBg : palette.borrowedBg,
            },
          ]}>
          {isLent ? 'MONEY LENT' : 'MONEY BORROWED'}
        </Text>
        <Text style={[styles.title, { color: palette.text }]}>{person.name}</Text>
        <Text style={[styles.bigAmount, { color: accent }]}>
          {formatINR(position.totalOutstandingPaise)}
        </Text>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          As of {position.asOfDate} · Principal due:{' '}
          {formatINR(position.principalOutstandingPaise)}
        </Text>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          Interest accrued: {formatINR(position.interestAccruedPaise)} · Paid:{' '}
          {formatINR(position.interestPaidPaise)} · Unpaid:{' '}
          {formatINR(position.interestUnpaidPaise)}
        </Text>
      </View>

      {/* Record Interest / Reduce Principal */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Record Interest / Reduce Principal
        </Text>
        <View style={styles.row}>
          <TextInput
            value={waterfallInput}
            onChangeText={setWaterfallInput}
            placeholder="Lump sum (₹)"
            keyboardType="decimal-pad"
            placeholderTextColor={palette.textMuted}
            style={[
              styles.input,
              {
                flex: 1,
                backgroundColor: palette.background,
                borderColor: palette.border,
                color: palette.text,
              },
            ]}
          />
          <Pressable
            onPress={handleAutoWaterfall}
            style={[styles.autoBtn, { borderColor: accent }]}>
            <Text style={{ color: accent, fontWeight: '700', fontSize: 12 }}>
              Auto Split
            </Text>
          </Pressable>
        </View>

        <View style={styles.row}>
          <TextInput
            value={interestInput}
            onChangeText={setInterestInput}
            placeholder="Interest (₹)"
            keyboardType="decimal-pad"
            placeholderTextColor={palette.textMuted}
            style={[
              styles.input,
              {
                flex: 1,
                backgroundColor: palette.background,
                borderColor: palette.border,
                color: palette.text,
              },
            ]}
          />
          <TextInput
            value={principalInput}
            onChangeText={setPrincipalInput}
            placeholder="Reduce principal (₹)"
            keyboardType="decimal-pad"
            placeholderTextColor={palette.textMuted}
            style={[
              styles.input,
              {
                flex: 1,
                backgroundColor: palette.background,
                borderColor: palette.border,
                color: palette.text,
              },
            ]}
          />
        </View>

        <TextInput
          value={paymentDate}
          onChangeText={setPaymentDate}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={palette.textMuted}
          style={[
            styles.input,
            {
              backgroundColor: palette.background,
              borderColor: palette.border,
              color: palette.text,
            },
          ]}
        />

        <View style={styles.row}>
          {(['UPI', 'CASH', 'BANK', 'CHEQUE'] as const).map((mode) => {
            const active = paymentMethod === mode;
            return (
              <Pressable
                key={mode}
                onPress={() => setPaymentMethod(mode)}
                style={[
                  styles.modeChip,
                  {
                    borderColor: active ? accent : palette.border,
                    backgroundColor: active ? accent : palette.background,
                  },
                ]}>
                <Text
                  style={{
                    color: active ? '#FFFFFF' : palette.text,
                    fontSize: 11,
                    fontWeight: '700',
                  }}>
                  {mode}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <TextInput
          value={referenceNo}
          onChangeText={setReferenceNo}
          placeholder="UTR / Reference (optional)"
          placeholderTextColor={palette.textMuted}
          style={[
            styles.input,
            {
              backgroundColor: palette.background,
              borderColor: palette.border,
              color: palette.text,
            },
          ]}
        />

        <Pressable
          disabled={saving}
          onPress={handlePostPayment}
          style={[
            styles.submitBtn,
            { backgroundColor: accent, opacity: saving ? 0.6 : 1 },
          ]}>
          <Text style={styles.submitText}>
            {saving ? 'Posting...' : 'Post Payment'}
          </Text>
        </Pressable>
      </View>

      {/* Add More Principal (Top-up) */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Add More Principal (Top-up)
        </Text>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          Posts a new disbursement entry from the effective date forward. Past interest stays untouched.
        </Text>
        <View style={styles.row}>
          <TextInput
            value={topUpAmount}
            onChangeText={setTopUpAmount}
            placeholder="Extra principal (₹)"
            keyboardType="decimal-pad"
            placeholderTextColor={palette.textMuted}
            style={[
              styles.input,
              {
                flex: 1,
                backgroundColor: palette.background,
                borderColor: palette.border,
                color: palette.text,
              },
            ]}
          />
          <TextInput
            value={topUpDate}
            onChangeText={setTopUpDate}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={palette.textMuted}
            style={[
              styles.input,
              {
                flex: 1,
                backgroundColor: palette.background,
                borderColor: palette.border,
                color: palette.text,
              },
            ]}
          />
        </View>
        <TextInput
          value={topUpNote}
          onChangeText={setTopUpNote}
          placeholder="Note (optional)"
          placeholderTextColor={palette.textMuted}
          style={[
            styles.input,
            {
              backgroundColor: palette.background,
              borderColor: palette.border,
              color: palette.text,
            },
          ]}
        />
        <Pressable
          disabled={saving}
          onPress={handleTopUpPrincipal}
          style={[
            styles.submitBtn,
            { backgroundColor: palette.tint, opacity: saving ? 0.6 : 1 },
          ]}>
          <Text style={styles.submitText}>+ Add Principal</Text>
        </Pressable>
      </View>

      {/* Change Interest Rate (Future-only) */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Change Interest Rate (Future Only)
        </Text>
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          Existing historical accruals keep the old rate. The new rate applies only from the effective date onward.
        </Text>
        <View style={styles.row}>
          <TextInput
            value={newRate}
            onChangeText={setNewRate}
            placeholder="New rate %"
            keyboardType="decimal-pad"
            placeholderTextColor={palette.textMuted}
            style={[
              styles.input,
              {
                flex: 1,
                backgroundColor: palette.background,
                borderColor: palette.border,
                color: palette.text,
              },
            ]}
          />
          {(['MONTHLY', 'ANNUAL'] as const).map((period) => {
            const active = newRatePeriod === period;
            return (
              <Pressable
                key={period}
                onPress={() => setNewRatePeriod(period)}
                style={[
                  styles.periodChip,
                  {
                    borderColor: active ? accent : palette.border,
                    backgroundColor: active ? accent : palette.background,
                  },
                ]}>
                <Text
                  style={{
                    color: active ? '#FFFFFF' : palette.text,
                    fontSize: 11,
                    fontWeight: '700',
                  }}>
                  {period === 'MONTHLY' ? '/mo' : '/yr'}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <TextInput
          value={newRateDate}
          onChangeText={setNewRateDate}
          placeholder="Effective from (YYYY-MM-DD)"
          placeholderTextColor={palette.textMuted}
          style={[
            styles.input,
            {
              backgroundColor: palette.background,
              borderColor: palette.border,
              color: palette.text,
            },
          ]}
        />
        <TextInput
          value={newRateReason}
          onChangeText={setNewRateReason}
          placeholder="Reason (optional)"
          placeholderTextColor={palette.textMuted}
          style={[
            styles.input,
            {
              backgroundColor: palette.background,
              borderColor: palette.border,
              color: palette.text,
            },
          ]}
        />
        <Pressable
          disabled={saving}
          onPress={handleChangeRate}
          style={[
            styles.submitBtn,
            { backgroundColor: palette.borrowed, opacity: saving ? 0.6 : 1 },
          ]}>
          <Text style={styles.submitText}>Apply Rate From Date</Text>
        </Pressable>

        <Text style={[styles.metaBold, { color: palette.text, marginTop: 4 }]}>
          Rate History ({ratePeriods.length})
        </Text>
        {ratePeriods.map((rp, idx) => (
          <Text
            key={`${rp.effectiveFrom}-${idx}`}
            style={[styles.meta, { color: palette.textMuted }]}>
            • {formatRatePpm(rp.ratePpm, rp.ratePeriod)} — from {rp.effectiveFrom}
          </Text>
        ))}
      </View>

      {/* Immutable Ledger Timeline */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Ledger Timeline ({events.length})
        </Text>
        {events.map((ev) => {
          const isReversed = reversedIds.has(ev.id);
          const total = ev.allocations.reduce((s, a) => s + a.amountPaise, 0n);
          const canReverse =
            (ev.type === 'REPAYMENT' || ev.type === 'DISBURSEMENT') && !isReversed;

          return (
            <View
              key={ev.id}
              style={[styles.eventRow, { borderTopColor: palette.border }]}>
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
                <Pressable
                  onPress={() => handleReverse(ev.id)}
                  style={[styles.reverseBtn, { borderColor: palette.danger }]}>
                  <Text
                    style={{
                      color: palette.danger,
                      fontSize: 11,
                      fontWeight: '700',
                    }}>
                    Reverse
                  </Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 14, paddingBottom: 44 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { padding: 16, borderRadius: 14, borderWidth: 1, gap: 10 },
  badge: {
    alignSelf: 'flex-start',
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden',
  },
  title: { fontSize: 20, fontWeight: '800' },
  bigAmount: { fontSize: 28, fontWeight: '800' },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 12, lineHeight: 17 },
  metaBold: { fontSize: 12, fontWeight: '700' },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  autoBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  modeChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  periodChip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    alignItems: 'center',
  },
  submitBtn: {
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 2,
  },
  submitText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
    gap: 8,
  },
  eventTitle: { fontSize: 14, fontWeight: '700' },
  reverseBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
});
