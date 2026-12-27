import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { CardShadow, Radius, Spacing } from '@/constants/Colors';
import { usePalette } from './usePalette';

interface CardProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  elevated?: boolean;
}

export function Card({ children, style, padded = true, elevated = true }: CardProps) {
  const palette = usePalette();
  return (
    <View
      style={[
        styles.base,
        {
          backgroundColor: palette.card,
          borderColor: palette.border,
          padding: padded ? Spacing.lg : 0,
        },
        elevated && CardShadow,
        style,
      ]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    gap: Spacing.sm,
  },
});
