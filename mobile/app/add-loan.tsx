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

import { useColorScheme } from '@/components/useColorScheme';
import {
  ConfirmDialogModal,
  InlineBanner,
  UnsavedChangesSheet,
  usePalette,
  useToast,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { assertNotFutureDate, parseLocalDate } from '@/src/domain/dates';
import { formatINR, percentToRatePpm, rupeesToPaise } from '@/src/domain/money';
import {
  assertOnOrAfterDate,
  isLargeAmount,
  validateInterestRate,
} from '@/src/domain/validations';
import type {
  DayCountConvention,
  Direction,
  InterestMethod,
  PaymentMethod,
  RatePeriod,
} from '@/src/domain/types';
import { useLedger } from '@/src/state/LedgerContext';
import { getTodayLocalDate } from '@/src/utils/id';

const MONTH_SHORT = [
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

function formatDisplayDate(isoDate: string): string {
  try {
    const { year, month, day } = parseLocalDate(isoDate);
    return `${String(day).padStart(2, '0')} ${MONTH_SHORT[month - 1]} ${year}`;
  } catch {
    return isoDate;
  }
}

function formatLiveIndianInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return '';
  const [intPart, fracPart] = cleaned.split('.');
  const limitedFrac = fracPart !== undefined ? fracPart.slice(0, 2) : undefined;
  const digits = intPart.replace(/^0+(?=\d)/, '');
  if (digits.length <= 3) {
    return limitedFrac !== undefined ? `${digits}.${limitedFrac}` : digits;
  }
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  const formatted = `${rest},${lastThree}`;
  return limitedFrac !== undefined ? `${formatted}.${limitedFrac}` : formatted;
}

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

export default function AddLoanScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ direction?: string; personId?: string }>();
  const scheme = useColorScheme();
  const palette = usePalette();
  const isDark = scheme === 'dark';
  const { people, accounts, isOnline, addLoan } = useLedger();
  const { showToast } = useToast();
  const [showPrecisionTip, setShowPrecisionTip] = useState(true);
  const [showUnsavedSheet, setShowUnsavedSheet] = useState(false);
  const [pendingLoanConfirm, setPendingLoanConfirm] = useState<{
    message: string;
    ratePpm: bigint;
  } | null>(null);

  const [step, setStep] = useState<1 | 2>(1);
  const [direction, setDirection] = useState<Direction>(
    params.direction === 'BORROWED' ? 'BORROWED' : 'LENT'
  );
  const [personId, setPersonId] = useState<string>(params.personId ?? people[0]?.id ?? '');
  const [showPersonPicker, setShowPersonPicker] = useState(false);

  const [amountRaw, setAmountRaw] = useState('');
  const [startDate, setStartDate] = useState(getTodayLocalDate());
  const [showDateEditor, setShowDateEditor] = useState(false);
  const [maturityDate, setMaturityDate] = useState('');
  const [showMaturityEditor, setShowMaturityEditor] = useState(false);

  const [rate, setRate] = useState('2');
  const [ratePeriod, setRatePeriod] = useState<RatePeriod>('MONTHLY');
  const [interestMethod, setInterestMethod] = useState<InterestMethod>('REDUCING_SIMPLE');
  const [dayCountConvention, setDayCountConvention] =
    useState<DayCountConvention>('ACTUAL_365');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [accountId, setAccountId] = useState<string>('');
  const [referenceNo, setReferenceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const effectivePersonId = personId || people[0]?.id || '';
  const selectedPerson = useMemo(
    () => people.find((p) => p.id === effectivePersonId),
    [people, effectivePersonId]
  );

  const effectiveAccountId = useMemo(() => {
    if (accountId && accounts.some((a) => a.id === accountId)) return accountId;
    const matched = accounts.find((a) => a.type === paymentMethod);
    return matched?.id ?? accounts[0]?.id ?? '';
  }, [accountId, accounts, paymentMethod]);

  const parsedAmountPaise = useMemo(() => {
    try {
      const cleaned = amountRaw.replace(/,/g, '').trim();
      if (!cleaned) return 0n;
      return rupeesToPaise(cleaned);
    } catch {
      return 0n;
    }
  }, [amountRaw]);

  const accent = direction === 'LENT' ? palette.tint : palette.borrowed;
  const accentSoft = direction === 'LENT' ? palette.tintSoft : palette.borrowedBg;

  const surfaceBg = isDark ? '#0B0F14' : palette.background;
  const cardBg = isDark ? '#141920' : palette.card;
  const subtleBg = isDark ? '#1B222C' : palette.surfaceSubtle;
  const borderColor = isDark ? '#26303D' : palette.border;
  const primaryNextBg = isDark ? '#FFFFFF' : '#111827';
  const primaryNextFg = isDark ? '#0B0F14' : '#FFFFFF';
  const saveCtaBg = direction === 'LENT' ? '#10B981' : '#D97706';
  const saveCtaFg = '#062016';

  const handleBack = () => {
    if (step === 2) {
      setStep(1);
    } else if (parsedAmountPaise > 0n || notes.trim().length > 0 || referenceNo.trim().length > 0) {
      setShowUnsavedSheet(true);
    } else {
      router.back();
    }
  };

  const handleNext = () => {
    if (!effectivePersonId) {
      showToast({
        tone: 'warning',
        title: 'Person Required',
        subtitle: 'Please choose or add a person first.',
      });
      return;
    }
    if (parsedAmountPaise <= 0n) {
      showToast({
        tone: 'warning',
        title: 'Amount Required',
        subtitle: 'Principal must be greater than ₹0.',
      });
      return;
    }
    try {
      assertNotFutureDate(startDate, getTodayLocalDate(), 'Disbursement date');
      if (maturityDate.trim().length > 0) {
        assertOnOrAfterDate(
          maturityDate.trim(),
          startDate,
          'Maturity date',
          'disbursement date'
        );
      }
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Invalid Date',
        subtitle: err instanceof Error ? err.message : 'Enter date as YYYY-MM-DD.',
      });
      setShowDateEditor(true);
      return;
    }
    setStep(2);
  };

  const commitLoan = async (ratePpm: bigint) => {
    try {
      setSaving(true);
      const trimmedMaturity = maturityDate.trim() || undefined;
      const loan = await addLoan({
        personId: effectivePersonId,
        direction,
        principalPaise: parsedAmountPaise,
        interestMethod,
        dayCountConvention,
        ratePpm,
        ratePeriod,
        startDate,
        maturityDate: trimmedMaturity,
        paymentMethod,
        accountId: effectiveAccountId || undefined,
        referenceNo: referenceNo.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      showToast({
        tone: 'success',
        title: 'Loan Saved Successfully',
        subtitle: `${formatINR(parsedAmountPaise)} for ${selectedPerson?.name ?? 'contact'} added to ${
          direction === 'LENT' ? 'Money Lent' : 'Money Borrowed'
        }.`,
      });
      router.replace(`/loan/${loan.id}`);
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Check Inputs',
        subtitle: err instanceof Error ? err.message : 'Could not create loan.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (!effectivePersonId) {
      showToast({
        tone: 'warning',
        title: 'Person Required',
        subtitle: 'Please select or add a borrower/lender.',
      });
      return;
    }
    try {
      if (parsedAmountPaise <= 0n) {
        showToast({
          tone: 'warning',
          title: 'Invalid Amount',
          subtitle: 'Principal must be greater than ₹0.',
        });
        setStep(1);
        return;
      }
      const ratePpm = percentToRatePpm(rate);
      const rateCheck = validateInterestRate(ratePpm, ratePeriod);
      if (!rateCheck.ok) {
        showToast({
          tone: 'error',
          title: 'Invalid Interest Rate',
          subtitle: rateCheck.error,
        });
        return;
      }
      assertNotFutureDate(startDate, getTodayLocalDate(), 'Disbursement date');
      if (maturityDate.trim().length > 0) {
        assertOnOrAfterDate(
          maturityDate.trim(),
          startDate,
          'Maturity date',
          'disbursement date'
        );
      }

      const warnings: string[] = [];
      if (isLargeAmount(parsedAmountPaise)) {
        warnings.push(`Large amount: ${formatINR(parsedAmountPaise)}.`);
      }
      if (rateCheck.warning) {
        warnings.push(rateCheck.warning);
      }

      if (warnings.length > 0) {
        setPendingLoanConfirm({ message: warnings.join('\n\n'), ratePpm });
        return;
      }

      await commitLoan(ratePpm);
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Check Inputs',
        subtitle: err instanceof Error ? err.message : 'Could not create loan.',
      });
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: surfaceBg }]} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* Minimal Step Header */}
        <View style={styles.header}>
          <Pressable
            onPress={handleBack}
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={({ pressed }) => [styles.backIconBtn, pressed && { opacity: 0.6 }]}>
            <SymbolView
              name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
              tintColor={palette.text}
              size={22}
            />
          </Pressable>
          <Text style={[styles.stepLabel, { color: palette.textSecondary }]}>
            Step {step} of 2
          </Text>
          <View style={styles.backIconBtn} />
        </View>

        {/* Progress Bar */}
        <View style={[styles.progressTrack, { backgroundColor: subtleBg }]}>
          <View
            style={[
              styles.progressFill,
              {
                width: step === 1 ? '50%' : '100%',
                backgroundColor: direction === 'LENT' ? '#10B981' : '#F59E0B',
              },
            ]}
          />
        </View>

        {step === 1 ? (
          <>
            <ScrollView
              style={styles.flex}
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              <Text style={[styles.title, { color: palette.text }]}>Loan Essentials</Text>
              <Text style={[styles.subtitle, { color: palette.textMuted }]}>
                Who is this loan with and how much?
              </Text>

              {/* Segmented Direction Selector */}
              <View style={[styles.directionTrack, { backgroundColor: cardBg, borderColor }]}>
                {(['LENT', 'BORROWED'] as const).map((dir) => {
                  const active = direction === dir;
                  const dirAccent = dir === 'LENT' ? '#10B981' : '#F59E0B';
                  const dirTint = dir === 'LENT' ? accentSoft : palette.borrowedBg;
                  return (
                    <Pressable
                      key={dir}
                      onPress={() => setDirection(dir)}
                      style={[
                        styles.directionOption,
                        active && {
                          backgroundColor: dirTint,
                          borderColor: dirAccent,
                          borderWidth: 1,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.directionText,
                          {
                            color: active ? dirAccent : palette.textMuted,
                            fontWeight: active ? '700' : '600',
                          },
                        ]}>
                        {dir === 'LENT' ? 'Money Lent' : 'Money Borrowed'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Hero Amount Input */}
              <View style={styles.amountSection}>
                <Text style={[styles.fieldEyebrow, { color: palette.textMuted }]}>Amount</Text>
                <View style={[styles.amountRow, { borderBottomColor: borderColor }]}>
                  <Text style={[styles.rupeeSign, { color: palette.textMuted }]}>₹</Text>
                  <TextInput
                    value={amountRaw}
                    onChangeText={(txt) => setAmountRaw(formatLiveIndianInput(txt))}
                    placeholder="50,000"
                    placeholderTextColor={isDark ? '#374151' : '#CBD5E1'}
                    keyboardType="decimal-pad"
                    style={[styles.amountInput, { color: palette.text }]}
                  />
                </View>
              </View>

              {/* Person Card Row */}
              <View style={[styles.selectorCard, { backgroundColor: cardBg, borderColor }]}>
                <View style={styles.selectorRow}>
                  <View style={styles.selectorText}>
                    <Text style={[styles.selectorLabel, { color: palette.textMuted }]}>
                      Person
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.selectorValue,
                        { color: selectedPerson ? palette.text : palette.textMuted },
                      ]}>
                      {selectedPerson ? selectedPerson.name : 'No person selected'}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() =>
                      people.length === 0
                        ? router.push('/add-person')
                        : setShowPersonPicker((prev) => !prev)
                    }
                    style={({ pressed }) => [styles.changeBtn, pressed && { opacity: 0.65 }]}>
                    <Text style={[styles.changeText, { color: accent }]}>
                      {people.length === 0 ? '+ Add' : showPersonPicker ? 'Done' : 'Change'}
                    </Text>
                  </Pressable>
                </View>

                {showPersonPicker && people.length > 0 ? (
                  <View style={[styles.pickerDrawer, { borderTopColor: borderColor }]}>
                    {people.map((p) => {
                      const active = p.id === effectivePersonId;
                      return (
                        <Pressable
                          key={p.id}
                          onPress={() => {
                            setPersonId(p.id);
                            setShowPersonPicker(false);
                          }}
                          style={[
                            styles.pickerItem,
                            active && { backgroundColor: accentSoft },
                          ]}>
                          <Text
                            style={[
                              styles.pickerItemText,
                              { color: active ? accent : palette.text },
                            ]}>
                            {p.name}
                          </Text>
                          {active ? (
                            <Text style={{ color: accent, fontWeight: '800' }}>✓</Text>
                          ) : null}
                        </Pressable>
                      );
                    })}
                    <Pressable
                      onPress={() => {
                        setShowPersonPicker(false);
                        router.push('/add-person');
                      }}
                      style={styles.pickerItem}>
                      <Text style={{ color: accent, fontWeight: '700', fontSize: 13 }}>
                        + Add new person
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>

              {/* Disbursement Date Card Row */}
              <View style={[styles.selectorCard, { backgroundColor: cardBg, borderColor }]}>
                <Pressable
                  onPress={() => setShowDateEditor((prev) => !prev)}
                  style={styles.selectorRow}>
                  <View style={styles.selectorText}>
                    <Text style={[styles.selectorLabel, { color: palette.textMuted }]}>
                      Disbursement Date
                    </Text>
                    <Text style={[styles.selectorValue, { color: palette.text }]}>
                      {formatDisplayDate(startDate)}
                    </Text>
                  </View>
                  <SymbolView
                    name={{
                      ios: 'calendar',
                      android: 'calendar_today',
                      web: 'calendar_today',
                    }}
                    tintColor={palette.textSecondary}
                    size={20}
                  />
                </Pressable>

                {showDateEditor ? (
                  <View style={[styles.dateDrawer, { borderTopColor: borderColor }]}>
                    <TextInput
                      value={startDate}
                      onChangeText={setStartDate}
                      placeholder="YYYY-MM-DD"
                      placeholderTextColor={palette.textMuted}
                      style={[
                        styles.inlineDateInput,
                        {
                          backgroundColor: subtleBg,
                          borderColor,
                          color: palette.text,
                        },
                      ]}
                    />
                    <Pressable
                      onPress={() => {
                        setStartDate(getTodayLocalDate());
                        setShowDateEditor(false);
                      }}
                      style={[styles.todayChip, { backgroundColor: accentSoft }]}>
                      <Text style={{ color: accent, fontSize: 12, fontWeight: '700' }}>
                        Today
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            </ScrollView>

            {/* Pinned Step 1 Footer */}
            <View style={[styles.footer, { backgroundColor: surfaceBg }]}>
              <Pressable
                onPress={handleNext}
                style={({ pressed }) => [
                  styles.nextBtn,
                  { backgroundColor: primaryNextBg, opacity: pressed ? 0.85 : 1 },
                ]}>
                <Text style={[styles.nextBtnText, { color: primaryNextFg }]}>
                  Next → Interest & Mode
                </Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <ScrollView
              style={styles.flex}
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              <Text style={[styles.title, { color: palette.text }]}>Interest & Mode</Text>
              <Text style={[styles.subtitle, { color: palette.textMuted }]}>
                Configure rate, method, and payment details.
              </Text>

              {/* Interest Rate */}
              <Text style={[styles.sectionLabel, { color: palette.text }]}>
                Interest Rate
              </Text>
              <View style={styles.rateRow}>
                <View
                  style={[
                    styles.rateInputBox,
                    { backgroundColor: cardBg, borderColor },
                  ]}>
                  <TextInput
                    value={rate}
                    onChangeText={setRate}
                    placeholder="2"
                    placeholderTextColor={palette.textMuted}
                    keyboardType="decimal-pad"
                    style={[styles.rateInput, { color: palette.text }]}
                  />
                  <Text style={[styles.percentSign, { color: palette.textMuted }]}>%</Text>
                </View>

                <View
                  style={[
                    styles.periodTrack,
                    { backgroundColor: cardBg, borderColor },
                  ]}>
                  {(['MONTHLY', 'ANNUAL'] as const).map((period) => {
                    const active = ratePeriod === period;
                    return (
                      <Pressable
                        key={period}
                        onPress={() => setRatePeriod(period)}
                        style={[
                          styles.periodOption,
                          active && { backgroundColor: subtleBg },
                        ]}>
                        <Text
                          style={[
                            styles.periodText,
                            {
                              color: active ? palette.text : palette.textMuted,
                              fontWeight: active ? '700' : '600',
                            },
                          ]}>
                          {period === 'MONTHLY' ? '/mo' : '/yr'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Method & Day Count 2x2 Grid */}
              <View style={styles.gridRow}>
                {(
                  [
                    ['REDUCING_SIMPLE', 'Reducing Simple'],
                    ['FLAT_SIMPLE', 'Flat Simple'],
                  ] as const
                ).map(([val, label]) => {
                  const active = interestMethod === val;
                  return (
                    <Pressable
                      key={val}
                      onPress={() => setInterestMethod(val)}
                      style={[
                        styles.pillChoice,
                        {
                          backgroundColor: active ? subtleBg : cardBg,
                          borderColor: active ? (isDark ? '#475569' : palette.borderStrong) : borderColor,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.pillChoiceText,
                          {
                            color: active ? palette.text : palette.textMuted,
                            fontWeight: active ? '700' : '600',
                          },
                        ]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text
                style={{
                  fontSize: 12,
                  color: palette.textMuted,
                  marginTop: -2,
                  marginBottom: 4,
                }}>
                Simple interest only — no compounding on unpaid interest.
              </Text>

              <View style={styles.gridRow}>
                {(
                  [
                    ['THIRTY_DAY_MONTH', '30-Day Mo'],
                    ['ACTUAL_365', 'Actual / 365'],
                  ] as const
                ).map(([val, label]) => {
                  const active = dayCountConvention === val;
                  return (
                    <Pressable
                      key={val}
                      onPress={() => setDayCountConvention(val)}
                      style={[
                        styles.pillChoice,
                        {
                          backgroundColor: active ? subtleBg : cardBg,
                          borderColor: active ? (isDark ? '#475569' : palette.borderStrong) : borderColor,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.pillChoiceText,
                          {
                            color: active ? palette.text : palette.textMuted,
                            fontWeight: active ? '700' : '600',
                          },
                        ]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Payment Mode with Icons (Matching Mockup 3) */}
              <Text style={[styles.sectionLabel, { color: palette.text, marginTop: 10 }]}>
                Payment Mode
              </Text>
              <View style={styles.paymentModeRow}>
                {PAYMENT_MODES.map((mode) => {
                  const active = paymentMethod === mode.value;
                  const activeBorder = direction === 'LENT' ? '#10B981' : '#F59E0B';
                  const activeFill =
                    direction === 'LENT'
                      ? isDark
                        ? 'rgba(16, 185, 129, 0.14)'
                        : '#E6F4F0'
                      : isDark
                        ? 'rgba(245, 158, 11, 0.14)'
                        : '#FEF3E2';
                  return (
                    <Pressable
                      key={mode.value}
                      onPress={() => {
                        setPaymentMethod(mode.value);
                        const match = accounts.find((a) => a.type === mode.value);
                        if (match) setAccountId(match.id);
                      }}
                      style={[
                        styles.modePill,
                        {
                          backgroundColor: active ? activeFill : cardBg,
                          borderColor: active ? activeBorder : borderColor,
                        },
                        active && isDark && styles.modePillGlow,
                      ]}>
                      <SymbolView
                        name={{
                          ios: mode.iosIcon as any,
                          android: mode.androidIcon as any,
                          web: mode.androidIcon as any,
                        }}
                        tintColor={active ? activeBorder : palette.textMuted}
                        size={15}
                      />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.modePillText,
                          {
                            color: active ? palette.text : palette.textMuted,
                            fontWeight: active ? '700' : '600',
                          },
                        ]}>
                        {mode.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Account Selector (synced with backend accounts schema) */}
              {accounts.length > 0 ? (
                <View style={{ gap: 6, marginTop: 2 }}>
                  <Text style={[styles.sectionLabel, { color: palette.textSecondary, fontSize: 12 }]}>
                    Account
                  </Text>
                  <View style={styles.paymentModeRow}>
                    {accounts.map((acc) => {
                      const active = effectiveAccountId === acc.id;
                      const activeBorder = direction === 'LENT' ? '#10B981' : '#F59E0B';
                      const activeFill =
                        direction === 'LENT'
                          ? isDark
                            ? 'rgba(16, 185, 129, 0.14)'
                            : '#E6F4F0'
                          : isDark
                            ? 'rgba(245, 158, 11, 0.14)'
                            : '#FEF3E2';
                      return (
                        <Pressable
                          key={acc.id}
                          onPress={() => setAccountId(acc.id)}
                          style={[
                            styles.modePill,
                            {
                              backgroundColor: active ? activeFill : cardBg,
                              borderColor: active ? activeBorder : borderColor,
                            },
                          ]}>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.modePillText,
                              {
                                color: active ? palette.text : palette.textMuted,
                                fontWeight: active ? '700' : '600',
                              },
                            ]}>
                            {acc.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {/* Optional UTR / Reference */}
              <View style={[styles.utrBox, { backgroundColor: cardBg, borderColor }]}>
                <SymbolView
                  name={{ ios: 'tag', android: 'sell', web: 'sell' }}
                  tintColor={palette.textMuted}
                  size={16}
                />
                <TextInput
                  value={referenceNo}
                  onChangeText={setReferenceNo}
                  placeholder="Optional UTR / reference"
                  placeholderTextColor={palette.textMuted}
                  style={[styles.utrInput, { color: palette.text }]}
                />
              </View>

              {/* Optional Maturity Date */}
              <View style={[styles.selectorCard, { backgroundColor: cardBg, borderColor }]}>
                <Pressable
                  onPress={() => setShowMaturityEditor((prev) => !prev)}
                  style={styles.selectorRow}>
                  <View style={styles.selectorText}>
                    <Text style={[styles.selectorLabel, { color: palette.textMuted }]}>
                      Maturity Date (Optional)
                    </Text>
                    <Text
                      style={[
                        styles.selectorValue,
                        { color: maturityDate.trim() ? palette.text : palette.textMuted },
                      ]}>
                      {maturityDate.trim()
                        ? formatDisplayDate(maturityDate.trim())
                        : 'Not set'}
                    </Text>
                  </View>
                  <SymbolView
                    name={{
                      ios: 'calendar.badge.clock',
                      android: 'event',
                      web: 'event',
                    }}
                    tintColor={palette.textSecondary}
                    size={20}
                  />
                </Pressable>

                {showMaturityEditor ? (
                  <View style={[styles.dateDrawer, { borderTopColor: borderColor }]}>
                    <TextInput
                      value={maturityDate}
                      onChangeText={setMaturityDate}
                      placeholder="YYYY-MM-DD"
                      placeholderTextColor={palette.textMuted}
                      style={[
                        styles.inlineDateInput,
                        {
                          backgroundColor: subtleBg,
                          borderColor,
                          color: palette.text,
                        },
                      ]}
                    />
                    {maturityDate.trim() ? (
                      <Pressable
                        onPress={() => {
                          setMaturityDate('');
                          setShowMaturityEditor(false);
                        }}
                        style={[styles.todayChip, { backgroundColor: palette.surfaceSubtle }]}>
                        <Text
                          style={{
                            color: palette.textSecondary,
                            fontSize: 12,
                            fontWeight: '700',
                          }}>
                          Clear
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </View>

              {/* Optional Notes */}
              <View style={[styles.utrBox, { backgroundColor: cardBg, borderColor, minHeight: 54 }]}>
                <TextInput
                  value={notes}
                  onChangeText={setNotes}
                  placeholder="Optional notes or collateral"
                  placeholderTextColor={palette.textMuted}
                  style={[styles.utrInput, { color: palette.text }]}
                />
              </View>

              {showPrecisionTip && dayCountConvention === 'THIRTY_DAY_MONTH' ? (
                <InlineBanner
                  tone="info"
                  title="Interest Tip"
                  message="Switching to Actual / 365 gives higher precision for short-term loans."
                  actionLabel="Got it"
                  onAction={() => setShowPrecisionTip(false)}
                />
              ) : null}
            </ScrollView>

            {/* Pinned Step 2 Footer */}
            <View style={[styles.footerRow, { backgroundColor: surfaceBg }]}>
              <Pressable
                onPress={() => setStep(1)}
                style={({ pressed }) => [
                  styles.backFooterBtn,
                  { backgroundColor: subtleBg, borderColor, opacity: pressed ? 0.8 : 1 },
                ]}>
                <Text style={[styles.backFooterText, { color: palette.text }]}>Back</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  !isOnline
                    ? 'Save disabled while offline'
                    : `Save loan of ${formatINR(parsedAmountPaise)}`
                }
                accessibilityState={{ disabled: saving || !isOnline }}
                disabled={saving || !isOnline}
                onPress={handleSave}
                style={({ pressed }) => [
                  styles.saveBtn,
                  {
                    backgroundColor: saveCtaBg,
                    opacity: saving || !isOnline ? 0.55 : pressed ? 0.86 : 1,
                  },
                ]}>
                <Text style={[styles.saveBtnText, { color: saveCtaFg }]}>
                  {saving
                    ? 'Saving...'
                    : !isOnline
                      ? 'Offline — Read-Only'
                      : `Save ${formatINR(parsedAmountPaise)}`}
                </Text>
              </Pressable>
            </View>
          </>
        )}
      </KeyboardAvoidingView>
      <UnsavedChangesSheet
        visible={showUnsavedSheet}
        message="You have entered loan details. Leave without saving?"
        onDiscard={() => {
          setShowUnsavedSheet(false);
          router.back();
        }}
        onKeepEditing={() => setShowUnsavedSheet(false)}
      />
      <ConfirmDialogModal
        visible={pendingLoanConfirm !== null}
        title="Please Double-Check"
        message={pendingLoanConfirm?.message ?? ''}
        cancelLabel="Edit"
        confirmLabel="Confirm & Save"
        tone="warning"
        onCancel={() => setPendingLoanConfirm(null)}
        onConfirm={() => {
          const rateToSave = pendingLoanConfirm?.ratePpm;
          setPendingLoanConfirm(null);
          if (rateToSave !== undefined) commitLoan(rateToSave);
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
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  backIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepLabel: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  progressTrack: {
    height: 3,
    marginHorizontal: Spacing.lg,
    borderRadius: Radius.pill,
    overflow: 'hidden',
    marginBottom: Spacing.sm,
  },
  progressFill: {
    height: 3,
    borderRadius: Radius.pill,
  },
  scrollContent: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xxl,
    gap: Spacing.lg,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
    marginTop: -10,
  },

  // Direction segmented selector
  directionTrack: {
    flexDirection: 'row',
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  directionOption: {
    flex: 1,
    minHeight: 44,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  directionText: {
    fontSize: 14,
  },

  // Hero Amount
  amountSection: {
    gap: 6,
    marginTop: 4,
  },
  fieldEyebrow: {
    fontSize: 12,
    fontWeight: '600',
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    paddingBottom: 10,
    gap: 10,
  },
  rupeeSign: {
    fontSize: 26,
    fontWeight: '500',
  },
  amountInput: {
    flex: 1,
    fontSize: 38,
    fontWeight: '800',
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
    paddingVertical: 0,
  },

  // Person & Date cards
  selectorCard: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  selectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 15,
    gap: Spacing.md,
  },
  selectorText: {
    flex: 1,
    gap: 3,
  },
  selectorLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  selectorValue: {
    fontSize: 16,
    fontWeight: '700',
  },
  changeBtn: {
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  changeText: {
    fontSize: 14,
    fontWeight: '700',
  },
  pickerDrawer: {
    borderTopWidth: 1,
    paddingVertical: 4,
  },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 12,
  },
  pickerItemText: {
    fontSize: 15,
    fontWeight: '600',
  },
  dateDrawer: {
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
  },
  inlineDateInput: {
    flex: 1,
    minHeight: 42,
    borderRadius: Radius.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  todayChip: {
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Step 2
  sectionLabel: {
    fontSize: 14,
    fontWeight: '700',
    marginBottom: -6,
  },
  rateRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    alignItems: 'center',
  },
  rateInputBox: {
    flex: 1.45,
    minHeight: 50,
    borderRadius: Radius.lg,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  rateInput: {
    flex: 1,
    fontSize: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  percentSign: {
    fontSize: 16,
    fontWeight: '600',
  },
  periodTrack: {
    flex: 1,
    minHeight: 50,
    borderRadius: Radius.lg,
    borderWidth: 1,
    flexDirection: 'row',
    padding: 4,
    gap: 4,
  },
  periodOption: {
    flex: 1,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodText: {
    fontSize: 13,
  },
  gridRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: -6,
  },
  pillChoice: {
    flex: 1,
    minHeight: 46,
    borderRadius: Radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  pillChoiceText: {
    fontSize: 13,
  },

  // Payment mode pills
  paymentModeRow: {
    flexDirection: 'row',
    gap: 7,
  },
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
  modePillGlow: {
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 3,
  },
  modePillText: {
    fontSize: 12,
  },

  // UTR / Notes
  utrBox: {
    minHeight: 50,
    borderRadius: Radius.lg,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 10,
  },
  utrInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 10,
  },

  // Footers
  footer: {
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.md,
  },
  nextBtn: {
    minHeight: 54,
    borderRadius: Radius.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextBtnText: {
    fontSize: 15,
    fontWeight: '800',
  },
  footerRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.md,
  },
  backFooterBtn: {
    minHeight: 54,
    paddingHorizontal: 22,
    borderRadius: Radius.xl,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backFooterText: {
    fontSize: 15,
    fontWeight: '700',
  },
  saveBtn: {
    flex: 1,
    minHeight: 54,
    borderRadius: Radius.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
});
