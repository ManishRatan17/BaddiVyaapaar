import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  Badge,
  Button,
  Card,
  CloudStatusBanner,
  EmptyState,
  Field,
  SectionHeader,
  SegmentedControl,
  usePalette,
  useToast,
} from '@/components/ui';
import { Spacing } from '@/constants/Colors';
import type { AccountType } from '@/src/db/types';
import { formatINR, rupeesToPaise } from '@/src/domain/money';
import { useLedger } from '@/src/state/LedgerContext';

function parsePaise(raw?: string): bigint {
  if (!raw) return 0n;
  try {
    return BigInt(raw);
  } catch {
    return 0n;
  }
}

export default function AccountsScreen() {
  const palette = usePalette();
  const { showToast } = useToast();
  const { accounts, accountReconciliation, isOnline, addAccount } = useLedger();

  const [name, setName] = useState('');
  const [accountType, setAccountType] = useState<Exclude<AccountType, 'WALLET'>>('UPI');
  const [openingInput, setOpeningInput] = useState('');
  const [saving, setSaving] = useState(false);

  const reconById = new Map(
    (accountReconciliation?.accounts ?? []).map((r) => [r.accountId, r])
  );

  const totalBalancePaise = accountReconciliation
    ? parsePaise(accountReconciliation.totals.currentBalancePaise)
    : accounts.reduce((sum, a) => sum + a.openingBalancePaise, 0n);

  const handleAddAccount = async () => {
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      showToast({
        tone: 'warning',
        title: 'Name Required',
        subtitle: 'Enter an account name (at least 2 characters).',
      });
      return;
    }
    try {
      const openingBalancePaise = openingInput.trim()
        ? rupeesToPaise(openingInput.trim())
        : 0n;
      setSaving(true);
      await addAccount({
        name: trimmed,
        type: accountType,
        openingBalancePaise,
      });
      setName('');
      setOpeningInput('');
      showToast({
        tone: 'success',
        title: 'Account Added',
        subtitle: `${trimmed} (${accountType}) saved to cloud.`,
      });
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Could Not Add Account',
        subtitle: err instanceof Error ? err.message : 'Unexpected error',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}>
      <CloudStatusBanner />

      <Card style={styles.heroCard}>
        <View style={styles.heroHeader}>
          <Text style={[styles.label, { color: palette.textMuted }]}>
            Combined Account Balance
          </Text>
          {accountReconciliation ? (
            <Badge
              label={accountReconciliation.reconciled ? 'Reconciled' : 'Check Needed'}
              tone={accountReconciliation.reconciled ? 'lent' : 'danger'}
            />
          ) : (
            <Badge label="Opening Only" tone="info" />
          )}
        </View>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.heroAmount, { color: palette.text }]}>
          {formatINR(totalBalancePaise)}
        </Text>
        {accountReconciliation ? (
          <Text style={[styles.meta, { color: palette.textSecondary }]}>
            Received {formatINR(parsePaise(accountReconciliation.totals.receivedPaise))} · Paid{' '}
            {formatINR(parsePaise(accountReconciliation.totals.paidPaise))}
          </Text>
        ) : (
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            Connect online to load server-reconciled inflows and outflows.
          </Text>
        )}
      </Card>

      <SectionHeader
        title="Cash, Bank & UPI"
        trailing={`${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'}`}
      />

      {accounts.length === 0 ? (
        <EmptyState
          glyph="₹"
          title="No accounts yet"
          description="Add your Cash, Bank, or UPI accounts to track where money is lent and received."
        />
      ) : (
        <Card padded={false}>
          {accounts.map((acc, idx) => {
            const recon = reconById.get(acc.id);
            const balance = recon
              ? parsePaise(recon.currentBalancePaise)
              : acc.openingBalancePaise;
            return (
              <View
                key={acc.id}
                style={[
                  styles.accountRow,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
                ]}>
                <View style={styles.accountInfo}>
                  <View style={styles.titleRow}>
                    <Text style={[styles.accountName, { color: palette.text }]}>
                      {acc.name}
                    </Text>
                    <Badge label={acc.type} tone="info" />
                  </View>
                  <Text style={[styles.meta, { color: palette.textMuted }]}>
                    Opening {formatINR(acc.openingBalancePaise)}
                    {recon
                      ? ` · In ${formatINR(parsePaise(recon.receivedPaise))} · Out ${formatINR(
                          parsePaise(recon.paidPaise)
                        )}`
                      : ''}
                  </Text>
                </View>
                <Text style={[styles.accountBalance, { color: palette.text }]}>
                  {formatINR(balance)}
                </Text>
              </View>
            );
          })}
        </Card>
      )}

      <SectionHeader title="Add Account" />
      <Card style={styles.formCard}>
        <Field
          label="Account Name"
          value={name}
          onChangeText={setName}
          placeholder="e.g. HDFC Savings, GPay UPI"
        />
        <SegmentedControl
          options={[
            { value: 'UPI', label: 'UPI' },
            { value: 'BANK', label: 'Bank' },
            { value: 'CASH', label: 'Cash' },
          ]}
          value={accountType}
          onChange={setAccountType}
        />
        <Field
          label="Opening Balance (Optional)"
          prefix="₹"
          value={openingInput}
          onChangeText={setOpeningInput}
          placeholder="0"
          keyboardType="decimal-pad"
        />
        <Button
          label={
            saving
              ? 'Saving...'
              : !isOnline
                ? 'Offline — Connect to Add'
                : '+ Add Account'
          }
          onPress={handleAddAccount}
          disabled={saving || !isOnline}
        />
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: Spacing.xxxl },
  heroCard: { padding: Spacing.xl, gap: Spacing.xs },
  heroHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  label: { fontSize: 13, fontWeight: '600' },
  heroAmount: { fontSize: 30, fontWeight: '800', letterSpacing: -0.6 },
  meta: { fontSize: 12, lineHeight: 16 },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    gap: Spacing.md,
  },
  accountInfo: { flex: 1, gap: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  accountName: { fontSize: 15, fontWeight: '700' },
  accountBalance: { fontSize: 15, fontWeight: '800' },
  formCard: { padding: Spacing.lg, gap: Spacing.md },
});
