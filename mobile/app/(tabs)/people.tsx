import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  Button,
  CloudStatusBanner,
  EmptyState,
  GhostPillNotice,
  usePalette,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import type { PersonRecord } from '@/src/db/types';
import { getInitials } from '@/src/domain/format';
import { formatINR } from '@/src/domain/money';
import { useLedger } from '@/src/state/LedgerContext';

export default function PeopleScreen() {
  const router = useRouter();
  const palette = usePalette();
  const { people, lentSummaries, borrowedSummaries } = useLedger();
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return people;
    return people.filter((p) => p.name.toLowerCase().includes(q));
  }, [people, search]);

  const totalsByPerson = useMemo(() => {
    const map = new Map<
      string,
      { lentTotal: bigint; borrowedTotal: bigint; loanCount: number }
    >();
    for (const s of lentSummaries) {
      const prev = map.get(s.person.id) ?? {
        lentTotal: 0n,
        borrowedTotal: 0n,
        loanCount: 0,
      };
      prev.lentTotal += s.position.totalOutstandingPaise;
      prev.loanCount += 1;
      map.set(s.person.id, prev);
    }
    for (const s of borrowedSummaries) {
      const prev = map.get(s.person.id) ?? {
        lentTotal: 0n,
        borrowedTotal: 0n,
        loanCount: 0,
      };
      prev.borrowedTotal += s.position.totalOutstandingPaise;
      prev.loanCount += 1;
      map.set(s.person.id, prev);
    }
    return map;
  }, [lentSummaries, borrowedSummaries]);

  const renderPerson = ({ item: person, index }: { item: PersonRecord; index: number }) => {
    const stats = totalsByPerson.get(person.id) ?? {
      lentTotal: 0n,
      borrowedTotal: 0n,
      loanCount: 0,
    };
    const isFirst = index === 0;
    const isLast = index === filtered.length - 1;

    return (
      <Pressable
        onPress={() => router.push(`/person/${person.id}`)}
        style={({ pressed }) => [
          styles.personRow,
          {
            backgroundColor: pressed ? palette.surfaceSubtle : palette.card,
            borderColor: palette.border,
            borderTopWidth: isFirst ? 1 : 0,
            borderBottomWidth: isLast ? 1 : 0,
            borderTopLeftRadius: isFirst ? Radius.xl : 0,
            borderTopRightRadius: isFirst ? Radius.xl : 0,
            borderBottomLeftRadius: isLast ? Radius.xl : 0,
            borderBottomRightRadius: isLast ? Radius.xl : 0,
          },
          !isFirst && { borderTopWidth: 1, borderTopColor: palette.border },
        ]}>
        <View style={styles.personTop}>
          <View style={[styles.avatar, { backgroundColor: palette.tintSoft }]}>
            <Text style={[styles.avatarText, { color: palette.tint }]}>
              {getInitials(person.name)}
            </Text>
          </View>

          <View style={styles.info}>
            <Text numberOfLines={1} style={[styles.name, { color: palette.text }]}>
              {person.name}
            </Text>
            <Text style={[styles.meta, { color: palette.textMuted }]}>
              {person.phone ? `${person.phone} · ` : ''}
              {stats.loanCount} {stats.loanCount === 1 ? 'loan' : 'loans'}
            </Text>
          </View>

          <Text style={[styles.chevron, { color: palette.textMuted }]}>›</Text>
        </View>

        <View style={styles.balanceGrid}>
          <View
            style={[
              styles.balanceTile,
              {
                backgroundColor:
                  stats.lentTotal > 0n ? palette.lentBg : palette.surfaceSubtle,
                borderColor: stats.lentTotal > 0n ? palette.lent : palette.border,
              },
            ]}>
            <Text style={[styles.balanceLabel, { color: palette.textMuted }]}>
              Owes Me
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[
                styles.balanceValue,
                { color: stats.lentTotal > 0n ? palette.lent : palette.textMuted },
              ]}>
              {formatINR(stats.lentTotal)}
            </Text>
          </View>

          <View
            style={[
              styles.balanceTile,
              {
                backgroundColor:
                  stats.borrowedTotal > 0n ? palette.borrowedBg : palette.surfaceSubtle,
                borderColor:
                  stats.borrowedTotal > 0n ? palette.borrowed : palette.border,
              },
            ]}>
            <Text style={[styles.balanceLabel, { color: palette.textMuted }]}>
              I Owe
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[
                styles.balanceValue,
                {
                  color:
                    stats.borrowedTotal > 0n ? palette.borrowed : palette.textMuted,
                },
              ]}>
              {formatINR(stats.borrowedTotal)}
            </Text>
          </View>
        </View>
      </Pressable>
    );
  };

  const listHeader = (
    <View style={styles.headerBlock}>
      <CloudStatusBanner />
      <View style={styles.topRow}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search people..."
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
        <Button
          label="+ Add"
          onPress={() => router.push('/add-person')}
          style={styles.addBtn}
        />
      </View>
    </View>
  );

  const listEmpty =
    people.length === 0 ? (
      <EmptyState
        glyph="☺"
        title="No people added yet"
        description="A person can be a borrower, a lender, or both. Separate obligations always stay crystal clear."
        actionLabel="+ Add Person"
        onAction={() => router.push('/add-person')}
      />
    ) : (
      <GhostPillNotice
        title="Person Not Found"
        subtitle={`No contact matches "${search.trim()}"`}
        actionLabel="+ Add Person"
        onAction={() => router.push('/add-person')}
      />
    );

  return (
    <FlatList
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      data={filtered}
      keyExtractor={(item) => item.id}
      renderItem={renderPerson}
      ListHeaderComponent={listHeader}
      ListEmptyComponent={listEmpty}
      initialNumToRender={15}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, paddingBottom: Spacing.xxxl },
  headerBlock: { gap: Spacing.md, marginBottom: Spacing.md },
  topRow: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'center' },
  search: {
    flex: 1,
    minHeight: 48,
    borderWidth: 1,
    borderRadius: Radius.md,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  addBtn: { paddingHorizontal: 16 },
  personRow: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: 14,
    gap: Spacing.sm + 2,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
  personTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 16, fontWeight: '800' },
  info: { flex: 1, gap: 2 },
  name: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 12 },
  balanceGrid: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  balanceTile: {
    flex: 1,
    borderWidth: 1,
    borderRadius: Radius.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 2,
  },
  balanceLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  balanceValue: {
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  chevron: { fontSize: 22, fontWeight: '400' },
});
