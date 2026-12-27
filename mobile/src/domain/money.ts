import type { Paise, RatePpm } from './types.ts';

/**
 * Parse a decimal rupee string (e.g. "50000", "1234.50", "1,23,456.7") into exact integer paise.
 * Never uses floating-point arithmetic.
 */
export function rupeesToPaise(input: string): Paise {
  const cleaned = input.replace(/[,₹\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(`Invalid INR amount: "${input}"`);
  }

  const isNegative = cleaned.startsWith('-');
  const unsigned = isNegative ? cleaned.slice(1) : cleaned;
  const [rupeesPart, paisePart = ''] = unsigned.split('.');
  const paddedPaise = (paisePart + '00').slice(0, 2);

  const total = BigInt(rupeesPart) * 100n + BigInt(paddedPaise);
  return isNegative ? -total : total;
}

/**
 * Parse a percentage string (e.g. "2", "1.5", "18.25") into exact RatePpm (1% = 10_000n).
 * Supports up to 4 decimal places.
 */
export function percentToRatePpm(input: string): RatePpm {
  const cleaned = input.replace(/[%\s]/g, '');
  if (!/^\d+(\.\d{1,4})?$/.test(cleaned)) {
    throw new Error(`Invalid percentage rate: "${input}"`);
  }

  const [whole, frac = ''] = cleaned.split('.');
  const paddedFrac = (frac + '0000').slice(0, 4);
  return BigInt(whole) * 10_000n + BigInt(paddedFrac);
}

/**
 * Format integer paise in Indian numbering format (en-IN), e.g. ₹1,23,456.78 or ₹50,000.
 */
export function formatINR(paise: Paise, options?: { showPaise?: boolean }): string {
  const isNegative = paise < 0n;
  const abs = isNegative ? -paise : paise;
  const rupees = abs / 100n;
  const remPaise = abs % 100n;

  const rupeesFormatted = groupIndianDigits(rupees.toString());
  const shouldShowPaise = options?.showPaise ?? remPaise !== 0n;
  const sign = isNegative ? '-' : '';

  if (shouldShowPaise) {
    return `${sign}₹${rupeesFormatted}.${remPaise.toString().padStart(2, '0')}`;
  }
  return `${sign}₹${rupeesFormatted}`;
}

function groupIndianDigits(digits: string): string {
  if (digits.length <= 3) return digits;
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const groupedRest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${groupedRest},${lastThree}`;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n];
  const ten = Math.floor(n / 10);
  const one = n % 10;
  return one > 0 ? `${TENS[ten]} ${ONES[one]}` : TENS[ten];
}

function threeDigitsToWords(n: number): string {
  const hundred = Math.floor(n / 100);
  const rest = n % 100;
  if (hundred === 0) return twoDigitsToWords(rest);
  if (rest === 0) return `${ONES[hundred]} Hundred`;
  return `${ONES[hundred]} Hundred ${twoDigitsToWords(rest)}`;
}

/**
 * Convert integer paise to Indian English words (for STT confirmation safety).
 * Example: 1_500_000n -> "Fifteen Thousand Rupees"
 */
export function amountToWordsINR(paise: Paise): string {
  if (paise === 0n) return 'Zero Rupees';
  const isNegative = paise < 0n;
  const abs = isNegative ? -paise : paise;
  const rupees = Number(abs / 100n);
  const remPaise = Number(abs % 100n);

  const parts: string[] = [];
  if (rupees === 0) {
    // handle paise-only below
  } else {
    let n = rupees;
    const crore = Math.floor(n / 10_000_000);
    n %= 10_000_000;
    const lakh = Math.floor(n / 100_000);
    n %= 100_000;
    const thousand = Math.floor(n / 1_000);
    n %= 1_000;

    if (crore > 0) parts.push(`${crore < 100 ? twoDigitsToWords(crore) : threeDigitsToWords(crore)} Crore`);
    if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
    if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
    if (n > 0) parts.push(threeDigitsToWords(n));
    parts.push(rupees === 1 ? 'Rupee' : 'Rupees');
  }

  if (remPaise > 0) {
    if (parts.length > 0) parts.push('and');
    parts.push(`${twoDigitsToWords(remPaise)} Paise`);
  }

  return `${isNegative ? 'Minus ' : ''}${parts.join(' ')}`;
}
