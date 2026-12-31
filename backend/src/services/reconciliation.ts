import type { PoolClient } from 'pg';

// Reconstruct cash movements independently of the balance view. Include closed
// accounts and unassigned legacy allocations so neither disappears from totals.
export async function reconcile(db: PoolClient, owner: string) {
  const { rows } = await db.query(
    `
    WITH cash AS (
      SELECT coalesce(a.account_id,d.id) AS account_id,a.component,a.amount_paise,t.id,
        (l.direction='LENT') = (t.event_type='REPAYMENT') AS incoming
      FROM v_active_transactions t
      JOIN transaction_allocations a ON (a.owner_id,a.transaction_id)=(t.owner_id,t.id)
      JOIN loans l ON (l.owner_id,l.id)=(a.owner_id,a.loan_id)
      LEFT JOIN accounts d ON a.account_id IS NULL AND d.owner_id=t.owner_id AND d.payment_default
        AND d.account_type=CASE WHEN t.payment_method='CHEQUE' THEN 'BANK' ELSE t.payment_method END
      WHERE t.owner_id=$1 AND (t.event_type='REPAYMENT'
        OR (t.event_type='DISBURSEMENT' AND a.component='PRINCIPAL'))
    ), flows AS (
      SELECT account_id,
        sum(amount_paise) FILTER(WHERE incoming) AS received,
        sum(amount_paise) FILTER(WHERE NOT incoming) AS paid,
        sum(amount_paise) FILTER(WHERE incoming AND component='INTEREST') AS interest_in,
        sum(amount_paise) FILTER(WHERE NOT incoming AND component='INTEREST') AS interest_out,
        count(DISTINCT id) AS entries FROM cash GROUP BY account_id
    )
    SELECT b.account_id AS "accountId",b.name,b.account_type AS "accountType",
      coalesce(b.opening_balance_paise,0)::text AS "openingPaise",
      coalesce(f.received,0)::text AS "receivedPaise",coalesce(f.paid,0)::text AS "paidPaise",
      coalesce(f.interest_in,0)::text AS "interestReceivedPaise",
      coalesce(f.interest_out,0)::text AS "interestPaidPaise",
      b.current_balance_paise::text AS "currentBalancePaise",coalesce(f.entries,0)::text AS entries
    FROM (SELECT * FROM v_account_balances WHERE owner_id=$1) b
    FULL JOIN flows f ON f.account_id=b.account_id ORDER BY b.account_id`,
    [owner],
  );
  const invalid = await db.query(
    `SELECT count(*) FROM (
    SELECT t.id FROM v_active_transactions t LEFT JOIN transaction_allocations a
      ON (a.owner_id,a.transaction_id)=(t.owner_id,t.id)
    WHERE t.owner_id=$1 GROUP BY t.id,t.total_amount_paise
    HAVING coalesce(sum(a.amount_paise),0)<>t.total_amount_paise
    ) mismatches`,
    [owner],
  );
  const totals = {
    openingPaise: '0',
    receivedPaise: '0',
    paidPaise: '0',
    currentBalancePaise: '0',
    interestReceivedPaise: '0',
    interestPaidPaise: '0',
  };
  const accounts = rows.filter((row) => row.accountId !== null);
  const unassigned = rows.find((row) => row.accountId === null) ?? null;
  for (const row of accounts) {
    row.differencePaise = String(
      BigInt(row.currentBalancePaise) -
        BigInt(row.openingPaise) -
        BigInt(row.receivedPaise) +
        BigInt(row.paidPaise),
    );
    for (const key of Object.keys(totals) as (keyof typeof totals)[])
      totals[key] = String(BigInt(totals[key]) + BigInt(row[key]));
  }
  const invalidTransactions = invalid.rows[0].count;
  // Aggregate each historical account once. Bank includes Cheque.
  const balances = ['CASH','BANK','UPI'].map(accountType=>{
    const matching=accounts.filter(row=>row.accountType===accountType);
    const sum=(key:string)=>String(matching.reduce((n,row)=>n+BigInt(row[key]),0n));
    return {accountType,openingPaise:sum('openingPaise'),receivedPaise:sum('receivedPaise'),
      paidPaise:sum('paidPaise'),currentBalancePaise:sum('currentBalancePaise')};
  });
  return {
    combinedPaise:String(balances.reduce((sum,b)=>sum+BigInt(b.currentBalancePaise),0n)),
    balances,
    accounts,
    totals,
    unassigned,
    invalidTransactions,
    reconciled:
      !unassigned && invalidTransactions === '0' && accounts.every((a) => a.differencePaise === '0'),
  };
}
