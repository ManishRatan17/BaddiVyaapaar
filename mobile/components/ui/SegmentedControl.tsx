import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Radius } from '@/constants/Colors';
import { usePalette } from './usePalette';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  accentColor?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accentColor,
}: SegmentedControlProps<T>) {
  const palette = usePalette();
  const activeBg = accentColor ?? palette.card;
  const activeFg = accentColor ? '#FFFFFF' : palette.text;

  return (
    <View style={[styles.track, { backgroundColor: palette.surfaceSubtle, borderColor: palette.border }]}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(opt.value)}
            style={({ pressed }) => [
              styles.option,
              active && {
                backgroundColor: activeBg,
                shadowColor: '#0F172A',
                shadowOffset: { width: 0, height: 1 },
                shadowOpacity: 0.08,
                shadowRadius: 3,
                elevation: 1,
              },
              pressed && { opacity: 0.85 },
            ]}>
            <Text
              numberOfLines={1}
              style={[
                styles.label,
                {
                  color: active ? activeFg : palette.textMuted,
                  fontWeight: active ? '700' : '600',
                },
              ]}>
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: 3,
    gap: 3,
  },
  option: {
    flex: 1,
    minHeight: 40,
    borderRadius: Radius.sm + 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  label: {
    fontSize: 13,
  },
});
