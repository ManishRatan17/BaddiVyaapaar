import { StyleSheet, Text, View } from 'react-native';

import { Button, type ButtonVariant } from './Button';
import { Card } from './Card';
import { usePalette } from './usePalette';

interface EmptyStateProps {
  glyph: string;
  title: string;
  description: string;
  actionLabel?: string;
  actionVariant?: ButtonVariant;
  onAction?: () => void;
}

export function EmptyState({
  glyph,
  title,
  description,
  actionLabel,
  actionVariant = 'primary',
  onAction,
}: EmptyStateProps) {
  const palette = usePalette();
  return (
    <Card style={styles.card}>
      <View style={[styles.iconCircle, { backgroundColor: palette.surfaceSubtle }]}>
        <Text style={[styles.glyph, { color: palette.tint }]}>{glyph}</Text>
      </View>
      <Text style={[styles.title, { color: palette.text }]}>{title}</Text>
      <Text style={[styles.description, { color: palette.textMuted }]}>{description}</Text>
      {actionLabel && onAction ? (
        <Button
          label={actionLabel}
          variant={actionVariant}
          onPress={onAction}
          style={styles.button}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    paddingVertical: 28,
    paddingHorizontal: 22,
    gap: 10,
  },
  iconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  glyph: {
    fontSize: 22,
    fontWeight: '700',
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  description: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 280,
  },
  button: {
    marginTop: 8,
    alignSelf: 'stretch',
  },
});
