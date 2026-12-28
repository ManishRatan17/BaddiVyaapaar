import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Badge, Card, SectionHeader, usePalette } from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import { useLedger } from '@/src/state/LedgerContext';

export default function HomeDashboardScreen() {
  const router = useRouter();
  const palette = usePalette();
  const { ready, error, kpis, lentSummaries, borrowedSummaries } = useLedger();

  const recentLoans = [...lentSummaries, ...borrowedSummaries].slice(0, 5);
  const netPositionPaise = kpis.totalReceivablePaise - kpis.totalPayablePaise;

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}>
      {/* Subtle Date Caption */}
      <Text style={[styles.eyebrow, { color: palette.textMuted }]}>
        {ready ? `SUMMARY · AS OF ${kpis.asOfDate}` : 'LOADING LEDGER...'}
      </Text>

      {error ? (
        <Card
          elevated={false}
          style={{
            backgroundColor: palette.borrowedBg,
            borderColor: palette.borrowed,
            padding: Spacing.md,
          }}>
          <Text style={[styles.noticeText, { color: palette.borrowed }]}>{error}</Text>
        </Card>
      ) : null}

      {/* Hero Wallet Card */}
      <Card style={styles.heroCard}>
        <View style={styles.heroTop}>
          <Text style={[styles.heroLabel, { color: palette.textMuted }]}>
            Net Interest Cash Flow
          </Text>
          <Badge label="Cash Basis" tone="info" />
        </View>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[
            styles.heroAmount,
            {
              color:
                kpis.netInterestCashFlowPaise >= 0n
                  ? palette.text
                  : palette.danger,
            },
          ]}>
          {formatINR(kpis.netInterestCashFlowPaise)}
        </Text>
        <Text style={[styles.heroSub, { color: palette.textMuted }]}>
          Net outstanding position:{' '}
          <Text style={[styles.heroSubStrong, { color: palette.textSecondary }]}>
            {formatINR(netPositionPaise)}
          </Text>
        </Text>

        <View style={[styles.heroDivider, { backgroundColor: palette.border }]} />

        <View style={styles.heroStatsRow}>
          <View style={styles.heroStat}>
            <Text style={[styles.heroStatLabel, { color: palette.textMuted }]}>
              Interest Collected
            </Text>
            <Text style={[styles.heroStatValue, { color: palette.lent }]}>
              {formatINR(kpis.interestCollectedPaise)}
            </Text>
          </View>
          <View style={[styles.vertDivider, { backgroundColor: palette.border }]} />
          <View style={styles.heroStat}>
            <Text style={[styles.heroStatLabel, { color: palette.textMuted }]}>
              Interest Paid
            </Text>
            <Text style={[styles.heroStatValue, { color: palette.borrowed }]}>
              {formatINR(kpis.interestPaidPaise)}
            </Text>
          </View>
        </View>
      </Card>

      {/* Lent vs Borrowed Side-by-Side */}
      <View style={styles.gridRow}>
        <Pressable
          onPress={() => router.push('/(tabs)/lent')}
          style={({ pressed }) => [styles.gridItem, pressed && { opacity: 0.85 }]}>
          <Card style={styles.summaryCard}>
            <Badge label={`Lent · ${kpis.lentCount}`} tone="lent" />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.cardAmount, { color: palette.text }]}>
              {formatINR(kpis.totalReceivablePaise)}
            </Text>
            <Text style={[styles.cardMeta, { color: palette.textMuted }]}>
              Principal {formatINR(kpis.totalReceivablePrincipalPaise)}
            </Text>
            <Text style={[styles.cardMeta, { color: palette.lent }]}>
              Int. due {formatINR(kpis.totalReceivableInterestUnpaidPaise)}
            </Text>
          </Card>
        </Pressable>

        <Pressable
          onPress={() => router.push('/(tabs)/borrowed')}
          style={({ pressed }) => [styles.gridItem, pressed && { opacity: 0.85 }]}>
          <Card style={styles.summaryCard}>
            <Badge label={`Borrowed · ${kpis.borrowedCount}`} tone="borrowed" />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.cardAmount, { color: palette.text }]}>
              {formatINR(kpis.totalPayablePaise)}
            </Text>
            <Text style={[styles.cardMeta, { color: palette.textMuted }]}>
              Principal {formatINR(kpis.totalPayablePrincipalPaise)}
            </Text>
            <Text style={[styles.cardMeta, { color: palette.borrowed }]}>
              Int. due {formatINR(kpis.totalPayableInterestUnpaidPaise)}
            </Text>
          </Card>
        </Pressable>
      </View>

      {/* Quick Actions */}
      <View style={styles.quickActions}>
        {[
          { label: 'Lend', glyph: '↗', color: palette.lent, bg: palette.lentBg, href: '/add-loan?direction=LENT' as const },
          { label: 'Borrow', glyph: '↙', color: palette.borrowed, bg: palette.borrowedBg, href: '/add-loan?direction=BORROWED' as const },
          { label: 'History', glyph: '≡', color: palette.info, bg: palette.infoBg, href: '/transactions' as const },
          { label: 'Voice', glyph: '◉', color: palette.textSecondary, bg: palette.surfaceSubtle, href: '/voice-draft' as const },
        ].map((action) => (
          <Pressable
            key={action.label}
            onPress={() => router.push(action.href)}
            style={({ pressed }) => [styles.quickItem, pressed && { opacity: 0.72 }]}>
            <View style={[styles.quickCircle, { backgroundColor: action.bg }]}>
              <Text style={[styles.quickGlyph, { color: action.color }]}>
                {action.glyph}
              </Text>
            </View>
            <Text style={[styles.quickLabel, { color: palette.textSecondary }]}>
              {action.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Active Loans */}
      <SectionHeader
        title="Active Loans"
        trailing={recentLoans.length > 0 ? `${recentLoans.length} shown` : undefined}
      />

      <Card padded={false}>
        {recentLoans.length === 0 ? (
          <View style={styles.emptyInline}>
            <Text style={[styles.emptyTitle, { color: palette.text }]}>
              No loans yet
            </Text>
            <Text style={[styles.cardMeta, { color: palette.textMuted }]}>
              Tap Lend or Borrow above to record your first transaction.
            </Text>
          </View>
        ) : (
          recentLoans.map((item, idx) => {
            const isLent = item.loan.direction === 'LENT';
            return (
              <Pressable
                key={item.loan.id}
                onPress={() => router.push(`/loan/${item.loan.id}`)}
                style={({ pressed }) => [
                  styles.loanRow,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
                  pressed && { backgroundColor: palette.surfaceSubtle },
                ]}>
                <View
                  style={[
                    styles.avatar,
                    { backgroundColor: isLent ? palette.lentBg : palette.borrowedBg },
                  ]}>
                  <Text
                    style={[
                      styles.avatarText,
                      { color: isLent ? palette.lent : palette.borrowed },
                    ]}>
                    {item.person.name.charAt(0).toUpperCase()}
                  </Text>
                </View>
                <View style={styles.loanInfo}>
                  <Text style={[styles.loanName, { color: palette.text }]}>
                    {item.person.name}
                  </Text>
                  <Text style={[styles.cardMeta, { color: palette.textMuted }]}>
                    {isLent ? 'Receivable' : 'Payable'} · Since {item.loan.startDate}
                  </Text>
                </View>
                <View style={styles.loanRight}>
                  <Text
                    style={[
                      styles.loanAmount,
                      { color: isLent ? palette.lent : palette.borrowed },
                    ]}>
                    {formatINR(item.position.totalOutstandingPaise)}
                  </Text>
                  <Text style={[styles.cardMeta, { color: palette.textMuted }]}>
                    Due
                  </Text>
                </View>
              </Pressable>
            );
          })
        )}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.lg, paddingBottom: Spacing.xxxl },
  eyebrow: { fontSize: 11, fontWeight: '700', letterSpacing: 0.7 },
  noticeText: { fontSize: 12, fontWeight: '600', lineHeight: 17 },
  heroCard: { padding: Spacing.xl, gap: Spacing.sm },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroLabel: { fontSize: 13, fontWeight: '600' },
  heroAmount: {
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  heroSub: { fontSize: 12, lineHeight: 18 },
  heroSubStrong: { fontWeight: '700', fontVariant: ['tabular-nums'] },
  heroDivider: { height: 1, marginVertical: Spacing.sm },
  heroStatsRow: { flexDirection: 'row', alignItems: 'center' },
  heroStat: { flex: 1, gap: 2 },
  heroStatLabel: { fontSize: 11, fontWeight: '600' },
  heroStatValue: {
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  vertDivider: { width: 1, height: 32, marginHorizontal: Spacing.md },
  gridRow: { flexDirection: 'row', gap: Spacing.md },
  gridItem: { flex: 1 },
  summaryCard: { gap: 6 },
  cardAmount: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
    marginTop: 4,
  },
  cardMeta: { fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
  quickActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: Spacing.xs,
  },
  quickItem: { alignItems: 'center', gap: 6, flex: 1 },
  quickCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickGlyph: { fontSize: 20, fontWeight: '700' },
  quickLabel: { fontSize: 12, fontWeight: '600' },
  emptyInline: { padding: Spacing.xl, alignItems: 'center', gap: 4 },
  emptyTitle: { fontSize: 15, fontWeight: '700' },
  loanRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 14,
    gap: Spacing.md,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 16, fontWeight: '800' },
  loanInfo: { flex: 1, gap: 2 },
  loanName: { fontSize: 15, fontWeight: '700' },
  loanRight: { alignItems: 'flex-end', gap: 1 },
  loanAmount: { fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
});
