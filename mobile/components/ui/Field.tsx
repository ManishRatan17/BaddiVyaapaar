import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { Radius } from '@/constants/Colors';
import { usePalette } from './usePalette';

interface FieldProps extends TextInputProps {
  label?: string;
  helper?: string;
}

export function Field({ label, helper, style, multiline, ...rest }: FieldProps) {
  const palette = usePalette();
  return (
    <View style={styles.wrapper}>
      {label ? (
        <Text style={[styles.label, { color: palette.textSecondary }]}>{label}</Text>
      ) : null}
      <TextInput
        placeholderTextColor={palette.textMuted}
        multiline={multiline}
        {...rest}
        style={[
          styles.input,
          multiline && styles.multiline,
          {
            backgroundColor: palette.surfaceSubtle,
            borderColor: palette.border,
            color: palette.text,
          },
          style,
        ]}
      />
      {helper ? (
        <Text style={[styles.helper, { color: palette.textMuted }]}>{helper}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 6 },
  label: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  input: {
    minHeight: 46,
    borderRadius: Radius.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
  },
  multiline: {
    minHeight: 84,
    textAlignVertical: 'top',
  },
  helper: {
    fontSize: 11,
    lineHeight: 16,
  },
});
