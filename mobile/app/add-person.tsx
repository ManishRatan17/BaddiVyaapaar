import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet } from 'react-native';

import { Button, Card, Field, usePalette } from '@/components/ui';
import { Spacing } from '@/constants/Colors';
import { useLedger } from '@/src/state/LedgerContext';

export default function AddPersonScreen() {
  const router = useRouter();
  const palette = usePalette();
  const { addPerson } = useLedger();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert('Name required', 'Please enter the person’s name.');
      return;
    }
    try {
      setSaving(true);
      await addPerson({
        name: name.trim(),
        phone: phone.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      router.back();
    } catch (err) {
      Alert.alert('Could not save', err instanceof Error ? err.message : 'Unexpected error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      <Card style={styles.formCard}>
        <Field
          label="Full Name *"
          value={name}
          onChangeText={setName}
          placeholder="e.g. Ramesh Kumar"
          autoFocus
        />
        <Field
          label="Phone"
          value={phone}
          onChangeText={setPhone}
          placeholder="Optional phone number"
          keyboardType="phone-pad"
        />
        <Field
          label="Notes"
          value={notes}
          onChangeText={setNotes}
          placeholder="Optional notes, relation, or reference"
          multiline
        />
      </Card>

      <Button
        label={saving ? 'Saving...' : 'Save Person'}
        onPress={handleSave}
        disabled={saving}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.lg },
  formCard: { gap: Spacing.md, padding: Spacing.lg },
});
