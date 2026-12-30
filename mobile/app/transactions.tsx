import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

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

  const [method,setMethod]=useState<PaymentMethod|'ALL'>('ALL');
  const entries=useMemo(()=>filterHistory(history,method,filter,search),[history,method,filter,search]);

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
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search person, UTR, UPI/Cash, date..."
        placeholderTextColor={palette.textMuted}
        style={[
          styles.search,
          {
            backgroundColor: palette.card,
            borderColor: palette.border,
            color: palette.text,
          },
        ]}
      />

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

      <Text style={[styles.count, { color: palette.textMuted }]}>
        {entries.length} {entries.length === 1 ? 'transaction' : 'transactions'}
      </Text>

      {entries.length === 0 ? (
        <SearchZeroMatchCard
          filterLabel={
            [method!=='ALL'?method:null,filter !== 'ALL' ? filter : null, search.trim() || null]
              .filter(Boolean)
              .join(' + ') || 'All Transactions'
          }
          onClear={() => {
            setSearch('');
            setFilter('ALL');
            setMethod('ALL');
          }}
        />
      ) : (
        <Card padded={false}>
          {entries.map((entry, idx) => {
            const isLent = entry.direction === 'LENT';
            const timeLabel = formatRecordedTime(entry.recordedAtUtc);
            const tone =
              entry.isReversed || entry.type === 'REVERSAL'
                ? 'danger'
                : isLent
                  ? 'lent'
                  : 'borrowed';

            return (
              <Pressable
                key={entry.eventId}
                disabled={!entry.loanId}
                onPress={() => entry.loanId && router.push(`/loan/${entry.loanId}`)}
                style={({ pressed }) => [
                  styles.row,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
                  pressed && { backgroundColor: palette.surfaceSubtle },
                ]}>
                <View style={styles.topLine}>
                  <Text numberOfLines={1} style={[styles.person, { color: palette.text }]}>
                    {entry.personName}
                  </Text>
                  <Text
                    style={[
                      styles.amount,
                      {
                        color: entry.isReversed ? palette.textMuted : palette.text,
                        textDecorationLine: entry.isReversed ? 'line-through' : 'none',
                      },
                    ]}>
                    {formatINR(entry.totalAmountPaise)}
                  </Text>
                </View>

                <View style={styles.badgeRow}>
                  <Badge
                    label={`${entry.isReversed ? 'Reversed' : entry.type.replace('_', ' ')}`}
                    tone={tone}
                  />
                  {entry.paymentMethod ? (
                    <Badge label={entry.paymentMethod} tone="neutral" />
                  ) : null}
                  <Text style={[styles.dateText, { color: palette.textMuted }]}>
                    {entry.effectiveDate}
                    {timeLabel ? ` · ${timeLabel}` : ''}
                  </Text>
                </View>

                <Text style={[styles.splitText, { color: palette.textSecondary }]}>
                  Principal {formatINR(entry.principalPaise)} · Interest{' '}
                  {formatINR(entry.interestPaise)}
                  {entry.feePaise > 0n ? ` · Fees ${formatINR(entry.feePaise)}` : ''}
                </Text>

                {entry.referenceNo || entry.note ? (
                  <Text style={[styles.meta, { color: palette.textMuted }]}>
                    {[entry.referenceNo, entry.note].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </Card>
      )}

      {entries.length > 0 ? (
        <Card style={styles.totalsCard}>
          <Text style={[styles.totalsTitle, { color: palette.textMuted }]}>
            INTEREST TOTALS ({entries.length}{' '}
            {entries.length === 1 ? 'ENTRY' : 'ENTRIES'})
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
});
