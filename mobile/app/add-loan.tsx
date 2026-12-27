import { Link, useLocalSearchParams, useRouter } from 'expo-router';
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
import { percentToRatePpm, rupeesToPaise } from '@/src/domain/money';
import type {
  DayCountConvention,
  Direction,
  InterestMethod,
  PaymentMethod,
  RatePeriod,
} from '@/src/domain/types';
import { useLedger } from '@/src/state/LedgerContext';
import { getTodayLocalDate } from '@/src/utils/id';

export default function AddLoanScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ direction?: string; personId?: string }>();
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];
  const { people, addLoan } = useLedger();

  const [direction, setDirection] = useState<Direction>(
    params.direction === 'BORROWED' ? 'BORROWED' : 'LENT'
  );
  const [personId, setPersonId] = useState<string>(
    params.personId ?? people[0]?.id ?? ''
  );
  const [amount, setAmount] = useState('');
  const [rate, setRate] = useState('2');
  const [ratePeriod, setRatePeriod] = useState<RatePeriod>('MONTHLY');
  const [interestMethod, setInterestMethod] =
    useState<InterestMethod>('REDUCING_SIMPLE');
  const [dayCountConvention, setDayCountConvention] =
    useState<DayCountConvention>('THIRTY_DAY_MONTH');
  const [startDate, setStartDate] = useState(getTodayLocalDate());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [referenceNo, setReferenceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const effectivePersonId = personId || people[0]?.id || '';

  const handleSave = async () => {
    if (!effectivePersonId) {
      Alert.alert('Add a person first', 'Please select or add a borrower/lender.');
      return;
    }
    try {
      const principalPaise = rupeesToPaise(amount);
      if (principalPaise <= 0n) {
        Alert.alert('Invalid amount', 'Principal must be greater than ₹0.');
        return;
      }
      const ratePpm = percentToRatePpm(rate);
      parseLocalDate(startDate);

      setSaving(true);
      const loan = await addLoan({
        personId: effectivePersonId,
        direction,
        principalPaise,
        interestMethod,
        dayCountConvention,
        ratePpm,
        ratePeriod,
        startDate,
        paymentMethod,
        referenceNo: referenceNo.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      router.replace(`/loan/${loan.id}`);
    } catch (err) {
      Alert.alert(
        'Check inputs',
        err instanceof Error ? err.message : 'Could not create loan.'
      );
    } finally {
      setSaving(false);
    }
  };

  const accent = direction === 'LENT' ? palette.lent : palette.borrowed;

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}>
      <Text style={[styles.label, { color: palette.textMuted }]}>Direction</Text>
      <View style={styles.chipRow}>
        {(['LENT', 'BORROWED'] as const).map((dir) => {
          const active = direction === dir;
          const color = dir === 'LENT' ? palette.lent : palette.borrowed;
          return (
            <Pressable
              key={dir}
              onPress={() => setDirection(dir)}
              style={[
                styles.chip,
                {
                  borderColor: active ? color : palette.border,
                  backgroundColor: active ? color : palette.card,
                },
              ]}>
              <Text
                style={[
                  styles.chipText,
                  { color: active ? '#FFFFFF' : palette.text },
                ]}>
                {dir === 'LENT' ? 'Money Lent' : 'Money Borrowed'}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[styles.label, { color: palette.textMuted }]}>Person *</Text>
      {people.length === 0 ? (
        <Link href="/add-person" asChild>
          <Pressable
            style={StyleSheet.flatten([
              styles.inlineNotice,
              { backgroundColor: palette.card, borderColor: palette.border },
            ])}>
            <Text style={{ color: palette.tint, fontWeight: '700' }}>
              + Add a person first
            </Text>
          </Pressable>
        </Link>
      ) : (
        <View style={styles.chipRowWrap}>
          {people.map((p) => {
            const active = effectivePersonId === p.id;
            return (
              <Pressable
                key={p.id}
                onPress={() => setPersonId(p.id)}
                style={[
                  styles.chipSmall,
                  {
                    borderColor: active ? accent : palette.border,
                    backgroundColor: active ? accent : palette.card,
                  },
                ]}>
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? '#FFFFFF' : palette.text },
                  ]}>
                  {p.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      <Text style={[styles.label, { color: palette.textMuted }]}>
        Principal Amount (₹) *
      </Text>
      <TextInput
        value={amount}
        onChangeText={setAmount}
        placeholder="e.g. 50000"
        keyboardType="decimal-pad"
        placeholderTextColor={palette.textMuted}
        style={[
          styles.input,
          { backgroundColor: palette.card, borderColor: palette.border, color: palette.text },
        ]}
      />

      <Text style={[styles.label, { color: palette.textMuted }]}>
        Interest Rate (%) & Period
      </Text>
      <View style={styles.row}>
        <TextInput
          value={rate}
          onChangeText={setRate}
          placeholder="2"
          keyboardType="decimal-pad"
          placeholderTextColor={palette.textMuted}
          style={[
            styles.input,
            {
              flex: 1,
              backgroundColor: palette.card,
              borderColor: palette.border,
              color: palette.text,
            },
          ]}
        />
        {(['MONTHLY', 'ANNUAL'] as const).map((period) => {
          const active = ratePeriod === period;
          return (
            <Pressable
              key={period}
              onPress={() => setRatePeriod(period)}
              style={[
                styles.chipSmall,
                {
                  borderColor: active ? accent : palette.border,
                  backgroundColor: active ? accent : palette.card,
                },
              ]}>
              <Text
                style={[
                  styles.chipText,
                  { color: active ? '#FFFFFF' : palette.text },
                ]}>
                {period === 'MONTHLY' ? '/mo' : '/yr'}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[styles.label, { color: palette.textMuted }]}>
        Interest Method
      </Text>
      <View style={styles.chipRow}>
        {(
          [
            ['REDUCING_SIMPLE', 'Reducing'],
            ['FLAT_SIMPLE', 'Flat Simple'],
          ] as const
        ).map(([val, label]) => {
          const active = interestMethod === val;
          return (
            <Pressable
              key={val}
              onPress={() => setInterestMethod(val)}
              style={[
                styles.chip,
                {
                  borderColor: active ? accent : palette.border,
                  backgroundColor: active ? accent : palette.card,
                },
              ]}>
              <Text
                style={[
                  styles.chipText,
                  { color: active ? '#FFFFFF' : palette.text },
                ]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[styles.label, { color: palette.textMuted }]}>
        Day Count Convention
      </Text>
      <View style={styles.chipRow}>
        {(
          [
            ['THIRTY_DAY_MONTH', '30-Day Mo.'],
            ['ACTUAL_365', 'Actual/365'],
          ] as const
        ).map(([val, label]) => {
          const active = dayCountConvention === val;
          return (
            <Pressable
              key={val}
              onPress={() => setDayCountConvention(val)}
              style={[
                styles.chip,
                {
                  borderColor: active ? accent : palette.border,
                  backgroundColor: active ? accent : palette.card,
                },
              ]}>
              <Text
                style={[
                  styles.chipText,
                  { color: active ? '#FFFFFF' : palette.text },
                ]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[styles.label, { color: palette.textMuted }]}>
        Disbursement Date (YYYY-MM-DD)
      </Text>
      <TextInput
        value={startDate}
        onChangeText={setStartDate}
        placeholder="2026-01-01"
        placeholderTextColor={palette.textMuted}
        style={[
          styles.input,
          { backgroundColor: palette.card, borderColor: palette.border, color: palette.text },
        ]}
      />

      <Text style={[styles.label, { color: palette.textMuted }]}>
        Payment Mode
      </Text>
      <View style={styles.chipRowWrap}>
        {(['UPI', 'CASH', 'BANK', 'CHEQUE'] as const).map((mode) => {
          const active = paymentMethod === mode;
          return (
            <Pressable
              key={mode}
              onPress={() => setPaymentMethod(mode)}
              style={[
                styles.chipSmall,
                {
                  borderColor: active ? accent : palette.border,
                  backgroundColor: active ? accent : palette.card,
                },
              ]}>
              <Text
                style={[
                  styles.chipText,
                  { color: active ? '#FFFFFF' : palette.text },
                ]}>
                {mode}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={[styles.label, { color: palette.textMuted }]}>
        Reference / UTR (Optional)
      </Text>
      <TextInput
        value={referenceNo}
        onChangeText={setReferenceNo}
        placeholder="Optional bank/UPI reference"
        placeholderTextColor={palette.textMuted}
        style={[
          styles.input,
          { backgroundColor: palette.card, borderColor: palette.border, color: palette.text },
        ]}
      />

      <Text style={[styles.label, { color: palette.textMuted }]}>Notes</Text>
      <TextInput
        value={notes}
        onChangeText={setNotes}
        placeholder="Optional terms or collateral note"
        multiline
        placeholderTextColor={palette.textMuted}
        style={[
          styles.input,
          {
            minHeight: 68,
            textAlignVertical: 'top',
            backgroundColor: palette.card,
            borderColor: palette.border,
            color: palette.text,
          },
        ]}
      />

      <Pressable
        disabled={saving}
        onPress={handleSave}
        style={[
          styles.button,
          { backgroundColor: accent, opacity: saving ? 0.6 : 1 },
        ]}>
        <Text style={styles.buttonText}>
          {saving ? 'Saving...' : `Save ${direction === 'LENT' ? 'Lent' : 'Borrowed'} Loan`}
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 10, paddingBottom: 36 },
  label: { fontSize: 12, fontWeight: '700', marginTop: 4 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  chipRow: { flexDirection: 'row', gap: 10 },
  chipRowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  chipSmall: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  chipText: { fontSize: 13, fontWeight: '700' },
  inlineNotice: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
  },
  button: {
    marginTop: 14,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  buttonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
