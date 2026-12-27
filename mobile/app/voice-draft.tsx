import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Badge, Card, Field, SectionHeader, usePalette } from '@/components/ui';
import { Radius, Spacing } from '@/constants/Colors';
import { formatINR } from '@/src/domain/money';
import { useLedger } from '@/src/state/LedgerContext';
import { parseVoiceDraft } from '@/src/voice/parseVoiceDraft';

export default function VoiceDraftScreen() {
  const palette = usePalette();
  const { people } = useLedger();

  const [transcript, setTranscript] = useState(
    'lent pachas hazaar to Ramesh at dedh percent monthly'
  );

  const draft = useMemo(
    () =>
      parseVoiceDraft(
        transcript,
        people.length > 0
          ? people.map((p) => ({ id: p.id, name: p.name }))
          : [{ id: 'sample-1', name: 'Ramesh Kumar' }]
      ),
    [transcript, people]
  );

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      <Card>
        <Badge label="Safety-First Draft Mode" tone="info" />
        <Text style={[styles.meta, { color: palette.textMuted }]}>
          Type or dictate English/Hinglish text. Voice entries never auto-post — always verify digits, words, and splits before confirming.
        </Text>
        <Field
          label="Transcript"
          value={transcript}
          onChangeText={setTranscript}
          multiline
          placeholder="e.g. got 11,000 from Ramesh 1,000 interest and 10,000 principal"
        />
      </Card>

      <SectionHeader title="Parsed Draft Preview" />

      <Card style={styles.previewCard}>
        <Text style={[styles.label, { color: palette.textMuted }]}>AMOUNT (DIGITS & WORDS)</Text>
        <Text style={[styles.bigValue, { color: palette.tint }]}>
          {draft.totalAmountPaise !== null ? formatINR(draft.totalAmountPaise) : '—'}
        </Text>
        <Text style={[styles.words, { color: palette.textSecondary }]}>
          {draft.totalAmountWords ?? 'No amount detected'}
        </Text>

        <View style={[styles.divider, { backgroundColor: palette.border }]} />

        <View style={styles.kvRow}>
          <Text style={[styles.meta, { color: palette.textMuted }]}>Intent</Text>
          <Badge label={draft.intent.replace(/_/g, ' ')} tone="neutral" />
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.meta, { color: palette.textMuted }]}>Person</Text>
          <Text style={[styles.kvVal, { color: palette.text }]}>
            {draft.matchedPerson
              ? `${draft.matchedPerson.name} (${Math.round(draft.matchedPerson.confidence * 100)}%)`
              : 'Not matched'}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.meta, { color: palette.textMuted }]}>Interest Split</Text>
          <Text style={[styles.kvVal, { color: palette.text }]}>
            {draft.interestAmountPaise !== null
              ? formatINR(draft.interestAmountPaise)
              : 'Not specified'}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.meta, { color: palette.textMuted }]}>Principal Split</Text>
          <Text style={[styles.kvVal, { color: palette.text }]}>
            {draft.principalAmountPaise !== null
              ? formatINR(draft.principalAmountPaise)
              : 'Not specified'}
          </Text>
        </View>

        {draft.missingFields.length > 0 ? (
          <View
            style={[
              styles.warnBox,
              { backgroundColor: palette.borrowedBg, borderColor: palette.borrowed },
            ]}>
            <Text style={[styles.warnTitle, { color: palette.borrowed }]}>
              Needs Confirmation: {draft.missingFields.join(', ')}
            </Text>
          </View>
        ) : null}

        {draft.warnings.map((warning) => (
          <Text key={warning} style={[styles.warnLine, { color: palette.danger }]}>
            • {warning}
          </Text>
        ))}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: Spacing.xxxl },
  previewCard: { padding: Spacing.xl, gap: Spacing.sm },
  label: { fontSize: 10, fontWeight: '700', letterSpacing: 0.7 },
  bigValue: {
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.7,
    fontVariant: ['tabular-nums'],
  },
  words: { fontSize: 13, fontWeight: '600', lineHeight: 19 },
  divider: { height: 1, marginVertical: Spacing.sm },
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  kvVal: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  meta: { fontSize: 13, lineHeight: 19 },
  warnBox: {
    marginTop: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  warnTitle: { fontSize: 12, fontWeight: '700' },
  warnLine: { fontSize: 12, lineHeight: 18 },
});
