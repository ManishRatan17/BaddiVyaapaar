import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { Radius } from '@/constants/Colors';
import { usePalette } from './usePalette';

interface FieldProps extends TextInputProps {
  label?: string;
  helper?: string;
  prefix?: string;
  suffix?: string;
}

export function Field({
  label,
  helper,
  prefix,
  suffix,
  style,
  multiline,
  ...rest
}: FieldProps) {
  const palette = usePalette();
  return (
    <View style={styles.wrapper}>
      {label ? (
        <Text style={[styles.label, { color: palette.textSecondary }]}>{label}</Text>
      ) : null}
      <View
        style={[
          styles.inputBox,
          multiline && styles.multilineBox,
          {
            backgroundColor: palette.surfaceSubtle,
            borderColor: palette.border,
          },
        ]}>
        {prefix ? (
          <Text style={[styles.affix, { color: palette.textMuted }]}>{prefix}</Text>
        ) : null}
        <TextInput
          placeholderTextColor={palette.textMuted}
          multiline={multiline}
          {...rest}
          style={[
            styles.input,
            multiline && styles.multiline,
            { color: palette.text },
            style,
          ]}
        />
        {suffix ? (
          <Text style={[styles.affix, { color: palette.textMuted }]}>{suffix}</Text>
        ) : null}
      </View>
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
  inputBox: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    gap: 6,
  },
  multilineBox: {
    minHeight: 88,
    alignItems: 'flex-start',
    paddingVertical: 10,
  },
  input: {
    flex: 1,
    paddingVertical: 11,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  multiline: {
    minHeight: 68,
    paddingVertical: 0,
    textAlignVertical: 'top',
  },
  affix: {
    fontSize: 15,
    fontWeight: '700',
  },
  helper: {
    fontSize: 11,
    lineHeight: 16,
  },
});
