import { parseLocalDate } from './dates.ts';
import type { RatePeriod } from './types.ts';

export const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatMonthLabel(monthKey: string): string {
  if (monthKey === 'ALL') return 'All Time';
  const [y, m] = monthKey.split('-');
  const idx = Number(m) - 1;
  if (!y || Number.isNaN(idx) || idx < 0 || idx > 11) return monthKey;
  return `${SHORT_MONTHS[idx]} ${y}`;
}

export function formatPrettyDate(isoDate: string): string {
  try {
    const { year, month, day } = parseLocalDate(isoDate);
    return `${String(day).padStart(2, '0')} ${SHORT_MONTHS[month - 1]} ${year}`;
  } catch {
    return isoDate;
  }
}

export function formatRatePpm(ratePpm: bigint, period: RatePeriod): string {
  const whole = ratePpm / 10_000n;
  const frac = (ratePpm % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  const num = frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
  return `${num}% ${period === 'MONTHLY' ? '/mo' : '/yr'}`;
}

export function formatRateCompact(ratePpm: bigint, period: RatePeriod): string {
  const whole = ratePpm / 10_000n;
  const frac = (ratePpm % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  const num = frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
  return `${num}%/${period === 'MONTHLY' ? 'mo' : 'yr'}`;
}

export function ordinalLabel(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function addMonthsClamped(isoDate: string, count: number): string {
  const { year, month, day } = parseLocalDate(isoDate);
  const totalMonths = year * 12 + (month - 1) + count;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDay = new Date(targetYear, targetMonth, 0).getDate();
  const clampedDay = Math.min(day, maxDay);
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function formatMonthsCompleted(startDate: string, asOfDate: string): string {
  try {
    const start = parseLocalDate(startDate);
    const end = parseLocalDate(asOfDate);
    let months = (end.year - start.year) * 12 + (end.month - start.month);
    if (end.day < start.day) months -= 1;
    if (months < 0) months = 0;
    const suffix =
      months % 100 >= 11 && months % 100 <= 13
        ? 'ᵗʰ'
        : months % 10 === 1
          ? 'ˢᵗ'
          : months % 10 === 2
            ? 'ⁿᵈ'
            : months % 10 === 3
              ? 'ʳᵈ'
              : 'ᵗʰ';
    return `${months}${suffix} Month`;
  } catch {
    return '';
  }
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
