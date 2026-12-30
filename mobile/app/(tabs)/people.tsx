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
                <View style={[styles.avatar, { backgroundColor: palette.tintSoft }]}>
                  <Text style={[styles.avatarText, { color: palette.tint }]}>
                    {person.name.charAt(0).toUpperCase()}
                  </Text>
                </View>

                <View style={styles.info}>
                  <Text style={[styles.name, { color: palette.text }]}>
                    {person.name}
                  </Text>
                  <Text style={[styles.meta, { color: palette.textMuted }]}>
                    {person.phone ? `${person.phone} · ` : ''}
                    {lentLoans.length + borrowedLoans.length} loan(s)
                  </Text>
                  <View style={styles.balanceRow}>
                    <Text style={[styles.balance, { color: palette.lent }]}>
                      Owes me {formatINR(lentTotal)}
                    </Text>
                    <Text style={[styles.balance, { color: palette.borrowed }]}>
                      I owe {formatINR(borrowedTotal)}
                    </Text>
                  </View>
                </View>

                <Text style={[styles.chevron, { color: palette.textMuted }]}>›</Text>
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
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 14,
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
  balanceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 3 },
  balance: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  chevron: { fontSize: 22, fontWeight: '400' },
});
