import type { AccountRecord } from '../../db/types.ts';
import type { PaymentMethod } from '../types.ts';

export type EligibleAccountType = 'CASH' | 'BANK' | 'UPI';

/**
 * Maps a UI payment mode to the authoritative backend account type.
 * Cheques clear through a BANK account.
 */
export function paymentModeToAccountType(mode: PaymentMethod): EligibleAccountType {
  if (mode === 'CASH') return 'CASH';
  if (mode === 'UPI') return 'UPI';
  return 'BANK'; // BANK or CHEQUE
}

/**
 * Returns active, non-deleted accounts accepted by the backend financial API
 * (CASH, BANK, UPI only; WALLET is excluded).
 */
export function filterEligibleAccounts(
  accounts: readonly AccountRecord[]
): AccountRecord[] {
  return accounts.filter((acc) => {
    if (acc.archived || acc.deletedAtUtc) return false;
    const normalized = String(acc.type).toUpperCase();
    return normalized === 'CASH' || normalized === 'BANK' || normalized === 'UPI';
  });
}

/**
 * Deterministically resolves the account to use for a given payment mode.
 *
 * - Keeps `selectedAccountId` only if it is eligible and matches the target type.
 * - Otherwise picks the first eligible account matching the target type.
 * - Returns `null` when no account of that type exists (never returns a stale
 *   account from a different payment mode).
 */
export function resolveAccountForPaymentMode(
  accounts: readonly AccountRecord[],
  paymentMethod: PaymentMethod,
  selectedAccountId?: string | null
): AccountRecord | null {
  const eligible = filterEligibleAccounts(accounts);
  if (eligible.length === 0) return null;

  const targetType = paymentModeToAccountType(paymentMethod);
  const matching = eligible.filter(
    (acc) => String(acc.type).toUpperCase() === targetType
  );
  if (matching.length === 0) return null;

  if (selectedAccountId) {
    const kept = matching.find((acc) => acc.id === selectedAccountId);
    if (kept) return kept;
  }

  return matching[0];
}
