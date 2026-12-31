import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Radius, Spacing } from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import { usePalette } from './usePalette';

export type TransactionPillLabel =
  | 'Principal'
  | 'Interest'
  | 'Payment'
  | 'Rate'
  | 'Reversed';

export interface TransactionRowProps {
  iconGlyph: string;
  iconBg: string;
  iconFg: string;
  title: string;
  subtitle: string;
  amountText: string;
  amountColor: string;
  pillLabel: TransactionPillLabel;
  interestPaise?: bigint;
  principalPaise?: bigint;
  strikethrough?: boolean;
  subtleBg?: boolean;
  showTopBorder?: boolean;
  disabled?: boolean;
  onPress?: () => void;
}

/**
 * Shared transaction row used on Loan Detail and Transactions Log.
 * Never displays "Split" / "Split Payment" — always shows a single Payment row
 * with optional colored Interest (amber) and Principal (emerald) breakdown.
 */
export function TransactionRow({
  iconGlyph,
  iconBg,
  iconFg,
  title,
  subtitle,
  amountText,
  amountColor,
  pillLabel,
  interestPaise,
  principalPaise,
  strikethrough = false,
  subtleBg = false,
  showTopBorder = false,
  disabled = false,
  onPress,
}: TransactionRowProps) {
  const palette = usePalette();
  const showBreakdown =
    !strikethrough &&
    interestPaise !== undefined &&
    principalPaise !== undefined &&
    interestPaise > 0n &&
    principalPaise > 0n;

  const content = (
    <>
      <View style={[styles.iconCircle, { backgroundColor: iconBg }]}>
        <Text style={[styles.iconText, { color: iconFg }]}>{iconGlyph}</Text>
      </View>

      <View style={styles.middle}>
        <Text
          numberOfLines={1}
          style={[
            styles.title,
            {
              color: strikethrough ? palette.textMuted : palette.text,
              textDecorationLine: strikethrough ? 'line-through' : 'none',
            },
          ]}>
          {title}
        </Text>
        <Text numberOfLines={1} style={[styles.subtitle, { color: palette.textMuted }]}>
          {subtitle}
        </Text>
        {showBreakdown ? (
          <Text style={styles.breakdownLine}>
            <Text style={{ color: palette.borrowed, fontWeight: '700' }}>
              Interest {formatINR(interestPaise)}
            </Text>
            <Text style={{ color: palette.textMuted }}> · </Text>
            <Text style={{ color: palette.lent, fontWeight: '700' }}>
              Principal {formatINR(principalPaise)}
            </Text>
          </Text>
        ) : null}
      </View>

      <View style={styles.right}>
        <Text
          style={[
            styles.amount,
            {
              color: strikethrough ? palette.textMuted : amountColor,
              textDecorationLine: strikethrough ? 'line-through' : 'none',
            },
          ]}>
          {amountText}
        </Text>
        <View style={[styles.pill, { backgroundColor: iconBg }]}>
          <Text style={[styles.pillText, { color: iconFg }]}>{pillLabel}</Text>
        </View>
      </View>
    </>
  );

  const rowStyle = [
    styles.row,
    showTopBorder && { borderTopWidth: 1, borderTopColor: palette.border },
    subtleBg && { backgroundColor: palette.surfaceSubtle },
  ];

  if (onPress && !disabled) {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [
          ...rowStyle,
          pressed && { backgroundColor: palette.surfaceSubtle },
        ]}>
        {content}
      </Pressable>
    );
  }

  return <View style={rowStyle}>{content}</View>;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 14,
    gap: 12,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconText: {
    fontSize: 16,
    fontWeight: '800',
  },
  middle: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '500',
  },
  breakdownLine: {
    fontSize: 11.5,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  right: {
    alignItems: 'flex-end',
    gap: 4,
  },
  amount: {
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  pill: {
    borderRadius: Radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 2,
  },
  pillText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
});
