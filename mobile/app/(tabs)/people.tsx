import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import { useLedger } from '@/src/state/LedgerContext';

export default function PeopleScreen() {
  const router = useRouter();
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];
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
      contentContainerStyle={styles.content}>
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
        <Pressable
          onPress={() => router.push('/add-person')}
          style={[styles.addBtn, { backgroundColor: palette.tint }]}>
          <Text style={styles.addBtnText}>+ New</Text>
        </Pressable>
      </View>

      {filtered.length === 0 ? (
        <View
          style={[
            styles.emptyCard,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}>
          <Text style={[styles.title, { color: palette.text }]}>
            {people.length === 0 ? 'No people added yet' : 'No matching contacts'}
          </Text>
          <Text style={[styles.body, { color: palette.textMuted }]}>
            A person can be a borrower, a lender, or both. Lent and borrowed obligations always stay separate.
          </Text>
          <Pressable
            onPress={() => router.push('/add-person')}
            style={[styles.cta, { backgroundColor: palette.tint }]}>
            <Text style={styles.ctaText}>+ Add Person</Text>
          </Pressable>
        </View>
      ) : (
        filtered.map((person) => {
          const lentLoans = lentSummaries.filter((s) => s.person.id === person.id);
          const borrowedLoans = borrowedSummaries.filter(
            (s) => s.person.id === person.id
          );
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
                styles.card,
                {
                  backgroundColor: palette.card,
                  borderColor: palette.border,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}>
              <View style={styles.cardHeader}>
                <Text style={[styles.name, { color: palette.text }]}>
                  {person.name}
                </Text>
                <Text style={[styles.meta, { color: palette.textMuted }]}>
                  {lentLoans.length + borrowedLoans.length} loan(s) →
                </Text>
              </View>
              {person.phone ? (
                <Text style={[styles.meta, { color: palette.textMuted }]}>
                  {person.phone}
                </Text>
              ) : null}
              <View style={styles.balances}>
                <Text style={[styles.metaBold, { color: palette.lent }]}>
                  Owes me: {formatINR(lentTotal)}
                </Text>
                <Text style={[styles.metaBold, { color: palette.borrowed }]}>
                  I owe: {formatINR(borrowedTotal)}
                </Text>
              </View>
            </Pressable>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 12 },
  topRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  search: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
  },
  addBtn: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
  },
  addBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  emptyCard: { padding: 20, borderRadius: 16, borderWidth: 1, gap: 10 },
  card: { padding: 16, borderRadius: 14, borderWidth: 1, gap: 6 },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  name: { fontSize: 16, fontWeight: '700' },
  meta: { fontSize: 12 },
  metaBold: { fontSize: 12, fontWeight: '700' },
  balances: { flexDirection: 'row', gap: 16, marginTop: 4 },
  title: { fontSize: 18, fontWeight: '800' },
  body: { fontSize: 14, lineHeight: 20 },
  cta: {
    marginTop: 6,
    alignSelf: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  ctaText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
});
