import { Pressable, StyleSheet, Text, View } from 'react-native';

import { usePalette } from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { useLedger } from '@/src/state/LedgerContext';

function formatSyncTime(iso: string | null): string {
  if (!iso) return 'never';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 'unknown';
  const diffMin = Math.floor((Date.now() - ms) / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

/**
 * Displays truthful cloud connectivity, stale-cache warnings, and any preserved
 * legacy offline outbox items. Allows manual retry without queuing offline writes.
 */
export function CloudStatusBanner() {
  const palette = usePalette();
  const {
    ready,
    portfolio,
    connectionStatus,
    isOnline,
    isSyncing,
    isStale,
    lastSyncedAtUtc,
    syncError,
    legacyPendingCount,
    isApiConfigured,
    refreshFromServer,
  } = useLedger();

  if (!ready) return null;

  const showOfflineOrStale = !isOnline || isStale || Boolean(syncError);
  const showLegacy = legacyPendingCount > 0;
  const invalidCount = portfolio?.invalidLoans?.length ?? 0;

  if (!showOfflineOrStale && !isSyncing && !showLegacy && invalidCount === 0) {
    return null;
  }

  return (
    <View style={styles.stack}>
      {showOfflineOrStale || isSyncing ? (
        <View
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[
            styles.banner,
            {
              backgroundColor: !isOnline ? palette.dangerBg : palette.borrowedBg,
              borderColor: !isOnline ? palette.danger : palette.borrowed,
            },
          ]}
        >
          <View style={styles.textCol}>
            <Text style={[styles.title, { color: !isOnline ? palette.danger : palette.borrowed }]}>
              {isSyncing
                ? 'Refreshing from cloud…'
                : connectionStatus === 'sync-error'
                  ? 'Refresh failed - read only'
                  : !isApiConfigured
                    ? 'Read-Only Mode — Cloud URL Not Set'
                    : !isOnline
                      ? 'Offline — Read-Only Cache'
                      : 'Cached Data May Be Stale'}
            </Text>
            <Text style={[styles.subtitle, { color: palette.textSecondary }]}>
              {portfolio ? 'Calculated through ' + portfolio.kpis.asOfDate + '  ' : ''}
              {syncError
                ? `${syncError} · Last synced: ${formatSyncTime(lastSyncedAtUtc)}`
                : !isOnline
                  ? `Showing cached records (last synced: ${formatSyncTime(
                      lastSyncedAtUtc,
                    )}). Connect to make changes.`
                  : `Last synced: ${formatSyncTime(lastSyncedAtUtc)}`}
            </Text>
          </View>
          {isApiConfigured && !isSyncing ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry cloud sync"
              onPress={() => void refreshFromServer()}
              style={[styles.retryBtn, { borderColor: palette.borderStrong }]}
            >
              <Text style={[styles.retryText, { color: palette.text }]}>Retry</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {invalidCount > 0 ? (
        <View
          accessibilityRole="alert"
          style={[
            styles.banner,
            {
              backgroundColor: palette.borrowedBg,
              borderColor: palette.borrowed,
            },
          ]}
        >
          <View style={styles.textCol}>
            <Text style={[styles.title, { color: palette.borrowed }]}>
              {invalidCount} {invalidCount === 1 ? 'Loan Needs' : 'Loans Need'} Review
            </Text>
            <Text style={[styles.subtitle, { color: palette.textSecondary }]}>
              Excluded from portfolio totals so healthy records remain available.
            </Text>
          </View>
        </View>
      ) : null}

      {showLegacy ? (
        <View
          style={[
            styles.banner,
            {
              backgroundColor: palette.borrowedBg,
              borderColor: palette.borrowed,
            },
          ]}
        >
          <View style={styles.textCol}>
            <Text style={[styles.title, { color: palette.borrowed }]}>
              {legacyPendingCount} Legacy Pending {legacyPendingCount === 1 ? 'Item' : 'Items'}{' '}
              Preserved
            </Text>
            <Text style={[styles.subtitle, { color: palette.textSecondary }]}>
              From the retired offline queue. Kept safely on this device and never deleted
              automatically.
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: Spacing.xs, marginBottom: Spacing.sm },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    borderWidth: 1,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  textCol: { flex: 1, gap: 2 },
  title: { fontSize: 12, fontWeight: '700' },
  subtitle: { fontSize: 11, lineHeight: 15 },
  retryBtn: {
    borderWidth: 1,
    borderRadius: Radius.sm,
    paddingHorizontal: Spacing.sm + 2,
    paddingVertical: 6,
  },
  retryText: { fontSize: 12, fontWeight: '700' },
});
