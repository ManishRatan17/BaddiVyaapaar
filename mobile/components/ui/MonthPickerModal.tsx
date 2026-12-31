import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Radius, Spacing } from '@/constants/Colors';
import { formatMonthLabel } from '@/src/domain/format';
import { usePalette } from './usePalette';

export function MonthPickerModal({
  visible,
  title = 'Select Month',
  options,
  selectedMonth,
  onSelect,
  onClose,
}: {
  visible: boolean;
  title?: string;
  options: readonly string[];
  selectedMonth: string;
  onSelect: (monthKey: string) => void;
  onClose: () => void;
}) {
  const palette = usePalette();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={[
            styles.sheet,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: palette.text }]}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Text style={[styles.doneText, { color: palette.tint }]}>Done</Text>
            </Pressable>
          </View>
          <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
            {options.map((monthKey) => {
              const active = monthKey === selectedMonth;
              return (
                <Pressable
                  key={monthKey}
                  onPress={() => {
                    onSelect(monthKey);
                    onClose();
                  }}
                  style={[
                    styles.option,
                    {
                      borderTopColor: palette.border,
                      backgroundColor: active ? palette.tintSoft : 'transparent',
                    },
                  ]}>
                  <Text
                    style={[
                      styles.optionText,
                      {
                        color: active ? palette.tint : palette.text,
                        fontWeight: active ? '800' : '600',
                      },
                    ]}>
                    {formatMonthLabel(monthKey)}
                  </Text>
                  {active ? (
                    <Text style={{ color: palette.tint, fontWeight: '800', fontSize: 16 }}>
                      ✓
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 21, 23, 0.42)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    borderTopWidth: 1,
    maxHeight: '60%',
    paddingBottom: 24,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.lg,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
  },
  doneText: {
    fontSize: 14,
    fontWeight: '700',
  },
  scroll: {
    flexGrow: 0,
  },
  option: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
    paddingVertical: 14,
    borderTopWidth: 1,
  },
  optionText: {
    fontSize: 15,
  },
});
