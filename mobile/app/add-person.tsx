import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import {
  Button,
  Card,
  CloudStatusBanner,
  ConfirmDialogModal,
  Field,
  ValidationSummary,
  usePalette,
  useToast,
} from '@/components/ui';
import { Spacing } from '@/constants/Colors';
import { findDuplicatePerson, validateIndianPhone } from '@/src/domain/validations';
import { useLedger } from '@/src/state/LedgerContext';

export default function AddPersonScreen() {
  const router = useRouter();
  const palette = usePalette();
  const { showToast } = useToast();
  const { people, isOnline, addPerson } = useLedger();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [pendingDuplicate, setPendingDuplicate] = useState<{
    reason: string;
    normalizedPhone?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const commitSave = async (normalizedPhone?: string) => {
    try {
      setSaving(true);
      await addPerson({
        name: name.trim(),
        phone: normalizedPhone,
        notes: notes.trim() || undefined,
      });
      showToast({
        tone: 'success',
        title: 'Person Added',
        subtitle: `${name.trim()} is now in your People list.`,
      });
      router.back();
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Could Not Save',
        subtitle: err instanceof Error ? err.message : 'Unexpected error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    const nextErrors: string[] = [];
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      nextErrors.push('Name is required (at least 2 characters).');
    }
    const phoneCheck = validateIndianPhone(phone);
    if (!phoneCheck.ok) {
      nextErrors.push(phoneCheck.error);
    }
    if (nextErrors.length > 0) {
      setErrors(nextErrors);
      return;
    }

    setErrors([]);
    const dup = findDuplicatePerson(
      trimmed,
      phoneCheck.ok ? phoneCheck.normalized : undefined,
      people
    );
    if (dup) {
      setPendingDuplicate({
        reason: dup.reason,
        normalizedPhone: phoneCheck.ok ? phoneCheck.normalized : undefined,
      });
      return;
    }
    await commitSave(phoneCheck.ok ? phoneCheck.normalized : undefined);
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      <CloudStatusBanner />
      <ValidationSummary errors={errors} />

      <Card style={styles.formCard}>
        <Field
          label="Full Name *"
          value={name}
          onChangeText={(txt) => {
            setName(txt);
            if (errors.length > 0) setErrors([]);
          }}
          placeholder="e.g. Ramesh Kumar"
          autoFocus
        />
        <Field
          label="Phone"
          value={phone}
          onChangeText={(txt) => {
            setPhone(txt);
            if (errors.length > 0) setErrors([]);
          }}
          placeholder="Optional 10-digit mobile"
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
        label={
          saving ? 'Saving...' : !isOnline ? 'Offline — Connect to Save' : 'Save Person'
        }
        onPress={handleSave}
        disabled={saving || !isOnline}
      />

      <ConfirmDialogModal
        visible={pendingDuplicate !== null}
        title="Possible Duplicate Contact"
        message={`${pendingDuplicate?.reason ?? ''} Do you still want to add them?`}
        cancelLabel="Cancel"
        confirmLabel="Add Anyway"
        tone="warning"
        onCancel={() => setPendingDuplicate(null)}
        onConfirm={() => {
          const phoneToSave = pendingDuplicate?.normalizedPhone;
          setPendingDuplicate(null);
          commitSave(phoneToSave);
        }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.lg },
  formCard: { gap: Spacing.md, padding: Spacing.lg },
});
