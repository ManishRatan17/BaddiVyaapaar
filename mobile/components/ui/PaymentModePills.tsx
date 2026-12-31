import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Radius } from '@/constants/Colors';
import type { PaymentMethod } from '@/src/domain/types';
import { usePalette } from './usePalette';

const PAYMENT_MODES: ReadonlyArray<{
  value: PaymentMethod;
  label: string;
  iosIcon: string;
  androidIcon: string;
}> = [
  { value: 'UPI', label: 'UPI', iosIcon: 'bolt.fill', androidIcon: 'bolt' },
  { value: 'CASH', label: 'Cash', iosIcon: 'banknote', androidIcon: 'payments' },
  {
    value: 'BANK',
    label: 'Bank',
    iosIcon: 'building.columns',
    androidIcon: 'account_balance',
  },
  {
    value: 'CHEQUE',
    label: 'Cheque',
    iosIcon: 'doc.text',
    androidIcon: 'receipt_long',
  },
];

export function PaymentModePills({
  value,
  onChange,
  accentColor,
  activeBackground,
}: {
  value: PaymentMethod;
  onChange: (mode: PaymentMethod) => void;
  accentColor?: string;
  activeBackground?: string;
}) {
  const palette = usePalette();
  const activeBorder = accentColor ?? palette.tint;
  const activeFill = activeBackground ?? palette.tintSoft;

  return (
    <View style={styles.row}>
      {PAYMENT_MODES.map((mode) => {
        const active = value === mode.value;
        return (
          <Pressable
            key={mode.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(mode.value)}
            style={[
              styles.pill,
              {
                backgroundColor: active ? activeFill : palette.card,
                borderColor: active ? activeBorder : palette.border,
              },
            ]}>
            <SymbolView
              name={{
                ios: mode.iosIcon as any,
                android: mode.androidIcon as any,
                web: mode.androidIcon as any,
              }}
              tintColor={active ? activeBorder : palette.textMuted}
              size={14}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.label,
                {
                  color: active ? palette.text : palette.textMuted,
                  fontWeight: active ? '700' : '600',
                },
              ]}>
              {mode.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 7,
  },
  pill: {
    flex: 1,
    minHeight: 42,
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
  label: {
    fontSize: 12,
  },
});
