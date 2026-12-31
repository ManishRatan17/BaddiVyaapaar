import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  Card,
  CloudStatusBanner,
  MonthPickerModal,
  SearchZeroMatchCard,
  SegmentedControl,
  TransactionRow,
  usePalette,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { filterHistory, type HistoryEntry } from '@/src/db/history';
import { formatMonthLabel, formatPrettyDate } from '@/src/domain/format';
import { formatINR } from '@/src/domain/money';
import type { PaymentMethod } from '@/src/domain/types';
import { useLedger } from '@/src/state/LedgerContext';

type TxFilter = 'ALL' | 'LENT' | 'BORROWED' | 'REVERSED';
type TxSection = 'ALL' | 'PRINCIPAL' | 'INTEREST';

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

  const renderItem = ({ item: entry, index }: { item: HistoryEntry; index: number }) => {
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
    const isFirst = index === 0;
    const isLast = index === displayedEntries.length - 1;

    return (
      <View
        style={[
          styles.rowShell,
          {
            backgroundColor: palette.card,
            borderColor: palette.border,
            borderTopWidth: isFirst ? 1 : 0,
            borderBottomWidth: isLast ? 1 : 0,
            borderTopLeftRadius: isFirst ? Radius.xl : 0,
            borderTopRightRadius: isFirst ? Radius.xl : 0,
            borderBottomLeftRadius: isLast ? Radius.xl : 0,
            borderBottomRightRadius: isLast ? Radius.xl : 0,
          },
        ]}>
        <TransactionRow
          iconGlyph={iconGlyph}
          iconBg={iconBg}
          iconFg={iconFg}
          title={entry.personName}
          subtitle={`${formatPrettyDate(entry.effectiveDate)}${
            entry.paymentMethod ? ` · ${entry.paymentMethod}` : ''
          }${timeLabel ? ` · ${timeLabel}` : ''}`}
          amountText={formatINR(primaryAmount)}
          amountColor={categoryLabel === 'Payment' ? palette.text : iconFg}
          pillLabel={categoryLabel}
          interestPaise={section === 'ALL' ? entry.interestPaise : undefined}
          principalPaise={section === 'ALL' ? entry.principalPaise : undefined}
          strikethrough={entry.isReversed}
          showTopBorder={!isFirst}
          disabled={!entry.loanId}
          onPress={() => entry.loanId && router.push(`/loan/${entry.loanId}`)}
        />
      </View>
    );
  };

  const listHeader = (
    <View style={styles.headerBlock}>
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
              borderColor: selectedMonth !== 'ALL' ? palette.tint : palette.border,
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

      <View style={styles.methodRow}>
        {(['ALL', 'CASH', 'BANK', 'UPI', 'CHEQUE'] as const).map((mode) => (
          <Pressable
            key={mode}
            accessibilityRole="button"
            accessibilityState={{ selected: method === mode }}
            onPress={() => setMethod(mode)}
            style={[
              styles.methodPill,
              {
                backgroundColor: method === mode ? palette.tint : palette.surfaceSubtle,
              },
            ]}>
            <Text
              style={{
                color: method === mode ? '#FFFFFF' : palette.text,
                fontWeight: '600',
              }}>
              {({ ALL: 'All', CASH: 'Cash', BANK: 'Bank', UPI: 'UPI', CHEQUE: 'Cheque' })[mode]}
            </Text>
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
                      interestTotals.netPaise >= 0n ? palette.lent : palette.danger,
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
        {section !== 'ALL'
          ? ` · ${section === 'PRINCIPAL' ? 'Principal' : 'Interest'} only`
          : ''}
      </Text>
    </View>
  );

  const listEmpty = (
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
  );

  return (
    <View style={[styles.screen, { backgroundColor: palette.background }]}>
      <FlatList
        data={displayedEntries}
        keyExtractor={(item) => item.eventId}
        renderItem={renderItem}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        initialNumToRender={15}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      />

      <MonthPickerModal
        visible={monthPickerOpen}
        title="Filter by Month"
        options={monthOptions}
        selectedMonth={selectedMonth}
        onSelect={setSelectedMonth}
        onClose={() => setMonthPickerOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, paddingBottom: Spacing.xxxl },
  headerBlock: { gap: Spacing.md, marginBottom: Spacing.md },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: Radius.md,
    paddingHorizontal: 14,
    fontSize: 15,
  },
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
  methodRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  methodPill: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 20 },
  count: { fontSize: 12, fontWeight: '600' },
  totalsCard: { padding: Spacing.lg, gap: Spacing.sm },
  totalsTitle: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6 },
  totalsRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  totalCol: { flex: 1, gap: 2 },
  totalLabel: { fontSize: 11, fontWeight: '600' },
  totalValue: { fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] },
  totalsDivider: { width: 1, height: 30 },
  rowShell: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
});
