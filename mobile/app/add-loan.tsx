import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  Button,
  Card,
  Field,
  SectionHeader,
  SegmentedControl,
  usePalette,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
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
  const palette = usePalette();
  const { people, addLoan } = useLedger();

  const [direction, setDirection] = useState<Direction>(
    params.direction === 'BORROWED' ? 'BORROWED' : 'LENT'
  );
  const [personId, setPersonId] = useState<string>(params.personId ?? people[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [rate, setRate] = useState('2');
  const [ratePeriod, setRatePeriod] = useState<RatePeriod>('MONTHLY');
  const [interestMethod, setInterestMethod] = useState<InterestMethod>('REDUCING_SIMPLE');
  const [dayCountConvention, setDayCountConvention] =
    useState<DayCountConvention>('THIRTY_DAY_MONTH');
  const [startDate, setStartDate] = useState(getTodayLocalDate());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [referenceNo, setReferenceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const effectivePersonId = personId || people[0]?.id || '';
  const accent = direction === 'LENT' ? palette.lent : palette.borrowed;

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
      Alert.alert('Check inputs', err instanceof Error ? err.message : 'Could not create loan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      <SegmentedControl
        options={[
          { value: 'LENT', label: 'Money Lent' },
          { value: 'BORROWED', label: 'Money Borrowed' },
        ]}
        value={direction}
        onChange={setDirection}
        accentColor={accent}
      />

      <SectionHeader title="Person & Amount" />
      <Card style={styles.sectionCard}>
        <Text style={[styles.label, { color: palette.textSecondary }]}>Person *</Text>
        {people.length === 0 ? (
          <Button
            label="+ Add a Person First"
            variant="soft"
            onPress={() => router.push('/add-person')}
          />
        ) : (
          <View style={styles.chipWrap}>
            {people.map((p) => {
              const active = effectivePersonId === p.id;
              return (
                <Pressable
                  key={p.id}
                  onPress={() => setPersonId(p.id)}
                  style={[
                    styles.personChip,
                    {
                      borderColor: active ? accent : palette.border,
                      backgroundColor: active ? accent : palette.surfaceSubtle,
                    },
                  ]}>
                  <Text
                    style={{
                      color: active ? '#FFFFFF' : palette.text,
                      fontSize: 13,
                      fontWeight: '700',
                    }}>
                    {p.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}

        <Field
          label="Principal Amount *"
          prefix="₹"
          value={amount}
          onChangeText={setAmount}
          placeholder="50000"
          keyboardType="decimal-pad"
        />

        <Field
          label="Disbursement Date (YYYY-MM-DD)"
          value={startDate}
          onChangeText={setStartDate}
          placeholder="2026-01-01"
        />
      </Card>

      <SectionHeader title="Interest Terms" />
      <Card style={styles.sectionCard}>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Field
              label="Rate"
              suffix="%"
              value={rate}
              onChangeText={setRate}
              placeholder="2"
              keyboardType="decimal-pad"
            />
          </View>
          <View style={{ flex: 1, justifyContent: 'flex-end' }}>
            <Text style={[styles.label, { color: palette.textSecondary, marginBottom: 6 }]}>
              Period
            </Text>
            <SegmentedControl
              options={[
                { value: 'MONTHLY', label: '/mo' },
                { value: 'ANNUAL', label: '/yr' },
              ]}
              value={ratePeriod}
              onChange={setRatePeriod}
              accentColor={accent}
            />
          </View>
        </View>

        <Text style={[styles.label, { color: palette.textSecondary }]}>Method</Text>
        <SegmentedControl
          options={[
            { value: 'REDUCING_SIMPLE', label: 'Reducing Balance' },
            { value: 'FLAT_SIMPLE', label: 'Flat Simple' },
          ]}
          value={interestMethod}
          onChange={setInterestMethod}
          accentColor={accent}
        />

        <Text style={[styles.label, { color: palette.textSecondary }]}>Day Count</Text>
        <SegmentedControl
          options={[
            { value: 'THIRTY_DAY_MONTH', label: '30-Day Mo.' },
            { value: 'ACTUAL_365', label: 'Actual / 365' },
          ]}
          value={dayCountConvention}
          onChange={setDayCountConvention}
          accentColor={accent}
        />
      </Card>

      <SectionHeader title="Payment Details" />
      <Card style={styles.sectionCard}>
        <Text style={[styles.label, { color: palette.textSecondary }]}>Mode</Text>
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

        <Field
          label="Reference / UTR (Optional)"
          value={referenceNo}
          onChangeText={setReferenceNo}
          placeholder="Optional bank or UPI reference"
        />

        <Field
          label="Notes (Optional)"
          value={notes}
          onChangeText={setNotes}
          placeholder="Collateral, terms, or witness note"
          multiline
        />
      </Card>

      <Button
        label={
          saving
            ? 'Saving...'
            : `Save ${direction === 'LENT' ? 'Lent' : 'Borrowed'} Loan`
        }
        variant={direction === 'LENT' ? 'lent' : 'borrowed'}
        onPress={handleSave}
        disabled={saving}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: Spacing.xxxl },
  sectionCard: { gap: Spacing.md },
  label: { fontSize: 12, fontWeight: '600', letterSpacing: 0.2 },
  row: { flexDirection: 'row', gap: Spacing.md, alignItems: 'flex-end' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  personChip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
});
