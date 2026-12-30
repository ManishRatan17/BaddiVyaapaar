import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  Badge,
  Button,
  Card,
  ConfirmDialogModal,
  LockedActionModal,
  NotFoundCard,
  SectionHeader,
  usePalette,
  useToast,
} from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import { isLoanSettled } from '@/src/domain/settlement';
import { canDeletePerson } from '@/src/domain/validations';
import { useLedger } from '@/src/state/LedgerContext';

function formatRatePpm(ratePpm: bigint, period: 'MONTHLY' | 'ANNUAL'): string {
  const whole = ratePpm / 10_000n;
  const frac = (ratePpm % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  const num = frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
  return `${num}% ${period === 'MONTHLY' ? '/mo' : '/yr'}`;
}

export default function PersonDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const palette = usePalette();
  const { people, lentSummaries, borrowedSummaries, softDeletePerson } = useLedger();
  const { showToast } = useToast();
  const [lockedMessage, setLockedMessage] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const person = people.find((p) => p.id === id);

  if (!person) {
    return (
      <NotFoundCard
        title="Person Not Found"
        description="This contact may have been removed from your active People list."
        primaryLabel="Back to People"
        onPrimary={() => router.back()}
      />
    );
  }

  const handleDeletePerson = () => {
    const check = canDeletePerson(
      person.name,
      allLoans.map((s) => ({
        status: s.loan.status,
        totalOutstandingPaise: s.position.totalOutstandingPaise,
        principalOutstandingPaise: s.position.principalOutstandingPaise,
        interestUnpaidPaise: s.position.interestUnpaidPaise,
      }))
    );

    if (!check.ok) {
      setLockedMessage(check.error);
      return;
    }

    setConfirmDeleteOpen(true);
  };

  const executeDeletePerson = async () => {
    setConfirmDeleteOpen(false);
    try {
      await softDeletePerson(person.id);
      showToast({
        tone: 'success',
        title: 'Person Removed',
        subtitle: `${person.name} removed; financial records preserved.`,
      });
      router.back();
    } catch (err) {
      setLockedMessage(
        err instanceof Error ? err.message : 'Could not delete person.'
      );
    }
  };

  const lentLoans = lentSummaries.filter((s) => s.person.id === person.id);
  const borrowedLoans = borrowedSummaries.filter((s) => s.person.id === person.id);
  const activeLentCount = lentLoans.filter(
    (s) => !isLoanSettled(s.loan.status, s.position)
  ).length;
  const activeBorrowedCount = borrowedLoans.filter(
    (s) => !isLoanSettled(s.loan.status, s.position)
  ).length;
  const totalLentDue = lentLoans.reduce(
    (sum, s) => sum + s.position.totalOutstandingPaise,
    0n
  );
  const totalBorrowedDue = borrowedLoans.reduce(
    (sum, s) => sum + s.position.totalOutstandingPaise,
    0n
  );
  const allLoans = [...lentLoans, ...borrowedLoans];

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}>
      <Card style={styles.profileCard}>
        <View style={styles.profileRow}>
          <View style={[styles.avatar, { backgroundColor: palette.tintSoft }]}>
            <Text style={[styles.avatarText, { color: palette.tint }]}>
              {person.name.charAt(0).toUpperCase()}
            </Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.name, { color: palette.text }]}>{person.name}</Text>
            {person.phone ? (
              <Text style={[styles.meta, { color: palette.textMuted }]}>{person.phone}</Text>
            ) : null}
          </View>
          <Button
            label="Delete"
            variant="danger"
            compact
            onPress={handleDeletePerson}
          />
        </View>
        {person.address ? (
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Address: {person.address}
          </Text>
        ) : null}
        {person.notes ? (
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Notes: {person.notes}
          </Text>
        ) : null}
      </Card>

      <View style={styles.row}>
        <Card style={styles.statCard}>
          <Badge label={`Owes Me · ${activeLentCount}`} tone="lent" />
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.statAmount, { color: palette.lent }]}>
            {formatINR(totalLentDue)}
          </Text>
        </Card>
        <Card style={styles.statCard}>
          <Badge label={`I Owe · ${activeBorrowedCount}`} tone="borrowed" />
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.statAmount, { color: palette.borrowed }]}>
            {formatINR(totalBorrowedDue)}
          </Text>
        </Card>
      </View>

      <View style={styles.row}>
        <Button
          label="+ Lent Loan"
          variant="lent"
          onPress={() => router.push(`/add-loan?direction=LENT&personId=${person.id}`)}
          style={{ flex: 1 }}
        />
        <Button
          label="+ Borrowed"
          variant="borrowed"
          onPress={() =>
            router.push(`/add-loan?direction=BORROWED&personId=${person.id}`)
          }
          style={{ flex: 1 }}
        />
      </View>

      <SectionHeader
        title="Loans & Obligations"
        trailing={`${allLoans.length} total`}
      />

      <Card padded={false}>
        {allLoans.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={[styles.meta, { color: palette.textMuted }]}>
              No loans yet for {person.name}. Use the buttons above to add one.
            </Text>
          </View>
        ) : (
          allLoans.map(({ loan, position, ratePeriods }, idx) => {
            const isLent = loan.direction === 'LENT';
            const settled = isLoanSettled(loan.status, position);
            const latestRate = ratePeriods[ratePeriods.length - 1];
            return (
              <Pressable
                key={loan.id}
                onPress={() => router.push(`/loan/${loan.id}`)}
                style={({ pressed }) => [
                  styles.loanRow,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
                  pressed && { backgroundColor: palette.surfaceSubtle },
                ]}>
                <View style={{ flex: 1, gap: 3 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Badge
                      label={`${isLent ? 'Lent' : 'Borrowed'} · ${
                        latestRate
                          ? formatRatePpm(latestRate.ratePpm, latestRate.ratePeriod)
                          : '0%'
                      }`}
                      tone={isLent ? 'lent' : 'borrowed'}
                    />
                    {settled ? <Badge label="Settled" tone="info" /> : null}
                  </View>
                  <Text style={[styles.meta, { color: palette.textMuted }]}>
                    Principal {formatINR(position.principalOutstandingPaise)} · Unpaid int.{' '}
                    {formatINR(position.interestUnpaidPaise)}
                  </Text>
                  <Text style={[styles.meta, { color: palette.textMuted }]}>
                    Started {loan.startDate}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.loanTotal,
                    { color: isLent ? palette.lent : palette.borrowed },
                  ]}>
                  {formatINR(position.totalOutstandingPaise)}
                </Text>
              </Pressable>
            );
          })
        )}
      </Card>

      <LockedActionModal
        visible={lockedMessage !== null}
        title="Cannot Delete Person"
        message={lockedMessage ?? ''}
        actionLabel="Got It"
        onClose={() => setLockedMessage(null)}
      />
      <ConfirmDialogModal
        visible={confirmDeleteOpen}
        title="Delete Person?"
        message={`${person.name} has no due balances or active loans. They will be removed from your People list while historical records stay preserved.`}
        cancelLabel="Keep Person"
        confirmLabel="Yes, Delete"
        tone="danger"
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={executeDeletePerson}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: Spacing.xxxl },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  profileCard: { gap: Spacing.sm },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 20, fontWeight: '800' },
  name: { fontSize: 20, fontWeight: '800', letterSpacing: -0.3 },
  row: { flexDirection: 'row', gap: Spacing.md },
  statCard: { flex: 1, gap: 6 },
  statAmount: {
    fontSize: 21,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  emptyBox: { padding: Spacing.xl, alignItems: 'center' },
  loanRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  loanTotal: { fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  meta: { fontSize: 12, lineHeight: 17, fontVariant: ['tabular-nums'] },
});
