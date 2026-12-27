import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Card, usePalette } from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';

export default function QuickAddModal() {
  const router = useRouter();
  const palette = usePalette();

  const actions = [
    {
      href: '/add-loan?direction=LENT' as const,
      glyph: '↗',
      fg: palette.lent,
      bg: palette.lentBg,
      title: 'Record Lent Loan',
      subtitle: 'Create a receivable and disburse principal',
    },
    {
      href: '/add-loan?direction=BORROWED' as const,
      glyph: '↙',
      fg: palette.borrowed,
      bg: palette.borrowedBg,
      title: 'Record Borrowed Loan',
      subtitle: 'Create a payable and log principal received',
    },
    {
      href: '/add-person' as const,
      glyph: '+',
      fg: palette.info,
      bg: palette.infoBg,
      title: 'Add Person',
      subtitle: 'Add a borrower, lender, or both',
    },
    {
      href: '/voice-draft' as const,
      glyph: '◉',
      fg: palette.textSecondary,
      bg: palette.surfaceSubtle,
      title: 'Voice Entry (Draft Check)',
      subtitle: 'English & Hinglish parser → mandatory confirmation',
    },
  ];

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}>
      <Text style={[styles.heading, { color: palette.text }]}>Quick Add</Text>
      <Text style={[styles.subtitle, { color: palette.textMuted }]}>
        Every entry is stored offline instantly and backed by an immutable audit trail.
      </Text>

      <Card padded={false}>
        {actions.map((action, idx) => (
          <Pressable
            key={action.title}
            onPress={() => router.push(action.href)}
            style={({ pressed }) => [
              styles.row,
              idx > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
              pressed && { backgroundColor: palette.surfaceSubtle },
            ]}>
            <View style={[styles.iconCircle, { backgroundColor: action.bg }]}>
              <Text style={[styles.glyph, { color: action.fg }]}>{action.glyph}</Text>
            </View>
            <View style={styles.info}>
              <Text style={[styles.title, { color: palette.text }]}>{action.title}</Text>
              <Text style={[styles.sub, { color: palette.textMuted }]}>
                {action.subtitle}
              </Text>
            </View>
            <Text style={[styles.chevron, { color: palette.textMuted }]}>›</Text>
          </Pressable>
        ))}
      </Card>

      <StatusBar style={Platform.OS === 'ios' ? 'light' : 'auto'} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md },
  heading: { fontSize: 24, fontWeight: '800', letterSpacing: -0.4 },
  subtitle: { fontSize: 13, lineHeight: 19, marginBottom: Spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glyph: { fontSize: 19, fontWeight: '700' },
  info: { flex: 1, gap: 2 },
  title: { fontSize: 15, fontWeight: '700' },
  sub: { fontSize: 12, lineHeight: 17 },
  chevron: { fontSize: 22 },
});
