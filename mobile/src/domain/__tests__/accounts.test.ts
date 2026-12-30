import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { AccountRecord } from '../../db/types.ts';
import {
  filterEligibleAccounts,
  paymentModeToAccountType,
  resolveAccountForPaymentMode,
} from '../accounts.ts';

function makeAccount(overrides: Partial<AccountRecord> & Pick<AccountRecord, 'id' | 'name' | 'type'>): AccountRecord {
  return {
    openingBalancePaise: 0n,
    archived: false,
    deletedAtUtc: null,
    version: 1,
    createdAtUtc: '2026-01-01T00:00:00.000Z',
    updatedAtUtc: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('payment mode <-> account resolution', () => {
  const accounts: AccountRecord[] = [
    makeAccount({ id: 'acc-upi', name: 'GPay UPI', type: 'UPI' }),
    makeAccount({ id: 'acc-cash', name: 'Home Cash', type: 'CASH' }),
    makeAccount({ id: 'acc-hdfc', name: 'HDFC Bank', type: 'BANK' }),
    makeAccount({ id: 'acc-sbi', name: 'SBI Bank', type: 'BANK' }),
    makeAccount({ id: 'acc-wallet', name: 'Old Wallet', type: 'WALLET' }),
    makeAccount({ id: 'acc-arch', name: 'Closed Cash', type: 'CASH', archived: true }),
  ];

  it('filters out WALLET, archived, and deleted accounts', () => {
    const eligible = filterEligibleAccounts(accounts);
    assert.deepEqual(
      eligible.map((a) => a.id),
      ['acc-upi', 'acc-cash', 'acc-hdfc', 'acc-sbi']
    );
  });

  it('switches cleanly from UPI to CASH, BANK, CHEQUE, and back to UPI', () => {
    const upi = resolveAccountForPaymentMode(accounts, 'UPI', '');
    assert.equal(upi?.id, 'acc-upi');

    // Switching from UPI -> CASH must switch to acc-cash, NOT stay on acc-upi
    const cash = resolveAccountForPaymentMode(accounts, 'CASH', upi?.id);
    assert.equal(cash?.id, 'acc-cash');

    // Switching from CASH -> BANK must switch to acc-hdfc
    const bank = resolveAccountForPaymentMode(accounts, 'BANK', cash?.id);
    assert.equal(bank?.id, 'acc-hdfc');

    // Manually choosing second BANK account is preserved while mode stays BANK
    const sbi = resolveAccountForPaymentMode(accounts, 'BANK', 'acc-sbi');
    assert.equal(sbi?.id, 'acc-sbi');

    // CHEQUE maps to BANK and preserves selected BANK account
    assert.equal(paymentModeToAccountType('CHEQUE'), 'BANK');
    const cheque = resolveAccountForPaymentMode(accounts, 'CHEQUE', 'acc-sbi');
    assert.equal(cheque?.id, 'acc-sbi');

    // Switching back to UPI selects acc-upi
    const backToUpi = resolveAccountForPaymentMode(accounts, 'UPI', cheque?.id);
    assert.equal(backToUpi?.id, 'acc-upi');
  });

  it('returns null when no eligible account exists for the selected payment mode', () => {
    const upiOnly = [makeAccount({ id: 'acc-upi', name: 'GPay UPI', type: 'UPI' })];
    assert.equal(resolveAccountForPaymentMode(upiOnly, 'CASH', 'acc-upi'), null);
    assert.equal(resolveAccountForPaymentMode(upiOnly, 'BANK', 'acc-upi'), null);
    assert.equal(resolveAccountForPaymentMode([], 'UPI', 'acc-upi'), null);
  });
});
