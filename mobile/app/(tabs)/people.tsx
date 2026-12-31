import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  Button,
  Card,
  CloudStatusBanner,
  EmptyState,
  GhostPillNotice,
  usePalette,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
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

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}>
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

      {filtered.length === 0 ? (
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
        )
      ) : (
        <Card padded={false}>
          {filtered.map((person, idx) => {
            const lentLoans = lentSummaries.filter((s) => s.person.id === person.id);
            const borrowedLoans = borrowedSummaries.filter((s) => s.person.id === person.id);
            const lentTotal = lentLoans.reduce(
              (acc, s) => acc + s.position.totalOutstandingPaise,
              0n
            );
            const borrowedTotal = borrowedLoans.reduce(
              (acc, s) => acc + s.position.totalOutstandingPaise,
              0n
            );

            return (
              <Pressable
                key={person.id}
                onPress={() => router.push(`/person/${person.id}`)}
                style={({ pressed }) => [
                  styles.personRow,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
                  pressed && { backgroundColor: palette.surfaceSubtle },
                ]}>
                <View style={styles.personTop}>
                  <View style={[styles.avatar, { backgroundColor: palette.tintSoft }]}>
                    <Text style={[styles.avatarText, { color: palette.tint }]}>
                      {person.name.charAt(0).toUpperCase()}
                    </Text>
                  </View>

                  <View style={styles.info}>
                    <Text numberOfLines={1} style={[styles.name, { color: palette.text }]}>
                      {person.name}
                    </Text>
                    <Text style={[styles.meta, { color: palette.textMuted }]}>
                      {person.phone ? `${person.phone} · ` : ''}
                      {lentLoans.length + borrowedLoans.length}{' '}
                      {lentLoans.length + borrowedLoans.length === 1 ? 'loan' : 'loans'}
                    </Text>
                  </View>

                  <Text style={[styles.chevron, { color: palette.textMuted }]}>›</Text>
                </View>

                <View style={styles.balanceGrid}>
                  <View
                    style={[
                      styles.balanceTile,
                      {
                        backgroundColor: lentTotal > 0n ? palette.lentBg : palette.surfaceSubtle,
                        borderColor: lentTotal > 0n ? palette.lent : palette.border,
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
                        { color: lentTotal > 0n ? palette.lent : palette.textMuted },
                      ]}>
                      {formatINR(lentTotal)}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.balanceTile,
                      {
                        backgroundColor:
                          borrowedTotal > 0n ? palette.borrowedBg : palette.surfaceSubtle,
                        borderColor: borrowedTotal > 0n ? palette.borrowed : palette.border,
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
                        { color: borrowedTotal > 0n ? palette.borrowed : palette.textMuted },
                      ]}>
                      {formatINR(borrowedTotal)}
                    </Text>
                  </View>
                </View>
              </Pressable>
            );
          })}
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: Spacing.xxxl },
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
