import type { SqlExecutor } from './types.ts';
import type { Direction, EventType, PaymentMethod } from '../domain/types.ts';

type Row = {
  eventId: string;
  type: EventType;
  effectiveDate: string;
  recordedAtUtc: string;
  paymentMethod: PaymentMethod | null;
  referenceNo: string | null;
  note: string | null;
  personName: string | null;
  loanId: string | null;
  direction: Direction | null;
  reversed: number;
  total: string;
  principal: string;
  interest: string;
  fee: string;
};

// Group by the transaction, not the person, loan or split. Reversals inherit
// context from the original but never copy its allocations into their total.
export async function readHistory(db: SqlExecutor) {
  const rows=await db.all<Row>(`
    SELECT t.id AS eventId,t.event_type AS type,t.effective_date AS effectiveDate,
      t.recorded_at_utc AS recordedAtUtc,coalesce(t.payment_method,original.payment_method) AS paymentMethod,
      t.reference_no AS referenceNo,t.note,
      group_concat(DISTINCT p.name) AS personName,
      CASE WHEN count(DISTINCT l.id)=1 THEN min(l.id) END AS loanId,
      CASE WHEN count(DISTINCT l.direction)=1 THEN min(l.direction) END AS direction,
      EXISTS(SELECT 1 FROM transactions r WHERE r.reverses_event_id=t.id) AS reversed,
      CAST(t.total_amount_paise AS TEXT) AS total,
      CAST(sum(CASE WHEN a.transaction_id=t.id AND a.component='PRINCIPAL' THEN a.amount_paise ELSE 0 END) AS TEXT) AS principal,
      CAST(sum(CASE WHEN a.transaction_id=t.id AND a.component='INTEREST' THEN a.amount_paise ELSE 0 END) AS TEXT) AS interest,
      CAST(sum(CASE WHEN a.transaction_id=t.id AND a.component='FEE' THEN a.amount_paise ELSE 0 END) AS TEXT) AS fee
    FROM transactions t
    LEFT JOIN transactions original ON original.id=t.reverses_event_id
    LEFT JOIN transaction_allocations a ON a.transaction_id=coalesce(t.reverses_event_id,t.id)
    LEFT JOIN loans l ON l.id=a.loan_id
    LEFT JOIN people p ON p.id=l.person_id
    GROUP BY t.id ORDER BY t.effective_date DESC,t.recorded_at_utc DESC,t.id`);
  return rows.map(r=>({...r,personName:r.personName??'Ledger entry', isReversed:!!r.reversed,
    totalAmountPaise:BigInt(r.total),principalPaise:BigInt(r.principal),
    interestPaise:BigInt(r.interest),feePaise:BigInt(r.fee)}));
}

export type HistoryEntry=Awaited<ReturnType<typeof readHistory>>[number];
export type HistoryFilter='ALL'|Direction|'REVERSED';
export function filterHistory(rows:HistoryEntry[],method:PaymentMethod|'ALL',filter:HistoryFilter,search:string){
  const term=search.trim().toLowerCase();
  return rows.filter(row=>{
    if(method!=='ALL'&&row.paymentMethod!==method)return false;
    if(filter==='REVERSED'&&!row.isReversed&&row.type!=='REVERSAL')return false;
    if((filter==='LENT'||filter==='BORROWED')&&row.direction!==filter)return false;
    return !term||[row.personName,row.loanId,row.referenceNo,row.type,row.paymentMethod,row.note,
      row.direction,row.effectiveDate].join(' ').toLowerCase().includes(term);
  });
}
