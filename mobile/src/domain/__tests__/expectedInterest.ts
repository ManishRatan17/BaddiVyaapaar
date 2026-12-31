import type { Paise, RatePeriod, RatePpm } from '../types.ts';

function roundDivHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator <= 0n) return 0n;
  return (numerator + denominator / 2n) / denominator;
}

/**
 * Exact non-compounding simple interest expected for one full month on a loan's
 * current outstanding principal (in integer paise).
 *
 * - MONTHLY rate: `principalPaise * ratePpm / 1_000_000`
 * - ANNUAL rate:  `principalPaise * ratePpm / 12_000_000`
 */
export function computeMonthlyInterestPaise(
  principalOutstandingPaise: Paise,
  ratePpm: RatePpm,
  ratePeriod: RatePeriod
): Paise {
  if (principalOutstandingPaise <= 0n || ratePpm <= 0n) return 0n;
  const denominator = ratePeriod === 'MONTHLY' ? 1_000_000n : 12_000_000n;
  return roundDivHalfUp(principalOutstandingPaise * ratePpm, denominator);
}

/**
 * Sum of expected monthly simple interest across a list of active lending positions.
 */
export function computeTotalExpectedMonthlyInterestPaise(
  items: ReadonlyArray<{
    principalOutstandingPaise: Paise;
    ratePpm: RatePpm;
    ratePeriod: RatePeriod;
  }>
): Paise {
  let total = 0n;
  for (const item of items) {
    total += computeMonthlyInterestPaise(
      item.principalOutstandingPaise,
      item.ratePpm,
      item.ratePeriod
    );
  }
  return total;
}
