import { StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';

export default function BorrowedLoansScreen() {
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];

  return (
    <View style={[styles.container, { backgroundColor: palette.background }]}>
      <View
        style={[
          styles.emptyCard,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}>
        <Text
          style={[
            styles.badge,
            { color: palette.borrowed, backgroundColor: palette.borrowedBg },
          ]}>
          MONEY BORROWED
        </Text>
        <Text style={[styles.title, { color: palette.text }]}>No borrowed loans yet</Text>
        <Text style={[styles.body, { color: palette.textMuted }]}>
          Keep liabilities separate from receivables. Track principal owed, interest payable, and repayments made.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, justifyContent: 'center' },
  emptyCard: {
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
  },
  badge: {
    alignSelf: 'flex-start',
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    overflow: 'hidden',
  },
  title: { fontSize: 18, fontWeight: '800' },
  body: { fontSize: 14, lineHeight: 20 },
});
