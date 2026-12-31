import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  Badge,
  Card,
  CloudStatusBanner,
  SearchZeroMatchCard,
  SegmentedControl,
  usePalette,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import {filterHistory} from '@/src/db/history';
import type { PaymentMethod } from '@/src/domain/types';
import { useLedger } from '@/src/state/LedgerContext';

type TxFilter = 'ALL' | 'LENT' | 'BORROWED' | 'REVERSED';
type TxSection = 'ALL' | 'PRINCIPAL' | 'INTEREST';

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function formatMonthLabel(monthKey: string): string {
  if (monthKey === 'ALL') return 'All Time';
  const [y, m] = monthKey.split('-');
  const idx = Number(m) - 1;
  if (Number.isNaN(idx) || idx < 0 || idx > 11) return monthKey;
  return `${MONTH_NAMES[idx]} ${y}`;
}

function formatRecordedTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function TransactionsScreen() {
  const router = useRouter();
  const palette = usePalette();
  const { history } = useLedger();

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<TxFilter>('ALL');
  const [section, setSection] = useState<TxSection>('ALL');
  const [method, setMethod] = useState<PaymentMethod | 'ALL'>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);

  const monthOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of history) {
      if (item.effectiveDate && item.effectiveDate.length >= 7) {
        set.add(item.effectiveDate.slice(0, 7));
      }
    }
    return ['ALL', ...Array.from(set).sort((a, b) => b.localeCompare(a))];
  }, [history]);

  const entries = useMemo(() => {
    const filtered = filterHistory(history, method, filter, search);
    if (selectedMonth === 'ALL') return filtered;
    return filtered.filter((item) => item.effectiveDate.startsWith(selectedMonth));
  }, [history, method, filter, search, selectedMonth]);

  const displayedEntries = useMemo(() => {
    if (section === 'PRINCIPAL') return entries.filter((e) => e.principalPaise > 0n);
    if (section === 'INTEREST') return entries.filter((e) => e.interestPaise > 0n);
    return entries;
  }, [entries, section]);

  const interestTotals = useMemo(() => {
    let receivedPaise = 0n;
    let paidPaise = 0n;
    for (const entry of entries) {
      if (entry.isReversed || entry.type !== 'REPAYMENT') continue;
      if (entry.direction === 'LENT') {
        receivedPaise += entry.interestPaise;
      } else {
        paidPaise += entry.interestPaise;
      }
    }
    return {
      receivedPaise,
      paidPaise,
      netPaise: receivedPaise - paidPaise,
    };
  }, [entries]);

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}>
      <CloudStatusBanner />
      <View style={styles.searchRow}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search person, UTR, UPI/Cash..."
          placeholderTextColor={palette.textMuted}
          style={[
            styles.search,
            {
              flex: 1,
              backgroundColor: palette.card,
              borderColor: palette.border,
              color: palette.text,
            },
          ]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose month filter"
          onPress={() => setMonthPickerOpen(true)}
          style={({ pressed }) => [
            styles.monthPill,
            {
              backgroundColor:
                selectedMonth !== 'ALL' ? palette.tintSoft : palette.surface,
              borderColor:
                selectedMonth !== 'ALL' ? palette.tint : palette.border,
              opacity: pressed ? 0.8 : 1,
            },
          ]}>
          <Text
            numberOfLines={1}
            style={[
              styles.monthPillText,
              { color: selectedMonth !== 'ALL' ? palette.tint : palette.text },
            ]}>
            {formatMonthLabel(selectedMonth)}
          </Text>
          <Text style={{ color: palette.textSecondary, fontSize: 12 }}>⌄</Text>
        </Pressable>
      </View>

      <View style={{flexDirection:'row',flexWrap:'wrap',gap:6}}>
        {(['ALL','CASH','BANK','UPI','CHEQUE'] as const).map(mode=>(
          <Pressable key={mode} accessibilityRole="button" accessibilityState={{selected:method===mode}}
            onPress={()=>setMethod(mode)}
            style={{backgroundColor:method===mode?palette.tint:palette.surfaceSubtle,paddingHorizontal:12,paddingVertical:12,borderRadius:20}}>
            <Text style={{color:method===mode?'white':palette.text,fontWeight:'600'}}>{({ALL:'All',CASH:'Cash',BANK:'Bank',UPI:'UPI',CHEQUE:'Cheque'})[mode]}</Text>
          </Pressable>
        ))}
      </View>
      <SegmentedControl
        options={[
          { value: 'ALL', label: 'All' },
          { value: 'LENT', label: 'Lent' },
          { value: 'BORROWED', label: 'Borrowed' },
          { value: 'REVERSED', label: 'Reversed' },
        ]}
        value={filter}
        onChange={setFilter}
      />

      {entries.length > 0 ? (
        <Card style={styles.totalsCard}>
          <Text style={[styles.totalsTitle, { color: palette.textMuted }]}>
            INTEREST TOTALS
            {selectedMonth !== 'ALL' ? ` · ${formatMonthLabel(selectedMonth).toUpperCase()}` : ''} (
            {entries.length} {entries.length === 1 ? 'ENTRY' : 'ENTRIES'})
          </Text>
          <View style={styles.totalsRow}>
            <View style={styles.totalCol}>
              <Text style={[styles.totalLabel, { color: palette.textMuted }]}>
                Interest Received
              </Text>
              <Text style={[styles.totalValue, { color: palette.lent }]}>
                {formatINR(interestTotals.receivedPaise)}
              </Text>
            </View>
            <View style={[styles.totalsDivider, { backgroundColor: palette.border }]} />
            <View style={styles.totalCol}>
              <Text style={[styles.totalLabel, { color: palette.textMuted }]}>
                Interest Paid
              </Text>
              <Text style={[styles.totalValue, { color: palette.borrowed }]}>
                {formatINR(interestTotals.paidPaise)}
              </Text>
            </View>
            <View style={[styles.totalsDivider, { backgroundColor: palette.border }]} />
            <View style={styles.totalCol}>
              <Text style={[styles.totalLabel, { color: palette.textMuted }]}>
                Net Interest
              </Text>
              <Text
                style={[
                  styles.totalValue,
                  {
                    color:
                      interestTotals.netPaise >= 0n
                        ? palette.lent
                        : palette.danger,
                  },
                ]}>
                {interestTotals.netPaise >= 0n ? '+' : ''}
                {formatINR(interestTotals.netPaise)}
              </Text>
            </View>
          </View>
        </Card>
      ) : null}

      <SegmentedControl
        options={[
          { value: 'ALL', label: 'All Payments' },
          { value: 'PRINCIPAL', label: 'Principal' },
          { value: 'INTEREST', label: 'Interest' },
        ]}
        value={section}
        onChange={setSection}
      />

      <Text style={[styles.count, { color: palette.textMuted }]}>
        {displayedEntries.length}{' '}
        {displayedEntries.length === 1 ? 'transaction' : 'transactions'}
        {section !== 'ALL' ? ` · ${section === 'PRINCIPAL' ? 'Principal' : 'Interest'} only` : ''}
      </Text>

      {displayedEntries.length === 0 ? (
        <SearchZeroMatchCard
          filterLabel={
            [
              selectedMonth !== 'ALL' ? formatMonthLabel(selectedMonth) : null,
              section !== 'ALL' ? section : null,
              method !== 'ALL' ? method : null,
              filter !== 'ALL' ? filter : null,
              search.trim() || null,
            ]
              .filter(Boolean)
              .join(' + ') || 'All Transactions'
          }
          onClear={() => {
            setSearch('');
            setFilter('ALL');
            setSection('ALL');
            setMethod('ALL');
            setSelectedMonth('ALL');
          }}
        />
      ) : (
        <Card padded={false}>
          {displayedEntries.map((entry, idx) => {
            const isLent = entry.direction === 'LENT';
            const timeLabel = formatRecordedTime(entry.recordedAtUtc);
            const primaryAmount =
              section === 'PRINCIPAL'
                ? entry.principalPaise
                : section === 'INTEREST'
                  ? entry.interestPaise
                  : entry.totalAmountPaise;
            const hasPrincipal = entry.principalPaise > 0n;
            const hasInterest = entry.interestPaise > 0n;
            const categoryLabel =
              entry.isReversed || entry.type === 'REVERSAL'
                ? 'Reversed'
                : section === 'PRINCIPAL'
                  ? 'Principal'
                  : section === 'INTEREST'
                    ? 'Interest'
                    : hasPrincipal && hasInterest
                      ? 'Payment'
                      : hasInterest
                        ? 'Interest'
                        : 'Principal';
            const iconBg =
              entry.isReversed || entry.type === 'REVERSAL'
                ? palette.dangerBg
                : categoryLabel === 'Interest'
                  ? palette.borrowedBg
                  : isLent
                    ? palette.lentBg
                    : palette.borrowedBg;
            const iconFg =
              entry.isReversed || entry.type === 'REVERSAL'
                ? palette.danger
                : categoryLabel === 'Interest'
                  ? palette.borrowed
                  : isLent
                    ? palette.lent
                    : palette.borrowed;
            const iconGlyph =
              entry.isReversed || entry.type === 'REVERSAL'
                ? '↩'
                : categoryLabel === 'Interest'
                  ? '◷'
                  : entry.type === 'DISBURSEMENT'
                    ? isLent
                      ? '↑'
                      : '↓'
                    : isLent
                      ? '↓'
                      : '↑';
            const formattedDate = (() => {
              const [y, m, d] = entry.effectiveDate.split('-');
              const idxM = Number(m) - 1;
              if (!y || Number.isNaN(idxM) || idxM < 0 || idxM > 11) {
                return entry.effectiveDate;
              }
              return `${d} ${MONTH_NAMES[idxM]} ${y}`;
            })();

            return (
              <Pressable
                key={entry.eventId}
                disabled={!entry.loanId}
                onPress={() => entry.loanId && router.push(`/loan/${entry.loanId}`)}
                style={({ pressed }) => [
                  styles.txRow,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
                  pressed && { backgroundColor: palette.surfaceSubtle },
                ]}>
                <View style={[styles.txIconCircle, { backgroundColor: iconBg }]}>
                  <Text style={[styles.txIconText, { color: iconFg }]}>{iconGlyph}</Text>
                </View>

                <View style={styles.txMiddle}>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.txTitle,
                      {
                        color: entry.isReversed ? palette.textMuted : palette.text,
                        textDecorationLine: entry.isReversed ? 'line-through' : 'none',
                      },
                    ]}>
                    {entry.personName}
                  </Text>
                  <Text numberOfLines={1} style={[styles.txSub, { color: palette.textMuted }]}>
                    {formattedDate}
                    {entry.paymentMethod ? ` · ${entry.paymentMethod}` : ''}
                    {timeLabel ? ` · ${timeLabel}` : ''}
                  </Text>
                  {section === 'ALL' && hasPrincipal && hasInterest && !entry.isReversed ? (
                    <Text style={styles.txBreakdownLine}>
                      <Text style={{ color: palette.borrowed, fontWeight: '700' }}>
                        Interest {formatINR(entry.interestPaise)}
                      </Text>
                      <Text style={{ color: palette.textMuted }}> · </Text>
                      <Text style={{ color: palette.lent, fontWeight: '700' }}>
                        Principal {formatINR(entry.principalPaise)}
                      </Text>
                    </Text>
                  ) : null}
                </View>

                <View style={styles.txRight}>
                  <Text
                    style={[
                      styles.txAmount,
                      {
                        color: entry.isReversed
                          ? palette.textMuted
                          : categoryLabel === 'Payment'
                            ? palette.text
                            : iconFg,
                        textDecorationLine: entry.isReversed ? 'line-through' : 'none',
                      },
                    ]}>
                    {formatINR(primaryAmount)}
                  </Text>
                  <View style={[styles.txPill, { backgroundColor: iconBg }]}>
                    <Text style={[styles.txPillText, { color: iconFg }]}>
                      {categoryLabel}
                    </Text>
                  </View>
                </View>
              </Pressable>
            );
          })}
        </Card>
      )}

      <Modal
        visible={monthPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMonthPickerOpen(false)}>
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setMonthPickerOpen(false)}>
          <View
            style={[
              styles.modalSheet,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>
              Filter by Month
            </Text>
            <ScrollView style={{ maxHeight: 340 }} showsVerticalScrollIndicator={false}>
              {monthOptions.map((m) => {
                const active = m === selectedMonth;
                return (
                  <Pressable
                    key={m}
                    onPress={() => {
                      setSelectedMonth(m);
                      setMonthPickerOpen(false);
                    }}
                    style={[
                      styles.monthOption,
                      active && { backgroundColor: palette.tintSoft },
                    ]}>
                    <Text
                      style={[
                        styles.monthOptionText,
                        { color: active ? palette.tint : palette.text },
                      ]}>
                      {formatMonthLabel(m)}
                    </Text>
                    {active ? (
                      <Text style={{ color: palette.tint, fontWeight: '800' }}>✓</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: Spacing.xxxl },
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: Radius.md,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  count: { fontSize: 12, fontWeight: '600' },
  row: { padding: Spacing.lg, gap: 6 },
  topLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  person: { fontSize: 15, fontWeight: '700', flex: 1 },
  amount: { fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  dateText: { fontSize: 11, fontWeight: '600', marginLeft: 'auto' },
  splitText: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  meta: { fontSize: 11, lineHeight: 16 },
  totalsCard: { padding: Spacing.lg, gap: Spacing.sm },
  totalsTitle: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6 },
  totalsRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  totalCol: { flex: 1, gap: 2 },
  totalLabel: { fontSize: 11, fontWeight: '600' },
  totalValue: { fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] },
  totalsDivider: { width: 1, height: 30 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  monthPill: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: Radius.md,
    paddingHorizontal: 12,
  },
  monthPillText: { fontSize: 13, fontWeight: '700' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 21, 23, 0.36)',
    justifyContent: 'center',
    padding: Spacing.xl,
  },
  modalSheet: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', marginBottom: 4 },
  monthOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: Radius.md,
  },
  monthOptionText: { fontSize: 15, fontWeight: '600' },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 14,
    gap: 12,
  },
  txIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txIconText: {
    fontSize: 16,
    fontWeight: '800',
  },
  txMiddle: {
    flex: 1,
    gap: 2,
  },
  txTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  txSub: {
    fontSize: 12,
    fontWeight: '500',
  },
  txBreakdownLine: {
    fontSize: 11.5,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  txRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  txAmount: {
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  txPill: {
    borderRadius: Radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 2,
  },
  txPillText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
});
