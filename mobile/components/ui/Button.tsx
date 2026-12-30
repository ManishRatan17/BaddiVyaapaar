import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { Radius } from '@/constants/Colors';
import { usePalette } from './usePalette';

export type ButtonVariant = 'primary' | 'lent' | 'borrowed' | 'outline' | 'danger' | 'soft';

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  compact = false,
  style,
}: ButtonProps) {
  const palette = usePalette();

  const appearance = {
    primary: { bg: palette.tint, fg: '#FFFFFF', border: palette.tint },
    lent: { bg: palette.lent, fg: '#FFFFFF', border: palette.lent },
    borrowed: { bg: palette.borrowed, fg: '#FFFFFF', border: palette.borrowed },
    soft: { bg: palette.tintSoft, fg: palette.tint, border: 'transparent' },
    outline: { bg: palette.card, fg: palette.text, border: palette.borderStrong },
    danger: { bg: palette.dangerBg, fg: palette.danger, border: palette.danger },
  }[variant];

  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        compact ? styles.compact : styles.regular,
        {
          backgroundColor: appearance.bg,
          borderColor: appearance.border,
          borderWidth: variant === 'outline' || variant === 'danger' ? 1 : 0,
          opacity: disabled ? 0.55 : pressed ? 0.82 : 1,
        },
        style,
      ]}>
      <Text style={[compact ? styles.textCompact : styles.text, { color: appearance.fg }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  regular: {
    minHeight: 48,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  compact: {
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: Radius.sm,
  },
  text: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  textCompact: {
    fontSize: 12,
    fontWeight: '700',
  },
});
