import { useRouter } from 'expo-router';
import { useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
} from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useLedger } from '@/src/state/LedgerContext';

export default function AddPersonScreen() {
  const router = useRouter();
  const colorScheme = useColorScheme();
  const palette = Colors[colorScheme];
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
      Alert.alert(
        'Could not save',
        err instanceof Error ? err.message : 'Unexpected error'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}>
      <Text style={[styles.label, { color: palette.textMuted }]}>Full Name *</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="e.g. Ramesh Kumar"
        placeholderTextColor={palette.textMuted}
        style={[
          styles.input,
          { backgroundColor: palette.card, borderColor: palette.border, color: palette.text },
        ]}
      />

      <Text style={[styles.label, { color: palette.textMuted }]}>Phone</Text>
      <TextInput
        value={phone}
        onChangeText={setPhone}
        placeholder="Optional phone number"
        keyboardType="phone-pad"
        placeholderTextColor={palette.textMuted}
        style={[
          styles.input,
          { backgroundColor: palette.card, borderColor: palette.border, color: palette.text },
        ]}
      />

      <Text style={[styles.label, { color: palette.textMuted }]}>Notes</Text>
      <TextInput
        value={notes}
        onChangeText={setNotes}
        placeholder="Optional notes"
        multiline
        placeholderTextColor={palette.textMuted}
        style={[
          styles.input,
          styles.multiline,
          { backgroundColor: palette.card, borderColor: palette.border, color: palette.text },
        ]}
      />

      <Pressable
        disabled={saving}
        onPress={handleSave}
        style={[
          styles.button,
          { backgroundColor: palette.tint, opacity: saving ? 0.6 : 1 },
        ]}>
        <Text style={styles.buttonText}>{saving ? 'Saving...' : 'Save Person'}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 10 },
  label: { fontSize: 12, fontWeight: '700', marginTop: 4 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
  },
  multiline: { minHeight: 80, textAlignVertical: 'top' },
  button: {
    marginTop: 14,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  buttonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
